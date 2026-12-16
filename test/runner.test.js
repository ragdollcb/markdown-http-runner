const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../extension'), 'utf8');

function fixture(method = 'GET', policy, directory) {
  let editor, message, change, close, lenses;
  const commands = new Map();
  const updates = [];
  const calls = [];
  const warnings = [];
  const errors = [];
  const uri = { scheme: 'file', fsPath: require('node:path').resolve(directory || 'test','demo.md'), toString: () => 'file:///demo.md' };
  const document = {
    uri, version: 1, lineCount: 3,
    getText: () => '```http\r\n' + method + ' http://localhost/example\r\n```'
  };
  const envs = new Map();
  const api = {
    EventEmitter: class { fire() {} },
    Range: class { constructor(line) { this.line = line; } },
    CodeLens: class { constructor(range, command) { Object.assign(this, { range, command }); } },
    ThemeIcon: class { constructor(id) { this.id = id; } },
    languages: { registerCodeLensProvider(_, provider) { lenses = provider; } },
    workspace: {
      isTrusted: true, textDocuments: [document], getWorkspaceFolder: () => undefined, openTextDocument: async () => document,
      onDidChangeConfiguration() {},
      onDidCloseTextDocument(fn) { close = fn; }, onDidChangeTextDocument(fn) { change = fn; }, asRelativePath: () => 'demo.md',
      getConfiguration: () => ({ get: (key, fallback) => key === 'confirmRequests' && policy ? policy : fallback })
    },
    window: {
      registerUriHandler() {}, showQuickPick: async items => items,
      registerWebviewViewProvider(_, provider) { editor = provider; },
      showWarningMessage: async message => { warnings.push(message); },
      showErrorMessage: message => errors.push(message)
    },
    commands: {
      registerCommand: (name, fn) => commands.set(name, fn),
      executeCommand: async (...args) => { calls.push(args); }
    },
    env: { uriScheme: 'vscode' }, l10n: { t: text => text }
  };
  const mod = {};
  const modules = {
    vscode: api,
    './editors': require('../editors'),
    './http': require('../http'),
    './response': { responseView: () => ({ dispose() {}, missing: (...args) => calls.push(['missing',...args]), send: (_, req, template, resend, values, fields, reuse) => calls.push(['request', req, template, reuse]) }) },
    './privacy': require('../privacy'),
    './fields': require('../fields'),
    './presets': require('../presets'),
    './environments': { environmentStore: t => directory ? require('../environments').environmentStore(t) : ({ ...require('../environments').environmentStore(t), preview: () => envs, read: async () => envs }) }
  };
  vm.runInNewContext(source, { Buffer, module: mod, require: name => modules[name] || require(name) });
  const provider = mod.exports.activate({ subscriptions: [], asAbsolutePath: name => require.resolve('../' + name),
    extension: { id: 'monstercat.markdown-http-runner' } });
  editor.resolveWebviewView({ onDidDispose() {}, webview: {
    onDidReceiveMessage(fn) { message = fn; }, postMessage(data) { updates.push(data); }
  } });
  const md = provider.extendMarkdownIt({ renderer: { rules: { fence: () => '<pre/>' } } });
  function render(overrides = {}, resourceProvider) {
    const token = { map: [0, 3], markup: '```', info: 'http', content: method + ' http://localhost/example\n', ...overrides };
    return md.renderer.rules.fence([token], 0, {}, { currentDocument: uri, resourceProvider });
  }
  const link = { path: new URL(render().match(/href="([^"]+)"/)[1]).pathname };
  return { api, calls, warnings, errors, document, envs, render, link, updates, message, commands, lenses,
    change: () => change({ document }), action: path => provider.handleUri({ path }),
    close: () => close(document), send: () => provider.handleUri(link) };
}

test('renders a stable opaque link for a supported fence only', () => {
  const f = fixture();
  assert.match(f.render(), /Send Request/);
  assert.ok(f.render().includes(f.link.path));
  assert.doesNotMatch(f.render(), /demo.md|example/);
  assert.equal(f.render({ info: 'json' }), '<pre/>');
  assert.equal(f.render({ content: '' }), '<pre/>');
  f.api.workspace.isTrusted = false;
  assert.equal(f.render(), '<pre/>');
});

test('inline drafts require an authenticated payload and reject replay after send or clear', async () => {
  const f = fixture();
  const html = f.render({}, {asWebviewUri() {}});
  const {key} = JSON.parse(Buffer.from(html.match(/data-draft="([^"]+)"/)[1], 'base64'));
  const crypto = require('node:crypto');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm',Buffer.from(key,'base64'),iv);
  const text = 'GET http://localhost/changed';
  const bytes = cipher.update(JSON.stringify({action:'draft', text, sequence:1}));
  const encrypted = Buffer.concat([iv, bytes,cipher.final(),cipher.getAuthTag()]).toString('base64url');
  const url = f.link.path + '/apply/' + encrypted;
  assert.doesNotMatch(url,/localhost/);
  await f.action(url);
  await f.action(url);
  const closeIv = crypto.randomBytes(12);
  const closeCipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key,'base64'),closeIv);
  const closeBytes = closeCipher.update(JSON.stringify({action:'close',text,sequence:2}));
  await f.action(f.link.path + '/apply/' + Buffer.concat([closeIv,closeBytes,closeCipher.final(),closeCipher.getAuthTag()]).toString('base64url'));
  assert.ok(!f.calls.some(c => c[0] === 'markdown.preview.refresh'));
  await f.action(url + 'xx');
  f.commands.get('markdownHttpRunner.clear')();
  await f.action(url);
  assert.deepEqual(f.calls.filter(c => c[0] === 'request').map(c => c[2]), [text]);
  assert.doesNotMatch(f.render(),/data-draft/);
});

test('only interactive previews receive the variables referenced by the current block', () => {
  const f = fixture();
  f.envs.set('$shared', {base_url:'https://local.test',other:'private'});
  const token = {content:'GET {{base_url}}/users\n'};
  assert.doesNotMatch(f.render(token), /data-draft/);
  const html = f.render(token,{asWebviewUri(){}});
  const raw = Buffer.from(html.match(/data-draft="([^"]+)"/)[1],'base64').toString();
  assert.equal(JSON.parse(raw).initial.text,'GET https://local.test/users');
  assert.doesNotMatch(raw,/private/);
});

test('defaults to the first named environment and respects explicit choices until close', async () => {
  const f = fixture();
  f.envs.set('$shared', {base_url:'https://shared.test'});
  f.envs.set('z-dev', {base_url:'https://first.test'});
  f.envs.set('a-prod', {base_url:'https://second.test'});
  const content = 'GET {{base_url}}/items\n';
  f.document.getText = () => '```http\n' + content + '```';
  const render = () => f.render({content}, {asWebviewUri() {}});
  const html = render();
  const path = new URL(html.match(/href="([^"]+)"/)[1]).pathname;
  assert.match(html, /Environment · z-dev/);
  await f.action(path);
  assert.equal(f.calls.at(-1)[1].url.hostname, 'first.test');
  f.api.window.showQuickPick = async items => items.filter(item => item.label === 'a-prod');
  await f.action(path + '/environment');
  assert.match(render(), /Environment · a-prod/);
  await f.action(path);
  assert.equal(f.calls.at(-1)[1].url.hostname, 'second.test');
  f.api.window.showQuickPick = async () => [];
  await f.action(path + '/environment');
  assert.doesNotMatch(render(), /Environment ·/);
  await f.action(path);
  assert.equal(f.calls.at(-1)[1].url.hostname, 'shared.test');
  f.close();
  assert.match(render(), /Environment · z-dev/);
});

test('source actions and preview use the same draft and invalidate old actions together', async () => {
  const f = fixture();
  const actions = (await f.lenses.provideCodeLenses(f.document)).map(lens => lens.command);
  assert.deepEqual(actions.map(a => a.title), ['▶ Send Request', '✎ Edit', '◎ Environment']);
  const [send, edit] = actions;
  assert.equal('/' + send.arguments[0], f.link.path);
  await f.commands.get(edit.command)(...edit.arguments);
  f.message({ id: edit.arguments[0], type: 'change', text: 'GET http://localhost/draft' });
  await f.action(f.link.path + '/edit');
  assert.equal(f.updates.findLast(m => m.type === 'load').text, 'GET http://localhost/draft');
  f.document.getText = () => '';
  f.change();
  f.calls.length = 0;
  await f.commands.get(send.command)(...send.arguments);
  assert.equal(f.calls.length, 0);
  assert.equal(f.warnings.length, 1);
});

test('does not offer actions inside examples, comments, empty or unfinished fences', async () => {
  const f = fixture();
  const example = f.document.getText();
  f.document.getText = () => [
    '````markdown', example, '````', '~~~md', example, '~~~',
    '<!--', example, '-->', '```http', '', '```', '   ```http', 'GET /', '```',
    '```REST', 'GET http://localhost/test', '```', '```http', 'GET /'
  ].join('\r\n');
  const lenses = await f.lenses.provideCodeLenses(f.document);
  assert.equal(lenses.length, 3);
  assert.equal(lenses[0].range.line, 21);
  f.api.workspace.isTrusted = false;
  assert.equal((await f.lenses.provideCodeLenses(f.document)).length, 0);
});

test('rich editor picker targets the active custom tab and sends only the selected request', async () => {
  const f = fixture();
  const uri = f.document.uri;
  const original = f.document.getText();
  f.document.getText = () => original + '\n' + original.replace('/example', '/second');
  f.api.window.activeTextEditor = { document: { uri: { scheme: 'file', fsPath: 'wrong.md' } } };
  f.api.window.tabGroups = { activeTabGroup: { activeTab: { input: { uri } } } };
  f.api.workspace.openTextDocument = async target => {
    assert.equal(target, uri);
    return f.document;
  };
  const picker = {
    onDidAccept(fn) { this.accept = fn; }, onDidTriggerItemButton(fn) { this.item = fn; },
    onDidTriggerButton(fn) { this.gear = fn; }, onDidHide() {}, show() {}, hide() {}
  };
  f.api.window.createQuickPick = () => picker;
  const list = f.commands.get('markdownHttpRunner.requests');
  f.envs.set('local', {});
  await list();
  assert.equal(picker.items.length, 2);
  assert.equal(picker.items[1].description, '#5');
  assert.equal(f.calls.length, 0);
  picker.selectedItems = [picker.items[1]];
  await picker.accept();
  assert.equal(f.calls[0][1].url.pathname, '/second');
  await list(uri);
  const item = picker.items[1];
  await picker.item({ item, button: item.buttons[1] });
  assert.equal(f.updates.findLast(m => m.type === 'load').text, 'GET http://localhost/second');
  assert.match(picker.title, /Environment · local/);
  await picker.gear();
  assert.match(f.render(), /Environment · local/);
});

test('targets the exact document and line once while a request is pending', async () => {
  const f = fixture();
  await Promise.all([f.send(), f.send()]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][1].url.href, 'http://localhost/example');
});

test('rejects changed, untrusted and unknown requests', async () => {
  for (const change of [
    f => { f.document.getText = () => '```http\nGET /changed\n```'; },
    f => { f.api.workspace.isTrusted = false; },
    f => { f.link.path = '/arbitrary'; },
    f => { f.render({ content: 'DELETE /other\n' }); }
  ]) {
    const f = fixture();
    change(f);
    await f.send();
    assert.equal(f.calls.length, 0);
    assert.equal(f.errors.length, 0);
  }
});

test('default sends writes and drafts immediately, explicit always still prompts', async () => {
  assert.equal(require('../package.json').contributes.configuration.properties['markdownHttpRunner.confirmRequests'].default, 'never');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const f = fixture(method);
    await f.send();
    await f.action(f.link.path + '/edit');
    await f.message({ type:'send', id:f.link.path.slice(1), text:method + ' http://localhost/draft' });
    assert.equal(f.calls.filter(c => c[0] === 'request').length, 2);
    assert.equal(f.warnings.length, 0);
  }
  const f = fixture('GET', 'always');
  await f.send();
  assert.equal(f.warnings.length, 1);
  assert.equal(f.calls.length, 0);
});

test('asks before writes and rechecks the document after confirmation', async () => {
  const f = fixture('POST', 'nonReadOnly');
  await f.send();
  assert.equal(f.warnings.length, 1);
  assert.equal(f.calls.length, 0);
  f.api.window.showWarningMessage = async (_, options, action) => {
    if (options.modal) f.document.version++;
    return action;
  };
  await f.send();
  assert.equal(f.calls.length, 0);
  f.api.window.showWarningMessage = async (_, options, action) => action;
  await f.send();
  assert.equal(f.calls.length, 1);
});

test('toolbar uses the first request method and only shows environment variable names', async () => {
  const f = fixture('POST');
  const html = f.render({map: [5, 10], content: '# example\n// comment\npatch https://localhost/path\n'});
  assert.match(html, /class="mhr-method">PATCH<\/span>/);
  assert.equal((html.match(/<a href=/g) || []).length, 3);
  assert.doesNotMatch(html, /localhost|example/);
  f.envs.set('stage"test', {base_url:'secret-host',token:'secret-token'});
  f.api.window.showQuickPick = async (items, options) => {
    assert.match(items[0].description, /base_url.*token/);
    assert.doesNotMatch(JSON.stringify(items), /secret/);
    assert.equal(options.matchOnDescription, true);
    return items;
  };
  await f.action(f.link.path + '/environment');
  assert.match(f.render(), /data-selected="true" title="Environment · stage&quot;test"/);
  await f.action(f.link.path + '/edit');
  const load = f.updates.findLast(m => m.type === 'load');
  assert.equal(load.send, 'Send draft');
  assert.equal(load.selected, true);
  assert.equal(load.busy, false);
});

test('variable and preset changes persist in the selected environment without changing shared values', async t => {
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mhr-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const file = path.join(dir,'http-client.env.json');
  fs.writeFileSync(file, JSON.stringify({$shared:{username:'shared',unused:'private'},first:{username:'default'},dev:{username:'local'}}));
  const f = fixture('GET', undefined, dir);
  await f.action(f.link.path + '/edit');
  const id = f.updates.findLast(m => m.type === 'load').id;
  const latest = () => f.updates.findLast(m => m.type === 'load');
  f.message({ id, type:'change', text:'GET https://example.test/{{username}}?page=7' });
  await f.action(f.link.path + '/edit');
  assert.equal(latest().text, 'GET https://example.test/default?page=7');
  assert.doesNotMatch(JSON.stringify(latest()), /private/);
  let receive;
  const messages = [];
  f.api.ViewColumn = {Beside:2};
  f.api.window.createWebviewPanel = () => ({
    onDidDispose(){}, dispose(){}, webview:{
      postMessage(data){ messages.push(data); }, onDidReceiveMessage(cb){ receive = cb; }
    }
  });
  await f.message({id,type:'variables'});
  await receive({type:'ready'});
  const index = name => messages[0].rows.findIndex(row => row.name === name);
  assert.equal(messages[0].rows.filter(row => row.name === 'username').length,1);
  assert.deepEqual([...messages[0].rows[index('username')].list],['default']);
  await receive({type:'save',index:index('username'),value:['demo','guest','alice']});
  assert.equal(messages.at(-1).saved,index('username'));
  assert.equal(latest().text, 'GET https://example.test/demo?page=7');
  const saved = JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(saved.$shared.username, 'shared');
  assert.deepEqual(saved.first.username, ['demo','guest','alice']);
  await receive({type:'save',index:index('query.page'),value:['15','15']});
  assert.equal(messages.at(-1).saved,index('query.page'));
  const store = require('../environments').environmentStore(s=>s);
  const reopened = await store.read(f.document.uri);
  assert.equal(store.values(reopened,['first']).username,'demo');
  assert.deepEqual(store.presets(reopened,['first']).username,['demo','guest','alice']);
  assert.deepEqual(reopened.get('first').$presets['query.page'], ['15']);
  assert.equal(saved.first.$presets,undefined);
  assert.deepEqual(f.warnings,[]);
  f.api.window.showQuickPick = async items => items.filter(item => item.label === 'dev');
  await f.message({ id, type:'environment' });
  assert.equal(latest().text, 'GET https://example.test/local?page=7');
});

test('selects environments per document and escapes labels', async () => {
  const f = fixture();
  f.envs.set('<demo>', { key: 'private' });
  await f.action(f.link.path + '/environment');
  assert.equal(f.calls[0][0], 'markdown.preview.refresh');
  assert.match(f.render(), /Environment · &lt;demo&gt;/);
  assert.doesNotMatch(f.render(), /private/);
  assert.equal(f.render().match(/Send Request/g).length, 1);
  f.api.window.showQuickPick = async () => undefined;
  await f.action(f.link.path + '/environment');
  assert.match(f.render(), /&lt;demo&gt;/);
});

test('closing a document drops selections even when an old picker resolves later', async () => {
  const f = fixture();
  f.envs.set('prod', {});
  await f.action(f.link.path + '/environment');
  assert.match(f.render(), /Environment · prod/);
  f.api.window.showQuickPick = async items => {
    f.close();
    assert.doesNotMatch(f.render(), /prod/);
    return items;
  };
  await f.action(f.link.path + '/environment');
  assert.doesNotMatch(f.render(), /prod/);
});

test('clear removes drafts and environment, invalidates pending confirmation and keeps links usable', async () => {
  const f = fixture('POST', 'nonReadOnly');
  f.envs.set('prod', {});
  await f.action(f.link.path + '/environment');
  await f.action(f.link.path + '/edit');
  const id = f.updates.find(x => x.type === 'load').id;
  f.message({ id, type: 'change', text: 'POST http://localhost/draft' });
  f.api.window.showWarningMessage = async () => {
    f.commands.get('markdownHttpRunner.clear')();
    return 'Send Request';
  };
  await f.send();
  assert.ok(!f.calls.some(c => c[0] === 'request'));
  assert.doesNotMatch(f.render(), /prod/);
  await f.action(f.link.path + '/edit');
  assert.equal(f.updates.filter(x => x.type === 'load').at(-1).text, 'POST http://localhost/example');
});

test('response view batches early events, clears resend and cancels on close', async () => {
  const messages = [];
  let receive, close, signal;
  const api = { l10n: { t: key => key }, ViewColumn: {}, workspace: { isTrusted: true, getConfiguration: () => ({get: () => true}) },
    window: { createWebviewPanel: () => ({
      visible: true,
      onDidDispose(fn) { close = fn; },
      webview: { onDidReceiveMessage(fn) { receive = fn; }, postMessage(data) { messages.push(data); } }
    }) } };
  const view = require('../response').responseView(api, { asAbsolutePath: name => require.resolve('../' + name) });
  const request = { method: 'GET', url: new URL('http://localhost') };
  await view.send({ async send(_, __, emit) {
    for (let i = 0; i < 10000; i++) emit({ chunk: 'x\n' });
    emit({ chunk: '{"token":"abc' });
    emit({ chunk: '123"}\n' });
    return { chunk: 'end', done: true };
  } }, request, 'template', () => assert.fail('cleared request cannot resend'));
  receive({ type: 'ready' });
  assert.equal(messages.length, 2);
  assert.equal(messages[1].chunk, 'x\n'.repeat(10000) + '{"token":"***"}\nend');
  const { id } = messages[0];
  receive({ type: 'clear', id });
  receive({ type: 'resend', id });
  const pending = view.send({ send(_, s) {
    signal = s;
    return new Promise(resolve => s.addEventListener('abort', () => resolve({ done: true })));
  } }, request, 'template');
  close();
  assert.equal(signal.aborted, true);
  await pending;
  assert.equal(messages.length, 3);
});

test('rejects an injected fence and a draft changed while confirming', async () => {
  const f = fixture('GET', 'nonReadOnly');
  await f.action(f.link.path + '/edit');
  const id = f.link.path.slice(1);
  f.calls.length = 0;
  await f.message({ type: 'send', id, text: 'GET /draft\n```\n```http\nGET /other' });
  assert.equal(f.warnings.length, 1);
  f.api.window.showWarningMessage = async (_, options, action) => {
    if (options.modal) f.message({ type: 'change', id, text: 'POST /other' });
    return action;
  };
  await f.message({ type: 'send', id, text: 'POST http://localhost/draft' });
  assert.equal(f.calls.length, 0);
});

test('draft uses the edited method for confirmation and leaves the source intact', async () => {
  const f = fixture('GET', 'nonReadOnly');
  await f.action(f.link.path + '/edit');
  const text = 'POST http://localhost/changed\n\n{"text":"今天行情？"}';
  const event = { id: f.link.path.slice(1), type: 'send', text };
  f.calls.length = 0;
  await f.message(event);
  assert.equal(f.warnings.length, 1);
  assert.equal(f.calls.length, 0);
  f.api.window.showWarningMessage = async (_, options, action) => action;
  await Promise.all([f.message(event), f.message(event)]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][2], text);
  assert.equal(f.calls[0][1].method, 'POST');
  assert.equal(f.calls[0][1].body, '{"text":"今天行情？"}');
  await f.send();
  assert.equal(f.calls[1][1].method, 'GET');
  assert.match(f.document.getText(), /GET http:\/\/localhost\/example/);
});

test('isolates drafts and discards them when source changes', async () => {
  const f = fixture();
  const second = new URL(f.render({ map: [3, 6] }).match(/href="([^"]+)"/)[1]).pathname;
  const original = f.document.getText();
  f.document.getText = () => original + '\n' + original;
  f.document.lineCount = 6;
  const latest = () => f.updates.findLast(m => m.type === 'load').text;
  await f.action(f.link.path + '/edit');
  const id = f.link.path.slice(1);
  f.message({ id, type: 'change', text: 'GET /draft' });
  await f.action(second + '/edit');
  assert.equal(latest(), 'GET http://localhost/example');
  await f.action(f.link.path + '/edit');
  assert.equal(latest(), 'GET /draft');
  f.document.getText = () => original.replace('example', 'new');
  f.change();
  assert.equal(latest(), undefined);
  f.calls.length = 0;
  await f.message({ id, type: 'send', text: 'GET /draft' });
  assert.equal(f.calls.length, 0);
});

test('response hints and connection failures use the active locale', async () => {
  const zh = require('../l10n/bundle.l10n.zh-cn.json');
  const messages = [];
  let receive;
  const api = { l10n: { t: key => zh[key] }, ViewColumn: {},
    workspace: { getConfiguration: () => ({get: (_, fallback) => fallback}) },
    window: { createWebviewPanel: () => ({
      visible: true, onDidDispose() {},
      webview: { onDidReceiveMessage(fn) { receive = fn; }, postMessage(data) { messages.push(data); } }
    }) } };
  const view = require('../response').responseView(api, { asAbsolutePath: name => require.resolve('../' + name) });
  for (const [code, expected] of [['ENOTFOUND','无法解析主机名。'], ['ECONNREFUSED','连接被拒绝，请检查地址和端口。'], ['UND_ERR_HEADERS_TIMEOUT','请求超时。']]) {
    await view.send({ send() { throw Object.assign(new Error('network error'), {code}); } },
      {method:'GET',url:new URL('http://localhost')}, 'GET http://localhost');
    receive({type:'ready'});
    assert.equal(messages.at(-1).error, expected);
    assert.equal(messages.at(-2).labels.copied, '已复制');
    assert.equal(messages.at(-2).labels.next, '下一个匹配项');
  }
});

test('all 15 locales have complete settings and matching message placeholders', () => {
  const locales = fs.readdirSync('l10n').filter(name => name.startsWith('bundle.l10n.'));
  assert.equal(locales.length, 14);
  const placeholders = text => (text.match(/\{\d+\}/g) || []).sort();
  const code = [source, ...['http','environments','response','editors','privacy'].map(file => fs.readFileSync(require.resolve('../' + file),'utf8'))].join('\n');
  const keys = [...code.matchAll(/(?:\bt\(|const (?:refresh|invalid|unsupported) = )'([^']+)'/g)].map(m => m[1]);
  for (const name of locales) {
    const messages = require('../l10n/' + name);
    const settings = require('../' + name.replace('bundle.l10n', 'package.nls'));
    for (const key of Object.keys(require('../package.nls.json'))) assert.ok(settings[key]?.trim(), name + key);
    for (const key of keys) {
      assert.ok(messages[key]?.trim(), name + key);
      assert.deepEqual(placeholders(messages[key]), placeholders(key));
    }
  }
});

test('preview shows escaped input comments and keeps output descriptions separate', () => {
  const f = fixture();
  const content = 'GET http://localhost/example\n';
  const lines = ['### 请求参数','| 参数 | 类型 | 注释 |','|---|---|---|','|page|int|<img>页码|',
    '```http',content.trim(),'```','### 返回字段','|字段|注释|','|---|---|','|id|会话编号|'];
  f.document.getText = () => lines.join('\n');
  const html = f.render({content,map:[4,7]},{asWebviewUri(){}});
  assert.match(html, /Request fields · 1/);
  assert.match(html, /&lt;img&gt;页码/);
  assert.doesNotMatch(html, /<img>|会话编号/);
});

test('missing variables are collected once, sent once or saved to a private environment together', async t => {
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'mhr-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const f = fixture('GET',undefined,dir);
  const content = 'GET {{url}}?q={{name}}&other={{name}}\n';
  f.document.getText = () => '```http\n' + content + '```';
  const link = new URL(f.render({content}).match(/href="([^"]+)"/)[1]).pathname;
  await f.action(link);
  assert.equal(f.calls.length,1);
  const [type,keys,,fill] = f.calls[0];
  assert.equal(type,'missing');
  assert.deepEqual([...keys],['url','name']);
  const input = {url:'https://example.test',name:'hello'};
  await assert.rejects(fill({...input,url:'invalid'},true,()=>true));
  assert.deepEqual(fs.readdirSync(dir),[]);
  await fill(input,false,()=>true);
  assert.equal(f.calls.at(-1)[1].url.search,'?q=hello&other=hello');
  assert.deepEqual(fs.readdirSync(dir),[]);
  await f.action(link);
  await f.calls.at(-1)[3](input,true,()=>true);
  assert.equal(f.calls.at(-1)[0],'request');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'http-client.private.env.json'),'utf8')),{$shared:input});
  await f.action(link);
  assert.equal(f.calls.at(-1)[0],'request');
});

test('pinned responses retain their own panel and release all views on clear', async () => {
  const panels = [];
  const api = {l10n:{t:s=>s},ViewColumn:{Beside:2},workspace:{isTrusted:true,getConfiguration:()=>({get:()=>false})},
    window:{createWebviewPanel(_,title,options){
      const p = {title,visible:true,viewColumn:options.viewColumn,messages:[],
        webview:{onDidReceiveMessage(cb){p.receive=cb;},postMessage(data){p.messages.push(data);}},
        onDidDispose(cb){p.close=cb;},dispose(){p.closed=true;p.close();}};
      panels.push(p);
      return p;
    }}};
  const view = require('../response').responseView(api,{asAbsolutePath:name=>require.resolve('../'+name)});
  const send = name => view.send({send:async()=>({chunk:name,done:true})},
    {method:'GET',url:new URL('http://localhost/'+name)},'GET http://localhost/'+name);
  await send('first');
  const p = panels[0];
  await p.receive({type:'ready'});
  await p.receive({type:'pin',id:p.messages[0].id});
  assert.match(p.title,/first/);
  const before = p.messages.length;
  await send('second');
  await send('third');
  assert.equal(panels.length,2);
  assert.equal(p.messages.length,before);
  await panels[1].receive({type:'ready'});
  assert.equal(panels[1].messages.at(-1).chunk,'third');
  view.dispose();
  assert.ok(panels.every(p=>p.closed));
});

test('reuse a field in a different draft without sending or changing Markdown', async () => {
  const f = fixture();
  f.envs.set('dev',{});
  const original = f.document.getText();
  const doc = original + '\n' + original.replace('/example','/other?session_id={{session_id}}');
  f.document.getText = () => doc;
  f.api.window.showQuickPick = async items => items[0];
  await f.send();
  const reuse = f.calls.find(c=>c[0]==='request')[3];
  await reuse({path:['session_id'],raw:'"a&b#"',type:'string'},()=>true);
  assert.equal(f.updates.findLast(m=>m.type==='load').text,'GET http://localhost/other?session_id=a%26b%23');
  assert.equal(f.calls.filter(c=>c[0]==='request').length,1);
  assert.equal(f.document.getText(),doc);
});
