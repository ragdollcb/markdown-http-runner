const vscode = require('vscode');
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');

const { environmentStore } = require('./environments');
const { responseView } = require('./response');
const { registerEditors } = require('./editors');
const { maskingEnabled, requestDetails } = require('./privacy');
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
  const sending = new Map();
  const t = vscode.l10n.t;
  let current, view, transport;
  let generation = 0;
  const environments = environmentStore(t);
  const response = responseView(vscode, context);
  context.subscriptions.push(response, { dispose: () => transport?.dispose() });

  function environment(uri) {
    const names = environments.selected.get(uri.toString());
    return t('Environment') + (names?.length ? ' · ' + names.join(', ') : '');
  }

  function refreshEnvironment() {
    editors.refresh();
    if (current) view?.webview.postMessage({ type: 'environment', id: current.id,
      label: environment(current.uri), selected: environments.selected.has(current.uri.toString()) });
    if (requests.size) vscode.commands.executeCommand('markdown.preview.refresh');
  }

  async function chooseEnvironment(entry, envs, session) {
    const { uri } = entry;
    const key = uri.toString();
    const previous = environments.selected.get(key) || [];
    const items = [...envs.keys()].filter(name => name !== '$shared').map(label => {
      const keys = Object.keys(envs.get(label));
      const description = keys.slice(0, 4).join('  ·  ') + (keys.length > 4 ? '  +' + (keys.length - 4) : '');
      return { label, picked: previous.includes(label), description };
    });
    if (!items.length) {
      vscode.window.showInformationMessage(t('No environments found. Add http-client.env.json.'));
      return;
    }
    const picked = await vscode.window.showQuickPick(items, {
      title: t('Environment') + ' · ' + vscode.workspace.asRelativePath(uri),
      placeHolder: t('Select environments. Clear all to use shared variables only.'),
      matchOnDescription: true, canPickMany: true, ignoreFocusOut: true
    });
    if (!picked || session !== generation || !requests.has(entry.id)) return;
    if (picked.length) environments.selected.set(key, picked.map(item => item.label));
    else environments.selected.delete(key);
    refreshEnvironment();
    if (current?.uri.toString() === key) await updateMappings();
  }

  let mappingVersion = 0;
  async function updateMappings() {
    const version = ++mappingVersion;
    const entry = current;
    if (!entry || !view || !vscode.workspace.isTrusted) return;
    const text = entry.draft ?? entry.original;
    let mappings = '';
    if (text.includes('{{')) {
      try {
        const envs = await environments.read(entry.uri, vscode.workspace.getWorkspaceFolder(entry.uri)?.uri.fsPath);
        const names = environments.selected.get(entry.uri.toString()) || [];
        mappings = requestDetails(text, environments.values(envs, names), maskingEnabled(vscode), t).mappings;
      } catch (error) {
        mappings = error.message;
      }
    }
    if (version === mappingVersion && current === entry && (entry.draft ?? entry.original) === text) {
      view?.webview.postMessage({ type: 'mappings', id: entry.id, mappings });
    }
  }

  function updateEditor() {
    if (!view) return;
    const entry = current;
    view.webview.postMessage({
      type: 'load', id: entry?.id,
      title: entry ? vscode.workspace.asRelativePath(entry.uri) + ':' + (entry.start + 2) : t('Click Edit in a Markdown preview.'),
      original: entry?.original, text: entry?.draft ?? entry?.original,
      label: entry && environment(entry.uri), send: t('Send draft'), reset: t('Reset'),
      sending: t('Sending…'), selected: entry && environments.selected.has(entry.uri.toString()),
      editor: t('HTTP request'), busy: entry && ['send', 'draft'].includes(sending.get(entry.slot))
    });
    return updateMappings();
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
      if (message.type === 'mappings') return updateMappings();
      if (message.type === 'environment') return run(current, 'environment');
      if (typeof message.text !== 'string') return;
      current.draft = message.text;
      if (message.type === 'send') return run(current, 'draft');
    });
    web.html = readFileSync(context.asAbsolutePath('editor.html'), 'utf8')
      .replace('__TOOLBAR__', () => readFileSync(context.asAbsolutePath('preview.css'), 'utf8'))
      .replaceAll('__NONCE__', randomUUID());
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
    if (!changed) environments.selected.delete(document.uri.toString());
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

  function invoke(id, action = 'send') {
    if (!vscode.workspace.isTrusted) return;
    const entry = requests.get(id);
    if (!entry || !['send', 'edit', 'environment'].includes(action)) return stale();
    return run(entry, action);
  }

  function handleUri(uri) {
    const [id, action, ...extra] = uri.path.slice(1).split('/');
    if (extra.length) return stale();
    return invoke(id, action);
  }

  // 响应面板可能比文档存活更久，重发只保存标识和摘要。
  function makeResend(id, action, draftHash) {
    return () => {
      const entry = requests.get(id);
      if (!entry || (action === 'draft' &&
          (current !== entry || entry.draft == null || digest(entry.draft) !== draftHash))) return stale();
      return run(entry, action);
    };
  }

  async function run(entry, action) {
    const session = generation;
    if (!vscode.workspace.isTrusted || !requests.has(entry.id)) return stale();
    if (sending.has(entry.slot)) return;
    sending.set(entry.slot, action);
    const draft = entry.draft;
    function busy(value) {
      if ((action === 'draft' || action === 'send') && entry === current) {
        view?.webview.postMessage({ type: 'busy', id: entry.id, busy: value });
      }
    }
    busy(true);
    try {
      const document = await vscode.workspace.openTextDocument(entry.uri);
      if (session !== generation) return;
      if (!requests.has(entry.id) || document.isClosed) return stale();
      const version = document.version;
      const lines = document.getText().split(/\r?\n/);
      if (!matchesBlock(lines, entry)) return stale();
      if (action === 'edit') {
        entry.original = lines.slice(entry.start + 1, entry.end).join('\n');
        current = entry;
        await vscode.commands.executeCommand(editorId + '.focus');
        if (current === entry) await updateEditor();
        return;
      }
      const envs = await environments.read(entry.uri, vscode.workspace.getWorkspaceFolder(entry.uri)?.uri.fsPath);
      if (session !== generation) return;
      if (action === 'environment') {
        await chooseEnvironment(entry, envs, session);
        return;
      }
      const edited = action === 'draft';
      const template = edited ? draft : lines.slice(entry.start + 1, entry.end).join('\n');
      const names = environments.selected.get(entry.uri.toString());
      // 打开普通 Markdown 也会激活 CodeLens，第一次发送才加载 Undici。
      const { parseRequest, createTransport } = require('./http');
      const values = environments.values(envs, names || []);
      const request = parseRequest(template, values, t);
      const { method } = request;
      const policy = vscode.workspace.getConfiguration('markdownHttpRunner')
        .get('confirmRequests', 'never');
      if (policy === 'always' || (policy !== 'never' && !['GET', 'HEAD', 'OPTIONS'].includes(method))) {
        const send = t('Send Request');
        const message = t('Send {0} request from {1}, line {2}?', method,
          vscode.workspace.asRelativePath(document.uri), String(entry.start + 2));
        if (await vscode.window.showWarningMessage(message, { modal: true }, send) !== send) return;
      }
      // 等待确认期间可能发生编辑。避免按旧行号发送另一条请求。
      if (session !== generation) return;
      if (!vscode.workspace.isTrusted || document.isClosed || document.version !== version ||
          !requests.has(entry.id) || names !== environments.selected.get(entry.uri.toString()) ||
          (edited && (current !== entry || entry.draft !== draft))) return stale();
      if (!transport) {
        transport = createTransport();
      }
      await response.send(transport, request, template, makeResend(entry.id, action, edited && digest(draft)), values);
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
        const method = token.content.match(/^(?:[ \t]*(?:#.*|\/\/.*)?\r?\n)*[ \t]*(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s/i)?.[1].toUpperCase();
        const envLabel = escapeHtml(environment(uri));
        const selected = environments.selected.has(uri.toString());
        return '<div class="mhr-actions">' +
          '<a href="' + href + '" class="mhr-send">' + escapeHtml(t('Send Request')) +
          (method ? '<span class="mhr-method">' + method + '</span>' : '') + '</a>' +
          '<a href="' + href + '/edit" class="mhr-edit">' + escapeHtml(t('Edit')) + '</a>' +
          '<a href="' + href + '/environment" class="mhr-env" data-selected="' + selected +
          '" title="' + envLabel.replaceAll('"', '&quot;') + '"><span>' + envLabel + '</span></a></div>\n' + html;
      };
      return md;
    }
  };
  const editors = registerEditors(vscode, context, register, invoke, environment);
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('markdownHttpRunner.maskSensitive')) return updateMappings();
  }));
  context.subscriptions.push(vscode.commands.registerCommand('markdownHttpRunner.clear', () => {
    generation++;
    response.dispose();
    transport?.dispose();
    transport = undefined;
    current = undefined;
    for (const entry of requests.values()) {
      delete entry.original;
      delete entry.draft;
    }
    environments.selected.clear();
    updateEditor();
    refreshEnvironment();
  }));
  context.subscriptions.push(vscode.window.registerUriHandler(provider),
    vscode.window.registerWebviewViewProvider(editorId, { resolveWebviewView }),
    vscode.workspace.onDidChangeTextDocument(({ document }) => forgetDocument(document, true)),
    vscode.workspace.onDidCloseTextDocument(document => forgetDocument(document)));
  return provider;
}

module.exports = { activate };
