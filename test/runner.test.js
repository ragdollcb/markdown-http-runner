const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../extension'), 'utf8');

function fixture(method = 'GET') {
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
  const api = {
    workspace: {
      isTrusted: true, openTextDocument: async () => document,
      onDidCloseTextDocument() {}, asRelativePath: () => 'demo.md',
      getConfiguration: () => ({ get: (_, fallback) => fallback })
    },
    extensions: { getExtension: () => ({
      activate: async () => ({ documentStore: { getHttpFile: async () => file } })
    }) },
    window: {
      registerUriHandler() {},
      showWarningMessage: async message => { warnings.push(message); },
      showErrorMessage: message => errors.push(message)
    },
    commands: { executeCommand: async (...args) => { calls.push(args); } },
    env: { uriScheme: 'vscode' }, l10n: { t: text => text }
  };
  const mod = {};
  vm.runInNewContext(source, { module: mod, require: name => name === 'vscode' ? api : require(name) });
  const provider = mod.exports.activate({ subscriptions: [], extension: { id: 'monstercat.markdown-http-runner' } });
  const md = provider.extendMarkdownIt({ renderer: { rules: { fence: () => '<pre/>' } } });
  function render(overrides = {}) {
    const token = { map: [0, 3], markup: '```', info: 'http', content: method + ' /example\n', ...overrides };
    return md.renderer.rules.fence([token], 0, {}, { currentDocument: uri });
  }
  const link = { path: new URL(render().match(/href="([^"]+)"/)[1]).pathname };
  return { api, calls, warnings, errors, document, file, region, render, link, send: () => provider.handleUri(link) };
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
  const f = fixture();
  f.api.extensions.getExtension = () => undefined;
  await f.send();
  assert.equal(f.calls.length, 0);
  assert.match(f.errors[0], /httpYac/);
});
