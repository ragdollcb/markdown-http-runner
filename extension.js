const vscode = require('vscode');
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');

const { parseRequest, createTransport } = require('./http');
const { environmentStore } = require('./environments');
const { responseView } = require('./response');
const refresh = 'Preview out of date. Refresh the preview and try again.';
const digest = value => createHash('sha256').update(value).digest('hex');
const escapeHtml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const editorId = 'markdownHttpRunner.editor';

function matchesBlock(lines, entry) {
  const { start, end, hash } = entry;
  if (end >= lines.length) return false;
  return /^\x60{3}(http|rest)\s*$/i.test(lines[start])
    && /^\x60{3}\s*$/.test(lines[end])
    && digest(lines.slice(start + 1, end).join('\n') + '\n') === hash;
}

function activate(context) {
  // 预览链接只包含本次会话的随机标识，不携带路径、请求内容或环境变量。
  const requests = new Map();
  const slots = new Map();
  const sending = new Set();
  const t = vscode.l10n.t;
  let current, view;
  const environments = environmentStore(t);
  const transport = createTransport();
  const response = responseView(vscode, context);
  context.subscriptions.push(transport, response);

  function environment(uri) {
    const names = environments.selected.get(uri.toString());
    return t('Environment') + (names?.length ? ' · ' + names.join(', ') : '');
  }

  function refreshEnvironment() {
    if (current) view?.webview.postMessage({ type: 'environment', id: current.id, label: environment(current.uri) });
    if (requests.size) vscode.commands.executeCommand('markdown.preview.refresh');
  }

  async function chooseEnvironment(uri, envs) {
    const key = uri.toString();
    const previous = environments.selected.get(key) || [];
    const items = [...envs.keys()].filter(name => name !== '$shared')
      .map(label => ({ label, picked: previous.includes(label) }));
    if (!items.length) {
      vscode.window.showInformationMessage(t('No environments found. Add http-client.env.json.'));
      return;
    }
    const picked = await vscode.window.showQuickPick(items, {
      title: t('Environment') + ' · ' + vscode.workspace.asRelativePath(uri),
      canPickMany: true, ignoreFocusOut: true
    });
    if (!picked) return;
    environments.selected.set(key, picked.map(item => item.label));
    refreshEnvironment();
  }

  function updateEditor() {
    if (!view) return;
    const entry = current;
    view.webview.postMessage({
      type: 'load', id: entry?.id,
      title: entry ? vscode.workspace.asRelativePath(entry.uri) + ':' + (entry.start + 2) : t('Click Edit in a Markdown preview.'),
      original: entry?.original, text: entry?.draft ?? entry?.original,
      label: entry && environment(entry.uri), send: t('Send Request'), reset: t('Reset'),
      editor: t('HTTP request'), busy: entry && sending.has(entry.slot)
    });
  }

  function resolveWebviewView(panel) {
    view = panel;
    const web = panel.webview;
    web.options = { enableScripts: true, localResourceRoots: [] };
    panel.onDidDispose(() => { if (view === panel) view = undefined; });
    web.onDidReceiveMessage(message => {
      if (view !== panel || !vscode.workspace.isTrusted) return;
      if (message.type === 'ready') return updateEditor();
      if (!current || message.id !== current.id) return;
      if (message.type === 'environment') return run(current, 'environment');
      if (typeof message.text !== 'string') return;
      current.draft = message.text;
      if (message.type === 'send') return run(current, 'draft');
    });
    web.html = readFileSync(context.asAbsolutePath('editor.html'), 'utf8').replaceAll('__NONCE__', randomUUID());
  }

  function forget(entry) {
    requests.delete(entry.id);
    slots.delete(entry.slot);
    if (entry === current) {
      current = undefined;
      updateEditor();
    }
  }

  function register(uri, token) {
    const [start, after] = token.map;
    const slot = uri.toString() + ':' + start;
    const hash = digest(token.content);
    const old = slots.get(slot);
    if (old?.hash === hash) return old.id;
    if (old) forget(old);
    const entry = { id: randomUUID(), uri, start, end: after - 1, slot, hash };
    requests.set(entry.id, entry);
    slots.set(slot, entry);
    return entry.id;
  }

  function forgetDocument(document, changed = false) {
    let lines;
    for (const entry of requests.values()) {
      if (entry.uri.toString() !== document.uri.toString()) continue;
      if (changed) {
        lines ??= document.getText().split(/\r?\n/);
        if (matchesBlock(lines, entry)) continue;
      }
      forget(entry);
    }
  }

  async function handleUri(uri) {
    if (!vscode.workspace.isTrusted) return;
    const [id, action = 'send', ...extra] = uri.path.slice(1).split('/');
    const entry = requests.get(id);
    if (extra.length || !['send', 'edit', 'environment'].includes(action)) return stale();
    if (!entry) return stale();
    return run(entry, action);
  }

  async function run(entry, action) {
    if (!vscode.workspace.isTrusted || !requests.has(entry.id)) return stale();
    if (sending.has(entry.slot)) return;
    sending.add(entry.slot);
    const draft = entry.draft;
    function busy(value) {
      if (entry === current) view?.webview.postMessage({ type: 'busy', id: entry.id, busy: value });
    }
    busy(true);
    try {
      const document = await vscode.workspace.openTextDocument(entry.uri);
      if (!requests.has(entry.id) || document.isClosed) return stale();
      const version = document.version;
      const lines = document.getText().split(/\r?\n/);
      if (!matchesBlock(lines, entry)) return stale();
      if (action === 'edit') {
        entry.original = lines.slice(entry.start + 1, entry.end).join('\n');
        current = entry;
        await vscode.commands.executeCommand(editorId + '.focus');
        if (current === entry) updateEditor();
        return;
      }
      const envs = await environments.read(entry.uri, vscode.workspace.getWorkspaceFolder(entry.uri)?.uri.fsPath);
      if (action === 'environment') {
        await chooseEnvironment(entry.uri, envs);
        return;
      }
      const edited = action === 'draft';
      const template = edited ? draft : lines.slice(entry.start + 1, entry.end).join('\n');
      const names = environments.selected.get(entry.uri.toString());
      const request = parseRequest(template, environments.values(envs, names || []), t);
      const { method } = request;
      const policy = vscode.workspace.getConfiguration('markdownHttpRunner')
        .get('confirmRequests', 'nonReadOnly');
      if (policy === 'always' || (policy !== 'never' && !['GET', 'HEAD', 'OPTIONS'].includes(method))) {
        const send = t('Send Request');
        const message = t('Send {0} request from {1}, line {2}?', method,
          vscode.workspace.asRelativePath(document.uri), String(entry.start + 2));
        if (await vscode.window.showWarningMessage(message, { modal: true }, send) !== send) return;
      }
      // 等待确认期间可能发生编辑。避免按旧行号发送另一条请求。
      if (!vscode.workspace.isTrusted || document.isClosed || document.version !== version ||
          !requests.has(entry.id) || names !== environments.selected.get(entry.uri.toString()) ||
          (edited && (current !== entry || entry.draft !== draft))) return stale();
      await response.send(transport, request, template, () => {
        if (edited && (current !== entry || entry.draft !== draft)) return stale();
        return run(entry, action);
      });
    } catch (error) {
      vscode.window.showWarningMessage(error.message);
    } finally {
      sending.delete(entry.slot);
      busy(false);
    }
  }

  function stale() {
    const action = t('Refresh Preview');
    vscode.window.showWarningMessage(t(refresh), action).then(choice => {
      if (choice === action) vscode.commands.executeCommand('markdown.preview.refresh');
    });
  }

  const provider = {
    handleUri,
    extendMarkdownIt(md) {
      const render = md.renderer.rules.fence;
      md.renderer.rules.fence = (tokens, index, options, env, self) => {
        const html = render(tokens, index, options, env, self);
        const token = tokens[index];
        const uri = env.currentDocument;
        if (!vscode.workspace.isTrusted || uri?.scheme !== 'file' || !token.map ||
            token.markup !== '```' || !/^(http|rest)$/i.test(token.info.trim()) ||
            !token.content.trim()) return html;
        const id = register(uri, token);
        const href = vscode.env.uriScheme + '://' + context.extension.id + '/' + id;
        if (html.includes('class="mhr-actions"')) return html;
        const link = (suffix, label) => '<a href="' + href + suffix + '">' + escapeHtml(label) + '</a>';
        return '<div class="mhr-actions">' + link('', t('Send Request')) +
          link('/edit', t('Edit')) + link('/environment', environment(uri)) + '</div>\n' + html;
      };
      return md;
    }
  };
  context.subscriptions.push(vscode.window.registerUriHandler(provider),
    vscode.window.registerWebviewViewProvider(editorId, { resolveWebviewView }),
    vscode.workspace.onDidChangeTextDocument(({ document }) => forgetDocument(document, true)),
    vscode.workspace.onDidCloseTextDocument(document => forgetDocument(document)));
  return provider;
}

module.exports = { activate };
