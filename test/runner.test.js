const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../extension'), 'utf8');

function fixture(method = 'GET') {
  let editor, message, change;
  const updates = [];
  const calls = [];
  const warnings = [];
  const errors = [];
  const uri = { scheme: 'file', fsPath: require('node:path').resolve('test/demo.md'), toString: () => 'file:///demo.md' };
  const document = {
    uri, version: 1, lineCount: 3,
    getText: () => '```http\r\n' + method + ' http://localhost/example\r\n```'
  };
  const envs = new Map();
  const api = {
    workspace: {
      isTrusted: true, getWorkspaceFolder: () => undefined, openTextDocument: async () => document,
      onDidCloseTextDocument() {}, onDidChangeTextDocument(fn) { change = fn; }, asRelativePath: () => 'demo.md',
      getConfiguration: () => ({ get: (_, fallback) => fallback })
    },
    window: {
      registerUriHandler() {}, showQuickPick: async items => items,
      registerWebviewViewProvider(_, provider) { editor = provider; },
      showWarningMessage: async message => { warnings.push(message); },
      showErrorMessage: message => errors.push(message)
    },
    commands: { executeCommand: async (...args) => { calls.push(args); } },
    env: { uriScheme: 'vscode' }, l10n: { t: text => text }
  };
  const mod = {};
  const modules = {
    vscode: api,
    './http': require('../http'),
    './response': { responseView: () => ({ send: (_, req, template) => calls.push(['request', req, template]) }) },
    './environments': { environmentStore: t => ({ ...require('../environments').environmentStore(t), read: async () => envs }) }
  };
  vm.runInNewContext(source, { module: mod, require: name => modules[name] || require(name) });
  const provider = mod.exports.activate({ subscriptions: [], asAbsolutePath: name => require.resolve('../' + name),
    extension: { id: 'monstercat.markdown-http-runner' } });
  editor.resolveWebviewView({ onDidDispose() {}, webview: {
    onDidReceiveMessage(fn) { message = fn; }, postMessage(data) { updates.push(data); }
  } });
  const md = provider.extendMarkdownIt({ renderer: { rules: { fence: () => '<pre/>' } } });
  function render(overrides = {}) {
    const token = { map: [0, 3], markup: '```', info: 'http', content: method + ' http://localhost/example\n', ...overrides };
    return md.renderer.rules.fence([token], 0, {}, { currentDocument: uri });
  }
  const link = { path: new URL(render().match(/href="([^"]+)"/)[1]).pathname };
  return { api, calls, warnings, errors, document, envs, render, link, updates, message,
    change: () => change({ document }), action: path => provider.handleUri({ path }),
    send: () => provider.handleUri(link) };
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

test('asks before writes and rechecks the document after confirmation', async () => {
  const f = fixture('POST');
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

test('rejects an injected fence and a draft changed while confirming', async () => {
  const f = fixture();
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
  const f = fixture();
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

test('all 15 locales have complete settings and matching message placeholders', () => {
  const locales = fs.readdirSync('l10n').filter(name => name.startsWith('bundle.l10n.'));
  assert.equal(locales.length, 14);
  const placeholders = text => (text.match(/\{\d+\}/g) || []).sort();
  const code = [source, ...['http','environments','response'].map(file => fs.readFileSync(require.resolve('../' + file),'utf8'))].join('\n');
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
