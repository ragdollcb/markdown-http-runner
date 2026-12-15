const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');

function responseView(vscode, context) {
  const t = vscode.l10n.t;
  let panel, ready, active;
  const labels = {
    body: t('Body'), headers: t('Headers'), request: t('HTTP request'),
    copy: t('Copy'), cancel: t('Cancel'), send: t('Send Request'),
    clear: t('Clear'), waiting: t('Sending…'), cancelled: t('Cancelled')
  };

  function post(message) {
    if (ready) panel.webview.postMessage(message);
    else active.queue.push(message);
  }

  function open() {
    if (panel) {
      if (!panel.visible) panel.reveal(undefined, true);
      return;
    }
    panel = vscode.window.createWebviewPanel('markdownHttpRunner.response', t('HTTP response'),
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true });
    const web = panel.webview;
    panel.onDidDispose(() => {
      active?.controller.abort();
      active = panel = undefined;
      ready = false;
    });
    web.onDidReceiveMessage(message => {
      if (!active || web !== panel?.webview) return;
      if (message.type === 'ready') {
        ready = true;
        for (const item of active.queue.splice(0)) post(item);
        return;
      }
      if (message.id !== active.id) return;
      if (message.type === 'cancel') active.controller.abort();
      if (message.type === 'clear' && active.done) active = undefined;
      if (message.type === 'resend' && active.done && vscode.workspace.isTrusted) active.resend();
    });
    web.html = readFileSync(context.asAbsolutePath('response.html'), 'utf8').replaceAll('__NONCE__', randomUUID());
  }

  async function send(transport, request, template, resend) {
    if (active && !active.done) {
      vscode.window.showWarningMessage(t('A request is running. Cancel it first.'));
      return;
    }
    const controller = new AbortController();
    const job = { id: randomUUID(), queue: [], controller, resend };
    active = job;
    const emit = data => {
      if (active === job) post({ ...data, id: job.id });
    };
    try {
      open();
      emit({ labels, template, method: request.method, origin: request.url.origin });
      emit(await transport.send(request, controller.signal, emit, t));
    } catch (error) {
      if (active !== job) return;
      const code = error.cause?.code || error.code;
      const message = controller.signal.aborted ? labels.cancelled :
        code ? t('Request failed: {0}', code) : error.message;
      if (panel) emit({ error: message, done: true });
      else vscode.window.showErrorMessage(message);
    } finally {
      job.done = true;
    }
  }
  return { send, dispose() { panel?.dispose(); } };
}

module.exports = { responseView };
