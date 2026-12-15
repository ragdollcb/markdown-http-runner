const vscode = require('vscode');
const { createHash, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');

const { environmentStore } = require('./environments');
const { responseView } = require('./response');
const { registerEditors } = require('./editors');
const { requestFields, expandDraft } = require('./fields');
const { relevantPresets } = require('./presets');
const { randomBytes, createDecipheriv } = require('node:crypto');
const { maskingEnabled } = require('./privacy');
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
  const overrides = new Map();
  let inline;
  const renders = new WeakMap();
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
    if (!items.length) return editVariables(entry, envs, session);
    const picked = await vscode.window.showQuickPick(items, {
      title: t('Environment') + ' · ' + vscode.workspace.asRelativePath(uri),
      placeHolder: t('Select environments. Clear all to use shared variables only.'),
      matchOnDescription: true, canPickMany: true, ignoreFocusOut: true
    });
    if (!picked || session !== generation || !requests.has(entry.id)) return;
    if (picked.length) environments.selected.set(key, picked.map(item => item.label));
    else environments.selected.delete(key);
    if (picked.length !== previous.length || picked.some((item,i) => item.label !== previous[i])) {
      for (const block of requests.values()) {
        if (block.uri.toString() === key) delete block.temporary;
      }
    }
    overrides.delete(key);
    await reloadDraft(uri, envs);
  }

  function valuesFor(uri, envs) {
    const key = uri.toString();
    return Object.assign(environments.values(envs, environments.selected.get(key) || []), overrides.get(key));
  }

  async function editVariables(entry, envs, session) {
    const key = entry.uri.toString();
    const values = valuesFor(entry.uri, envs);
    const names = new Set(Object.keys(values));
    for (const match of (entry.draft ?? entry.original).matchAll(/\{\{\s*([\w.$-]+)\s*\}\}/g)) names.add(match[1]);
    const hide = maskingEnabled(vscode);
    const items = [...names].map(name => ({label:name, name,
      description: hide ? '•••' : String(values[name] ?? '—')}));
    if (!items.length) return vscode.window.showInformationMessage(t('No environments found. Add http-client.env.json.'));
    if (overrides.has(key)) items.push({label:'$(discard) ' + t('Reset')});
    const title = t('Temporary variables') + ' · ' + environment(entry.uri);
    const choice = await vscode.window.showQuickPick(items, {title, ignoreFocusOut:true});
    if (!choice || session !== generation || !requests.has(entry.id)) return;
    if (choice.name) {
      const value = await vscode.window.showInputBox({title, prompt:choice.name, password:hide,
        value:String(values[choice.name] ?? ''), ignoreFocusOut:true});
      if (value === undefined || session !== generation || !requests.has(entry.id)) return;
      overrides.set(key, {...overrides.get(key), [choice.name]:value});
    } else overrides.delete(key);
    await reloadDraft(entry.uri, envs);
  }

  const presetLabels = {
    presets:t('Parameter presets'), search:t('Search or enter a value'), add:t('Add preset'),
    edit:t('Edit'), remove:t('Delete preset'), apply:t('Apply'), save:t('Save'), temporary:t('Temporary'),
    invalid:t('Check the value type.'), empty:t('No parameters found.')
  };

  function draftData(entry, original, fields, values, config, hide) {
    const initial = expandDraft(original, values, hide);
    const draft = entry.draft == null ? initial : expandDraft(entry.draft, values, hide);
    const presets = hide ? undefined : relevantPresets(config, draft === initial ? [initial] : [initial,draft], fields);
    return { initial, draft, fields, presets, temporary:hide ? undefined : entry.temporary, presetLabels };
  }

  function presentation(entry, envs) {
    const names = environments.selected.get(entry.uri.toString()) || [];
    return draftData(entry, entry.original, entry.fields || [], valuesFor(entry.uri, envs),
      environments.presets(envs, names), maskingEnabled(vscode));
  }

  function savePresets(entry, temporary) {
    if (!temporary || typeof temporary !== 'object' || Array.isArray(temporary)) return;
    if (Object.values(temporary).every(list => Array.isArray(list) && list.every(v => typeof v === 'string'))) {
      entry.temporary = temporary;
    }
  }

  async function reloadDraft(uri, envs) {
    refreshEnvironment();
    if (current?.uri.toString() === uri.toString()) await updateEditor(envs);
  }

  let revision = 0;
  async function updateEditor(envs) {
    const rev = ++revision;
    if (!view) return;
    const entry = current?.original != null ? current : undefined;
    let data;
    if (entry) {
      try {
        envs ??= await environments.read(entry.uri, vscode.workspace.getWorkspaceFolder(entry.uri)?.uri.fsPath);
        data = presentation(entry, envs);
      } catch (error) {
        vscode.window.showWarningMessage(error.message);
        const raw = text => ({text, slots:[]});
        data = {initial:raw(entry.original),draft:raw(entry.draft ?? entry.original),fields:entry.fields};
      }
    }
    if (rev !== revision || (entry && current !== entry) || !view) return;
    view.webview.postMessage({
      type: 'load', id: entry?.id,
      title: entry ? vscode.workspace.asRelativePath(entry.uri) + ':' + (entry.start + 2) : t('Click Edit in a Markdown preview.'),
      original: entry?.original, text: data?.draft.text, data, variables: t('Temporary variables'),
      label: entry && environment(entry.uri), send: t('Send draft'), reset: t('Reset'),
      sending: t('Sending…'), selected: entry && environments.selected.has(entry.uri.toString()),
      editor: t('HTTP request'), busy: entry && ['send', 'draft'].includes(sending.get(entry.slot))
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
      if (message.type === 'variables') return run(current, 'variables');
      if (message.type === 'environment') return run(current, 'environment');
      if (typeof message.text !== 'string') return;
      current.draft = message.text;
      savePresets(current, message.temporary);
      if (message.type === 'send') return run(current, 'draft');
    });
    web.html = readFileSync(context.asAbsolutePath('editor.html'), 'utf8')
      .replace('__DRAFT__', () => ['presets.js', 'draft.js'].map(file => readFileSync(context.asAbsolutePath(file), 'utf8')).join('\n'))
      .replace('__TOOLBAR__', () => readFileSync(context.asAbsolutePath('preview.css'), 'utf8'))
      .replaceAll('__NONCE__', randomUUID());
  }

  function forget(entry) {
    if (entry === inline) inline = undefined;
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
    if (!changed) {
      environments.selected.delete(document.uri.toString());
      overrides.delete(document.uri.toString());
    }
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
    if (!entry || !['send', 'edit', 'environment', 'variables'].includes(action)) return stale();
    return run(entry, action);
  }

  function variablesLink(href) {
    return '<a class="mhr-vars" href="' + href + '/variables" title="' +
      escapeHtml(t('Temporary variables')).replaceAll('"', '&quot;') + '">{…}</a>';
  }

  // 仅供内置交互预览。每轮渲染共用文档行和环境，导出 HTML 不嵌入草稿。
  function previewData(env, entry, token) {
    if (!env.resourceProvider?.asWebviewUri) return '';
    let render = renders.get(env);
    if (!render) {
      const doc = vscode.workspace.textDocuments.find(d => d.uri.toString() === entry.uri.toString());
      if (!doc) return '';
      render = {lines:doc.getText().split(/\r?\n/), hide:maskingEnabled(vscode)};
      renders.set(env, render);
    }
    const original = token.content.replace(/\n$/, '');
    if (!render.hide) {
      if (render.failed) return '';
      try {
        if (!render.values) {
          const envs = environments.preview(entry.uri, vscode.workspace.getWorkspaceFolder(entry.uri)?.uri.fsPath);
          render.values = valuesFor(entry.uri, envs);
          render.presets = environments.presets(envs, environments.selected.get(entry.uri.toString()) || []);
        }
      } catch {
        render.failed = true;
        return '';
      }
    }
    const data = draftData(entry, original, requestFields(render.lines, entry).input,
      render.values || {}, render.presets, render.hide);
    if (data.draft === data.initial) delete data.draft;
    entry.key ??= randomBytes(32);
    const payload = Buffer.from(JSON.stringify({
      ...data,
      key:entry.key.toString('base64'), sequence:entry.sequence || 0,
      send:t('Send draft'), reset:t('Reset'), close:t('Exit'),
      variables:t('Temporary variables'), environment:environment(entry.uri), editor:t('HTTP request'),
      selected:environments.selected.has(entry.uri.toString())
    })).toString('base64');
    return ' data-draft="' + payload + '"' + (inline === entry ? ' data-open="true"' : '');
  }

  // 内置预览只提供链接回调。用本次编辑的临时密钥保护草稿，避免明文进入 URI。
  function applyInline(id, payload) {
    const entry = requests.get(id);
    if (!vscode.workspace.isTrusted || !entry?.key || sending.has(entry.slot)) return;
    let message;
    try {
      const bytes = Buffer.from(payload, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', entry.key, bytes.subarray(0,12));
      decipher.setAuthTag(bytes.subarray(-16));
      message = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12,-16)), decipher.final()]).toString());
    } catch { return stale(); }
    if (typeof message?.text !== 'string' || !Number.isSafeInteger(message.sequence) ||
        message.sequence <= (entry.sequence || 0) || !['draft','close','variables','environment'].includes(message.action)) return;
    entry.sequence = message.sequence;
    entry.draft = message.text;
    savePresets(entry, message.temporary);
    inline = message.action === 'close' ? undefined : entry;
    if (message.action === 'close' && current !== entry) return;
    current = entry;
    if (view) updateEditor();
    if (message.action === 'close') return;
    return run(entry, message.action);
  }

  function handleUri(uri) {
    const [id, action, ...extra] = uri.path.slice(1).split('/');
    if (action === 'apply' && extra.length === 1) return applyInline(id, extra[0]);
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
      if (['edit','variables','environment'].includes(action)) {
        entry.original = lines.slice(entry.start + 1, entry.end).join('\n');
        entry.fields = requestFields(lines, entry).input;
      }
      if (action === 'edit') {
        inline = undefined;
        current = entry;
        await vscode.commands.executeCommand(editorId + '.focus');
        if (current === entry) await updateEditor();
        return;
      }
      const envs = await environments.read(entry.uri, vscode.workspace.getWorkspaceFolder(entry.uri)?.uri.fsPath);
      if (session !== generation) return;
      if (!requests.has(entry.id) || document.isClosed || document.version !== version) return stale();
      if (action === 'variables') return await editVariables(entry, envs, session);
      if (action === 'environment') {
        await chooseEnvironment(entry, envs, session);
        return;
      }
      const edited = action === 'draft';
      const template = edited ? draft : lines.slice(entry.start + 1, entry.end).join('\n');
      const names = environments.selected.get(entry.uri.toString());
      // 打开普通 Markdown 也会激活 CodeLens，第一次发送才加载 Undici。
      const { parseRequest, createTransport } = require('./http');
      const custom = overrides.get(entry.uri.toString());
      const values = valuesFor(entry.uri, envs);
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
          !requests.has(entry.id) || custom !== overrides.get(entry.uri.toString()) || names !== environments.selected.get(entry.uri.toString()) ||
          (edited && (current !== entry || entry.draft !== draft))) return stale();
      if (!transport) {
        transport = createTransport();
      }
      await response.send(transport, request, template, makeResend(entry.id, action, edited && digest(draft)), values, requestFields(lines, entry).output);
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
        const draftData = previewData(env, requests.get(id), token);
        const method = token.content.match(/^(?:[ \t]*(?:#.*|\/\/.*)?\r?\n)*[ \t]*(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s/i)?.[1].toUpperCase();
        const envLabel = escapeHtml(environment(uri));
        const selected = environments.selected.has(uri.toString());
        return '<div class="mhr-actions"' + draftData + '>' +
          '<a href="' + href + '" class="mhr-send">' + escapeHtml(t('Send Request')) +
          (method ? '<span class="mhr-method">' + method + '</span>' : '') + '</a>' +
          '<a href="' + href + '/edit" class="mhr-edit">' + escapeHtml(t('Edit')) + '</a>' +
          '<a href="' + href + '/environment" class="mhr-env" data-selected="' + selected +
          '" title="' + envLabel.replaceAll('"', '&quot;') + '"><span>' + envLabel + '</span></a>' + variablesLink(href) + '</div>\n' + html;
      };
      return md;
    }
  };
  const editors = registerEditors(vscode, context, register, invoke, environment);
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('markdownHttpRunner.maskSensitive')) {
      inline = undefined;
      refreshEnvironment();
      return updateEditor();
    }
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
      delete entry.fields;
      delete entry.temporary;
      delete entry.key;
      delete entry.sequence;
    }
    inline = undefined;
    overrides.clear();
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
