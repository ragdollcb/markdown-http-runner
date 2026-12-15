const vscode = require('vscode');
const { createHash, randomUUID } = require('node:crypto');

const refresh = 'Preview out of date. Refresh the preview and try again.';
const unavailable = 'Could not load httpYac. Enable or update the httpYac extension.';
const invalid = 'Use one enabled HTTP request per code block.';
const failed = 'Request failed. Check the selected environment and the httpYac output.';
const digest = value => createHash('sha256').update(value).digest('hex');

function matchesBlock(document, entry) {
  const { start, end, hash } = entry;
  if (document.isClosed || end >= document.lineCount) return false;
  const lines = document.getText().split(/\r?\n/);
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

  function register(uri, token) {
    const [start, after] = token.map;
    const slot = uri.toString() + ':' + start;
    const hash = digest(token.content);
    const old = slots.get(slot);
    if (old?.hash === hash) return old.id;
    if (old) requests.delete(old.id);
    const entry = { id: randomUUID(), uri, start, end: after - 1, slot, hash };
    requests.set(entry.id, entry);
    slots.set(slot, entry);
    return entry.id;
  }

  function forgetDocument(document) {
    for (const entry of requests.values()) {
      if (entry.uri.toString() === document.uri.toString()) {
        requests.delete(entry.id);
        slots.delete(entry.slot);
      }
    }
  }

  async function handleUri(uri) {
    if (!vscode.workspace.isTrusted) return;
    const entry = requests.get(uri.path.slice(1));
    if (!entry) return stale();
    if (sending.has(entry.slot)) return;
    sending.add(entry.slot);
    try {
      const document = await vscode.workspace.openTextDocument(entry.uri);
      if (!matchesBlock(document, entry)) return stale();
      const version = document.version;
      const dependency = vscode.extensions.getExtension('anweber.vscode-httpyac');
      const api = await dependency?.activate();
      if (!api?.documentStore?.getHttpFile) {
        vscode.window.showErrorMessage(t(unavailable));
        return;
      }
      const file = await api.documentStore.getHttpFile(document);
      const regions = file?.httpRegions.filter(region => region.request &&
        region.symbol.startLine > entry.start && region.symbol.startLine < entry.end);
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
          vscode.workspace.asRelativePath(document.uri), String(region.symbol.startLine + 1));
        if (await vscode.window.showWarningMessage(message, { modal: true }, send) !== send) return;
      }
      // 等待确认期间可能发生编辑。避免按旧行号发送另一条请求。
      if (document.isClosed || document.version !== version || !requests.has(entry.id)) return stale();
      // 仅打开预览时没有可见的文本编辑器，显式指定文档，避免发送其他标签页的请求。
      await vscode.commands.executeCommand('httpyac.send', { document }, region.symbol.startLine);
    } catch {
      vscode.window.showErrorMessage(t(failed));
    } finally {
      sending.delete(entry.slot);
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
        return '<a class="httpyac-send" href="' + href + '" title="httpYac">Send Request</a>\n' + html;
      };
      return md;
    }
  };
  context.subscriptions.push(vscode.window.registerUriHandler(provider),
    vscode.workspace.onDidCloseTextDocument(forgetDocument));
  return provider;
}

module.exports = { activate };
