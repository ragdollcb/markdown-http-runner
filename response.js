const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { maskText, maskHeaders, curl, maskingEnabled, requestDetails } = require('./privacy');

const {indexJSON,differences,validate,pathText} = require('./insights');

function responseView(vscode, context) {
  const t = vscode.l10n.t;
  const views = new Set();
  let latest;
  function next() {
    if (latest && !latest.pinned) return latest;
    const spare = [...views].find(v => !v.pinned);
    if (spare) return latest = spare;
    const view = responsePanel(vscode, context, latest?.column, () => {
      views.delete(view);
      if (latest === view) latest = [...views].at(-1);
    }, pinned => {
      if (pinned && [...views].filter(v => v.pinned).length >= 5) {
        vscode.window.showInformationMessage(t('Close a pinned response first (limit 5).'));
        return false;
      }
      if (!pinned) latest = view;
      return true;
    }, () => [...views].filter(v => v !== view && v.pinned && v.snapshot));
    views.add(view);
    return latest = view;
  }
  return {
    send(...args) { return next().send(...args); },
    missing(...args) { return next().missing(...args); },
    dispose() {
      for (const view of views) view.dispose();
      views.clear();
      latest = undefined;
    }
  };
}

function responsePanel(vscode, context, column, closed, canPin, baselines) {
  const t = vscode.l10n.t;
  let panel, ready, active, pinned = false;
  const labels = {
    check:t('Validation'), skipped:t('Not checked'), compare:t('Compare'), same:t('No differences'),
    events:t('Events'), merged:t('Merged text'), firstText:t('First text'), truncated:t('Preview truncated'),
    reuse:t('Fill draft'), path:t('Copy path'),pin:t('Pin response'), unpin:t('Unpin response'), missing:t('Missing variables'),
    saveSend:t('Save and send'), once:t('Send once'),
    body: t('Body'), headers: t('Headers'), request: t('HTTP request'), fields: t('Response fields'),
    copy: t('Copy'), cancel: t('Cancel'), send: t('Send Request'),
    clear: t('Clear'), waiting: t('Sending…'), cancelled: t('Cancelled'),
    binary: t('Binary response'), connect: t('Connect'), reused: t('Reused'),
    download: t('Download'), find: t('Find'), masked: t('Masked'), copyCurl: t('Copy as cURL'),
    clearAll: t('Clear temporary data'), template: t('Template'),
    back: t('Previous match'), next: t('Next match'), prev: t('Previous page'), more: t('Next page'),
    copied: t('Copied'), copyFailed: t('Copy failed'), noMatch: t('No matches'),
    fold: t('Expand or collapse'), firstByte: t('Time to first byte')
  };

  function post(message) {
    if (ready) panel.webview.postMessage(message);
    else {
      // 面板初始化期间合并流式更新，避免每个事件都保留一份响应头。
      const last = active.queue.at(-1);
      if (last?.chunk !== undefined && message.chunk !== undefined) {
        message.chunk = last.chunk + message.chunk;
        active.queue.pop();
      }
      active.queue.push(message);
    }
  }

  async function resize(created) {
    const layout = await vscode.commands.executeCommand('vscode.getEditorLayout');
    if (panel !== created || created.viewColumn !== 2 || layout?.orientation !== 0 ||
        layout.groups.length !== 2 || layout.groups.some(g => g.groups) ||
        vscode.window.tabGroups.all.length !== 2) return;
    await vscode.commands.executeCommand('vscode.setEditorLayout', {
      orientation:0, groups:[{size:0.66},{size:0.34}]
    });
  }

  function open() {
    if (panel) {
      if (!panel.visible) panel.reveal(undefined, true);
      return;
    }
    const single = vscode.window.tabGroups?.all.length === 1;
    panel = vscode.window.createWebviewPanel('markdownHttpRunner.response', t('HTTP response'),
      { viewColumn: column ?? vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true });
    const web = panel.webview;
    panel.onDidDispose(() => {
      active?.controller.abort();
      active = panel = undefined;
      ready = false;
      closed();
    });
    web.onDidReceiveMessage(async message => {
      if (!active || web !== panel?.webview) return;
      if (message.type === 'ready') {
        if (!ready && single && panel.viewColumn === 2) resize(panel).catch(() => {});
        ready = true;
        for (const item of active.queue.splice(0)) post(item);
        return;
      }
      if (message.id !== active.id) return;
      if (message.type === 'compare' && active.snapshot) {
        const job = active;
        const choices = baselines().filter(v=>v.snapshot.hide===job.hide).map((v,i) => ({label:(i+1)+' · '+v.snapshot.title,snapshot:v.snapshot}));
        if (!choices.length) return vscode.window.showInformationMessage(t('Pin another JSON response first.'));
        const selected = choices.length === 1 ? choices[0] :
          await vscode.window.showQuickPick(choices,{title:labels.compare});
        if (!selected || active !== job || !baselines().some(v=>v.snapshot === selected.snapshot)) return;
        const before = indexJSON(selected.snapshot.body), after = indexJSON(job.snapshot.body);
        if (!before || !after) return vscode.window.showInformationMessage(labels.skipped);
        const diff = differences(before,after);
        return post({id:job.id,diff:selected.label + ' → ' + job.title + '\n\n' +
          (diff.length ? diff.join('\n\n') : labels.same)});
      }
      if (message.type === 'value' && active.snapshot && vscode.workspace.isTrusted) {
        const job = active;
        const node = indexJSON(job.snapshot.body)?.offsets.get(message.offset);
        if (!node) return;
        const path = pathText(node.path);
        const actions = [{label:labels.copy,kind:'copy'},{label:labels.path,kind:'path'}];
        if (job.reuse && !job.hide && node.type !== 'null') actions.unshift({label:labels.reuse,kind:'reuse'});
        const choice = await vscode.window.showQuickPick(actions,{title:path});
        if (!choice || active !== job || !vscode.workspace.isTrusted) return;
        try {
          if (choice.kind === 'reuse') return await job.reuse(node,()=>active===job);
          await vscode.env.clipboard.writeText(choice.kind === 'path' ? path :
            node.type === 'string' ? JSON.parse(node.raw) : node.raw);
        } catch (error) { vscode.window.showWarningMessage(error.message); }
        return;
      }
      if (message.type === 'clearAll') return vscode.commands.executeCommand('markdownHttpRunner.clear');
      if (message.type === 'pin' && active.done && !active.fill && canPin(!pinned)) {
        pinned = !pinned;
        panel.title = pinned ? '📌 ' + active.title : t('HTTP response');
        post({id:active.id,pinned});
      }
      if (message.type === 'fill' && active.fill && vscode.workspace.isTrusted && !active.submitting) {
        const job = active;
        if (!Array.isArray(message.values) || message.values.length !== job.names.length ||
            !message.values.every(v => typeof v === 'string' && v.length && !/[\r\n\0]/.test(v))) return;
        job.submitting = true;
        try {
          await job.fill(Object.fromEntries(job.names.map((key,i) => [key,message.values[i]])),
            message.save === true, () => active === job);
        } catch (error) {
          if (active === job) post({id:job.id,fillError:error.message});
        } finally {
          job.submitting = false;
          if (active === job) post({id:job.id,retry:true});
        }
      }
      if (message.type === 'cancel') active.controller.abort();
      if (message.type === 'clear' && active.done) {
        if (pinned) panel.dispose();
        else active = undefined;
      }
      if (message.type === 'resend' && active.resend && active.done && vscode.workspace.isTrusted) active.resend();
    });
    web.html = readFileSync(context.asAbsolutePath('response.html'), 'utf8')
      .replace('__STREAM__', () => readFileSync(context.asAbsolutePath('stream.js'),'utf8')).replaceAll('__NONCE__', randomUUID());
  }

  function missing(names, destination, fill) {
    if (active && !active.done) return vscode.window.showWarningMessage(t('A request is running. Cancel it first.'));
    active = {id:randomUUID(),queue:[],controller:new AbortController(),done:true,names,fill};
    open();
    post({id:active.id,labels,missing:names,destination,masked:maskingEnabled(vscode)});
  }

  async function send(transport, request, template, resend, values = {}, fields = [], reuse) {
    if (active && !active.done) {
      vscode.window.showWarningMessage(t('A request is running. Cancel it first.'));
      return;
    }
    const controller = new AbortController();
    const hide = maskingEnabled(vscode);
    const job = { id: randomUUID(), queue: [], controller, resend, reuse, hide };
    job.title = request.method + ' ' + (hide ? request.url.host : request.url.pathname.slice(0,70));
    active = job;
    let tail = '';
    const emit = data => {
      if (active !== job) return;
      if (hide && data.headers) data.headers = maskHeaders(data.headers);
      if (hide && data.chunk !== undefined) {
        // SSE 的字段可能跨网络包，等到完整行再脱敏。
        const text = tail + data.chunk;
        const end = data.done ? text.length : text.lastIndexOf('\n') + 1;
        tail = text.slice(end);
        if (!end && !data.done) return;
        data.chunk = maskText(text.slice(0, end));
      }
      if (data.done && !data.error && !data.binary && data.mime !== 'text/event-stream' &&
          data.chunk?.length <= 65536 && /^\s*[{[]/.test(data.chunk)) {
        const parsed = indexJSON(data.chunk);
        if (parsed) {
          if (fields.length) data.check = validate(parsed.root,fields);
          job.snapshot = {body:data.chunk,title:job.title,hide};
          data.comparable = true;
        }
      }
      post({ ...data, id: job.id });
    };
    try {
      open();
      emit({ labels, fields, ...requestDetails(template, values, hide), masked: hide,
        template: hide ? maskText(template) : template,
        curl: curl(request, hide), method: request.method, origin: request.url.origin });
      emit(await transport.send(request, controller.signal, emit, t));
    } catch (error) {
      if (active !== job) return;
      const code = error.cause?.code || error.code;
      let message = error.message;
      if (controller.signal.aborted) message = labels.cancelled;
      else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') message = t('Cannot resolve the host name.');
      else if (code === 'ECONNREFUSED') message = t('Connection refused. Check the address and port.');
      else if (code === 'ETIMEDOUT' || code?.endsWith('_TIMEOUT')) message = t('Request timed out.');
      else if (code) message = t('Request failed: {0}', code);
      if (panel) emit({ error: hide ? maskText(message) : message, done: true });
      else vscode.window.showErrorMessage(message);
    } finally {
      job.done = true;
    }
  }
  return { send, missing, get snapshot() { return active?.snapshot; }, get pinned() { return pinned; }, get column() { return panel?.viewColumn; }, dispose() { panel?.dispose(); } };
}

module.exports = { responseView };
