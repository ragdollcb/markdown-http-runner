const vscode = require('vscode');
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');

const refresh = 'Preview out of date. Refresh the preview and try again.';
const unavailable = 'Could not load httpYac. Enable or update the httpYac extension.';
const invalid = 'Use one enabled HTTP request per code block.';
const failed = 'Request failed. Check the selected environment and the httpYac output.';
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
  let current, view, httpYac;
  const dependency = vscode.extensions.getExtension('anweber.vscode-httpyac');

  function environment(uri) {
    const store = httpYac?.documentStore;
    const names = store?.getActiveEnvironment?.({ fileName: uri });
    return t('Environment') + (names?.length ? ' · ' + names.join(', ') : '');
  }

  function refreshEnvironment() {
    if (current) view?.webview.postMessage({ type: 'environment', id: current.id, label: environment(current.uri) });
    if (requests.size) vscode.commands.executeCommand('markdown.preview.refresh');
  }

  // 在渲染前尽早获取 httpYac 的文档环境，避免按当前活动编辑器猜测。
  const ready = dependency?.activate().then(api => {
    httpYac = api;
    if (api?.environmentChanged) {
      context.subscriptions.push(api.environmentChanged(refreshEnvironment));
      refreshEnvironment();
    }
    return api;
  }).catch(() => undefined);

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
      const api = await ready;
      const edited = action === 'draft';
      const store = api?.documentStore;
      if (!store?.getHttpFile || (edited && (!store.parse || !store.send || !api.responseStore?.add))) {
        vscode.window.showErrorMessage(t(unavailable));
        return;
      }
      if (action === 'environment') {
        await vscode.commands.executeCommand('httpyac.toggle-env', { document });
        if (!api.environmentChanged) refreshEnvironment();
        return;
      }
      let end = entry.end;
      if (edited) {
        if (/^\s*(?:`{3,}|~{3,})/m.test(draft)) return vscode.window.showWarningMessage(t(invalid));
        lines.splice(entry.start + 1, end - entry.start - 1, draft);
        end = entry.start + 1 + draft.split('\n').length;
      }
      // 解析独立的 Markdown 副本，保留相对路径和全局声明，不污染原文件的解析缓存。
      const file = edited ? await store.parse(document.uri, lines.join('\n')) : await store.getHttpFile(document);
      // 文档首行就是围栏时，httpYac 6.16.7 将请求起点记在围栏行。
      const regions = file?.httpRegions.filter(region => region.request &&
        region.symbol.startLine >= entry.start && region.symbol.startLine < end);
      if (regions?.length !== 1 || regions[0].metaData?.disabled) {
        vscode.window.showWarningMessage(t(invalid));
        return;
      }
      const region = regions[0];
      const method = region.request.method?.toUpperCase() || 'HTTP';
      const policy = vscode.workspace.getConfiguration('markdownHttpRunner')
        .get('confirmRequests', 'nonReadOnly');
      if (policy === 'always' || (policy !== 'never' && !['GET', 'HEAD', 'OPTIONS'].includes(method))) {
        const send = t('Send Request');
        const message = t('Send {0} request from {1}, line {2}?', method,
          vscode.workspace.asRelativePath(document.uri), String(Math.max(entry.start + 1, region.symbol.startLine) + 1));
        if (await vscode.window.showWarningMessage(message, { modal: true }, send) !== send) return;
      }
      // 等待确认期间可能发生编辑。避免按旧行号发送另一条请求。
      if (!vscode.workspace.isTrusted || document.isClosed || document.version !== version ||
          !requests.has(entry.id) || (edited && (current !== entry || entry.draft !== draft))) return stale();
      if (edited) {
        await store.send({
          httpFile: file, httpRegion: region, activeEnvironment: store.getActiveEnvironment(file),
          logResponse: (response, context) => response && api.responseStore.add(response, context)
        });
        return;
      }
      // 仅打开预览时没有可见的文本编辑器，显式指定文档，避免发送其他标签页的请求。
      await vscode.commands.executeCommand('httpyac.send', { document }, region.symbol.startLine);
    } catch {
      vscode.window.showErrorMessage(t(failed));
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
