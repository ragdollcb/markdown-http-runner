const test = require('node:test');
const assert = require('node:assert/strict');
const { maskText, maskHeaders, curl, requestDetails, maskingEnabled } = require('../privacy');

test('masking is opt-in and mapped values respect both variable names and sensitive destinations', () => {
  const settings = require('../package.json').contributes.configuration.properties;
  assert.equal(settings['markdownHttpRunner.maskSensitive'].default, false);
  assert.equal(maskingEnabled({ workspace: { getConfiguration: () => ({get: (_, fallback) => fallback}) } }), false);
  const template = '# {{unused}}\nPOST {{base_url}}/demo\nAuthorization: Bearer {{value}}\n\n{"who":"{{ username }}","x":"{{token}}"}';
  const vars = {base_url:'https://example.test', value:'abc', username:'小卓', token:'secret', unused:'private'};
  const plain = requestDetails(template, vars, false);
  assert.equal(plain.resolved, 'POST https://example.test/demo\nAuthorization: Bearer abc\n\n{"who":"小卓","x":"secret"}');
  assert.equal(plain.mappings, '{{base_url}} → https://example.test\n{{value}} → abc\n{{username}} → 小卓\n{{token}} → secret');
  const hidden = requestDetails(template, vars, true);
  assert.doesNotMatch(JSON.stringify(hidden), /abc|secret|private/);
  assert.match(hidden.mappings, /username}} → 小卓/);
  assert.match(requestDetails('{{missing}}', {}, false, (_, k) => 'missing ' + k).mappings, /missing missing/);
});

test('masks credential fields without changing other values or losing numeric precision', () => {
  const raw = '{"id":9007199254740993,"design":"ok","password":"a\\"b","credentials":{"usr":[1,"}"]},"token":123}';
  assert.equal(maskText(raw), '{"id":9007199254740993,"design":"ok","password":"***","credentials":"***","token":"***"}');
  assert.equal(maskText('GET https://example.test/?api_key=abc&x=1\nquan_shang_sign: private\nCookie: sid=token'),
    'GET https://example.test/?api_key=***&x=1\nquan_shang_sign: ***\nCookie: ***');
  assert.deepEqual(maskHeaders({'set-cookie':['sid=123'], 'x-api-key':'123', accept:'json'}),
    {'set-cookie':'***', 'x-api-key':'***', accept:'json'});
  assert.equal(maskHeaders({location:'https://example.test/?token=private'}).location,'https://example.test/?token=***');
});

test('large JSON string is preserved when masking adjacent secrets', () => {
  const body = 'x'.repeat(8 * 1024 * 1024);
  const safe = maskText(JSON.stringify({body, token:'private'}));
  assert.equal(safe.length, body.length + '{"body":"","token":"***"}'.length);
  assert.ok(safe.endsWith('"token":"***"}'));
});

test('cURL uses POSIX escaping, preserves literal body and never modifies the actual request', () => {
  const req = {method:'POST', url:new URL('https://example.test/?access_token=PRIVATE&n=1'),
    headers:{authorization:'Basic PRIVATE','content-type':'application/json'},
    body: JSON.stringify({text:"it's $(date)",password:'PRIVATE'})};
  const command = curl(req, true);
  assert.doesNotMatch(command,/PRIVATE/);
  assert.ok(command.includes("it'\\''s $(date)"));
  assert.match(command,/--data-raw/);
  assert.equal(curl(req, false).match(/PRIVATE/g).length,3);
  assert.equal(req.headers.authorization,'Basic PRIVATE');
  assert.match(curl({method:'HEAD',url:req.url},true),/--head/);
});
