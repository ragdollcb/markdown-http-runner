const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../extension'), 'utf8');

function fixture(method = 'GET', missing = false) {
  let editor, message, change;
  const updates = [];
  const calls = [];
  const warnings = [];
  const errors = [];
  const uri = { scheme: 'file', toString: () => 'file:///demo.md' };
  const document = {
    uri, version: 1, lineCount: 3,
    getText: () => '```http\r\n' + method + ' /example\r\n```'
  };
  const region = { request: { method }, symbol: { startLine: 1 } };
  const file = { httpRegions: [region] };
  const store = {
    getHttpFile: async () => file,
    getActiveEnvironment: () => ['demo'],
    async parse(uri, text) {
      assert.equal(uri, document.uri);
      return { text, httpRegions: [{ symbol: { startLine: 1 }, request: { method: text.split('\n')[1].split(' ')[0] } }] };
    },
    async send(ctx) { calls.push(['draft', ctx]); await ctx.logResponse('ok'); }
  };
  const api = {
    workspace: {
      isTrusted: true, openTextDocument: async () => document,
      onDidCloseTextDocument() {}, onDidChangeTextDocument(fn) { change = fn; }, asRelativePath: () => 'demo.md',
      getConfiguration: () => ({ get: (_, fallback) => fallback })
    },
    extensions: { getExtension: () => missing ? undefined : ({
      activate: async () => ({ documentStore: store, responseStore: { add: data => calls.push(['response', data]) } })
    }) },
    window: {
      registerUriHandler() {},
      registerWebviewViewProvider(_, provider) { editor = provider; },
      showWarningMessage: async message => { warnings.push(message); },
      showErrorMessage: message => errors.push(message)
    },
    commands: { executeCommand: async (...args) => { calls.push(args); } },
    env: { uriScheme: 'vscode' }, l10n: { t: text => text }
  };
  const mod = {};
  vm.runInNewContext(source, { module: mod, require: name => name === 'vscode' ? api : require(name) });
  const provider = mod.exports.activate({ subscriptions: [], asAbsolutePath: name => require.resolve('../' + name),
    extension: { id: 'monstercat.markdown-http-runner' } });
  editor.resolveWebviewView({ onDidDispose() {}, webview: {
    onDidReceiveMessage(fn) { message = fn; }, postMessage(data) { updates.push(data); }
  } });
  const md = provider.extendMarkdownIt({ renderer: { rules: { fence: () => '<pre/>' } } });
  function render(overrides = {}) {
    const token = { map: [0, 3], markup: '```', info: 'http', content: method + ' /example\n', ...overrides };
    return md.renderer.rules.fence([token], 0, {}, { currentDocument: uri });
  }
  const link = { path: new URL(render().match(/href="([^"]+)"/)[1]).pathname };
  return { api, calls, warnings, errors, document, file, region, render, link, updates, message, store,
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
  const [command, editor, line] = f.calls[0];
  assert.equal(command, 'httpyac.send');
  assert.equal(editor.document, f.document);
  assert.equal(line, 1);
});

test('rejects changed, disabled, ambiguous, untrusted and unknown requests', async () => {
  for (const change of [
    f => { f.document.getText = () => '```http\nGET /changed\n```'; },
    f => { f.region.metaData = { disabled: true }; },
    f => { f.file.httpRegions.push(f.region); },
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

test('reports missing httpYac without sending', async () => {
  const f = fixture('GET', true);
  await f.send();
  assert.equal(f.calls.length, 0);
  assert.match(f.errors[0], /httpYac/);
});

test('targets the preview document for environment selection and escapes labels', async () => {
  const f = fixture();
  await f.action(f.link.path + '/environment');
  assert.equal(f.calls[0][0], 'httpyac.toggle-env');
  assert.equal(f.calls[0][1].document, f.document);
  f.store.getActiveEnvironment = () => ['<demo>'];
  assert.match(f.render(), /Environment · &lt;demo&gt;/);
  assert.equal(f.render().match(/Send Request/g).length, 1);
});

test('accepts a first-line fence whose httpYac region starts at zero', async () => {
  const f = fixture();
  f.region.symbol.startLine = 0;
  await f.send();
  assert.equal(f.calls[0][0], 'httpyac.send');
  assert.equal(f.calls[0][2], 0);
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
  await f.message({ type: 'send', id, text: 'POST /draft' });
  assert.equal(f.calls.length, 0);
});

test('draft uses the edited method for confirmation and leaves the source intact', async () => {
  const f = fixture();
  await f.action(f.link.path + '/edit');
  const text = 'POST /changed\n\n{"text":"今天行情？"}';
  const event = { id: f.link.path.slice(1), type: 'send', text };
  f.calls.length = 0;
  await f.message(event);
  assert.equal(f.warnings.length, 1);
  assert.equal(f.calls.length, 0);
  f.api.window.showWarningMessage = async (_, options, action) => action;
  await Promise.all([f.message(event), f.message(event)]);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0][1].httpFile.text, '```http\n' + text + '\n```');
  assert.equal(f.calls[0][1].activeEnvironment[0], 'demo');
  assert.deepEqual(f.calls[1], ['response', 'ok']);
  await f.send();
  assert.equal(f.calls[2][0], 'httpyac.send');
  assert.match(f.document.getText(), /GET \/example/);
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
  assert.equal(latest(), 'GET /example');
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
  const keys = [...source.matchAll(/(?:\bt\(|const (?:refresh|unavailable|invalid|failed) = )'([^']+)'/g)].map(m => m[1]);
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
