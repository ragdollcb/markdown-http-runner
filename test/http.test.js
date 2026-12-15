const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { gzipSync, brotliCompressSync } = require('node:zlib');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createTransport, parseRequest } = require('../http');
const { environmentStore } = require('../environments');

const t = (message, value) => message.replace('{0}', value);

test('rejects unresolved variables, ambiguous requests, scripts and header injection', () => {
  for (const text of [
    '# @disabled\nGET https://example.org',
    'GET {{unknown}}',
    'GET https://example.org\n\nGET https://other.test',
    'POST https://example.org\n###\nDELETE https://other.test',
    'POST https://example.org\n\n> {% client.log("hello"); %}',
    'POST https://example.org\n\n< ./file',
    'GET file:///foo',
    'GET https://example.org\nX-Test: {{bad}}'
  ]) assert.throws(() => parseRequest(text, { bad: 'hello\r\nX-Bad: yes' }, t), Error, text);
});

test('shared, public and private environments merge and reload from the workspace', async ctx => {
  const root = await mkdtemp(path.join(tmpdir(), 'mhr-'));
  ctx.after(() => rm(root, { recursive: true, force: true }));
  const uri = { fsPath: path.join(root, 'docs', 'demo.md') };
  const store = environmentStore(t);
  const file = path.join(root, 'http-client.private.env.json');
  await writeFile(path.join(root, 'http-client.env.json'), '{"$shared":{"x":1},"dev":{"key":"first","v":2}}');
  await writeFile(file, '{"dev":{"key":"second"}}');
  assert.equal((await store.read(uri)).size, 0);
  const envs = await store.read(uri, root);
  assert.deepEqual({ ...store.values(envs, ['dev']) }, { x: 1, key: 'second', v: 2 });
  assert.throws(() => store.values(envs, ['prod']), /prod/);
  await writeFile(file, '{"dev":{"key":"changed"}}');
  assert.equal(store.values(await store.read(uri, root), ['dev']).key, 'changed');
  await writeFile(file, '{');
  await assert.rejects(store.read(uri, root), /private.env.json/);
});

async function fixture(ctx, handler) {
  const server = createServer(handler);
  const transport = createTransport();
  ctx.after(() => {
    transport.dispose();
    server.close();
    server.closeAllConnections();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const vars = { base_url: 'http://127.0.0.1:' + server.address().port, username: '小卓', token: 'abc123' };
  return (text, signal, onData = () => {}) => transport.send(parseRequest(text, vars, t), signal, onData, t);
}

test('sends UTF-8 JSON, query and headers, reuses a socket and never caches responses', async ctx => {
  const rows = [];
  const send = await fixture(ctx, async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    rows.push([req.method, req.url, req.headers.quan_shang_sign, body, req.socket.remotePort]);
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: rows.length }));
  });
  const text = 'POST {{base_url}}/search\n?x=1\n&y=2\nquan_shang_sign: {{token}}\nContent-Type: application/json\n\n{"name":"{{username}}"}';
  const a = await send(text);
  const b = await send(text);
  assert.equal(a.status, 201);
  assert.ok(a.connect >= 0 && a.connect <= a.firstByte && a.firstByte <= a.elapsed);
  assert.equal(b.connect, undefined);
  assert.equal(a.chunk, '{"id":1}');
  assert.equal(b.chunk, '{"id":2}');
  assert.deepEqual(rows[0].slice(0, 4), ['POST', '/search?x=1&y=2', 'abc123', '{"name":"小卓"}']);
  assert.equal(rows[0][4], rows[1][4]);
});

test('binary responses keep metadata without decoding bytes, including gzip and missing MIME', async ctx => {
  const send = await fixture(ctx, (req, res) => {
    if (req.url === '/png') res.setHeader('Content-Type', 'image/png');
    if (req.url === '/zip') res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Encoding', 'gzip');
    res.end(gzipSync(req.url === '/raw' ? 'a\0b' : 'abc'));
  });
  for (const path of ['raw','png','zip']) {
    const result = await send('GET {{base_url}}/' + path);
    assert.equal(result.binary, true);
    assert.equal(result.chunk, '');
    assert.equal(result.bytes, 3);
  }
});

test('decodes compressed responses and preserves non-success statuses', async ctx => {
  const send = await fixture(ctx, (req, res) => {
    const gzip = req.url === '/gzip';
    res.writeHead(404, { 'Content-Encoding': gzip ? 'gzip' : 'br' });
    res.end((gzip ? gzipSync : brotliCompressSync)('未找到'));
  });
  for (const type of ['gzip', 'br']) {
    const result = await send('GET {{base_url}}/' + type);
    assert.equal(result.status, 404);
    assert.equal(result.chunk, '未找到');
    assert.equal(result.bytes, 9);
  }
});

test('rejects oversized decompressed bodies and releases the connection for another request', async ctx => {
  const compressed = gzipSync(Buffer.alloc(16 * 1024 * 1024 + 1, 97));
  const send = await fixture(ctx, (req, res) => {
    if (req.url === '/next') return res.end('ok');
    res.writeHead(200, { 'Content-Encoding': 'gzip' });
    res.end(compressed);
  });
  await assert.rejects(send('GET {{base_url}}/large'), /16 MiB/);
  assert.equal((await send('GET {{base_url}}/next')).chunk, 'ok');
});

test('streams SSE before completion and cancels without blocking the next request', async ctx => {
  const send = await fixture(ctx, (req, res) => {
    if (req.url === '/next') return res.end('done');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: hello\n\n');
  });
  const controller = new AbortController();
  const chunks = [];
  await assert.rejects(send('GET {{base_url}}/stream', controller.signal, ({ chunk }) => {
    chunks.push(chunk);
    controller.abort();
  }));
  assert.deepEqual(chunks, ['data: hello\n\n']);
  assert.equal((await send('GET {{base_url}}/next')).chunk, 'done');
});
