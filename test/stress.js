// node --expose-gc test/stress.js [requests] [pause-ms]
const { createServer } = require('node:http');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const assert = require('node:assert/strict');
const { createTransport } = require('../http');

async function main() {
  const count = Number(process.argv[2] || 10000);
  const pause = Number(process.argv[3] || 0);
  const payload = JSON.stringify({ text: 'a'.repeat(8192) });
  let connections = 0, live = 0, peak = 0;
  const server = createServer((_, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(payload);
  });
  server.on('connection', socket => {
    connections++;
    peak = Math.max(peak, ++live);
    socket.on('close', () => live--);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const transport = createTransport();
  const url = new URL('http://127.0.0.1:' + server.address().port);
  const start = Date.now();
  function sample(i) {
    global.gc?.();
    const { heapUsed, rss, external } = process.memoryUsage();
    const mib = bytes => (bytes / 1048576).toFixed(2);
    console.log(i, mib(heapUsed), mib(rss), mib(external), live, connections, peak, Date.now() - start);
  }
  console.log('requests heapMiB rssMiB externalMiB live total peak elapsedMs');
  try {
    for (let i = 1; i <= count; i++) {
      const result = await transport.send({ method: 'GET', url, headers: {} }, new AbortController().signal, () => {}, s => s);
      assert.equal(result.chunk, payload);
      if (i % 1000 === 0 || i === count) sample(i);
      if (pause) await sleep(pause);
    }
  } finally {
    transport.dispose();
    server.close();
    await once(server, 'close');
    await sleep(100);
    sample('closed');
    assert.equal(live, 0);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
