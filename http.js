const { Agent, request } = require('undici');
const { createGunzip, createInflate, createBrotliDecompress } = require('node:zlib');
const { StringDecoder } = require('node:string_decoder');
const { pipeline } = require('node:stream/promises');
const { STATUS_CODES } = require('node:http');

const {variablePattern, encodeValue} = require('./fields');
const requestLine = /^([A-Z]+)\s+(\S+)(?:\s+HTTP\/1\.[01])?$/i;
const invalid = 'Use one enabled HTTP request per code block.';
const unsupported = 'Scripts and file directives are not supported.';

// 先解析结构，再替换占位符。环境值不能插入新的请求头或改变请求方法。
function parseRequest(text, vars, t) {
  const lines = text.split(/\r?\n/);
  if (lines.some(line => /^\s*(?:#{3}|#{1,2}\s*@disabled\b|\x60{3}|~{3})/i.test(line))) throw Error(t(invalid));
  if (lines.some(line => /^\s*(?:[<>]\s*\{%|[<>]\s+\S|>>|#\s*@(?!name\b)|@[\w.-]+\s*=)/i.test(line))) {
    throw Error(t(unsupported));
  }
  let i = 0;
  while (i < lines.length && /^\s*(?:#|\/\/|$)/.test(lines[i])) i++;
  const match = requestLine.exec(lines[i++]?.trim());
  if (!match) throw Error(t(invalid));
  const method = match[1].toUpperCase();
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method)) throw Error(t(invalid));
  function expand(input) {
    const result = input.replace(variablePattern, (_, key, mode) => {
      if (!Object.hasOwn(vars, key)) throw Error(t('Missing variable: {0}', key));
      return encodeValue(vars[key],mode);
    });
    if (result.includes('{{')) throw Error(t(invalid));
    return result;
  }

  let target = match[2];
  while (i < lines.length && /^\s*[?&]/.test(lines[i])) target += lines[i++].trim();
  const address = expand(target);
  if (!/^https?:\/\/[^\s]+$/i.test(address) || !URL.canParse(address)) throw Error(t(invalid));
  const url = new URL(address);
  if (url.username || url.password) throw Error(t(invalid));
  const headers = Object.create(null);
  for (; i < lines.length && lines[i].trim(); i++) {
    const header = /^([!#$%&'*+.^_\x60|~\w-]+):[ \t]*(.*)$/.exec(lines[i]);
    if (!header) throw Error(t(invalid));
    const name = header[1].toLowerCase();
    const value = expand(header[2].trim());
    if (/[\r\n\0]/.test(value) || name in headers) throw Error(t(invalid));
    if (name !== 'content-length') headers[name] = value;
  }
  const raw = lines.slice(i + 1);
  if (raw.some(line => /^[A-Z]+\s+(?:https?:\/\/|\{\{)/i.test(line.trim()))) throw Error(t(invalid));
  const multipart = /^multipart\//i.test(headers['content-type']);
  const body = raw.length ? expand(raw.join(multipart ? '\r\n' : '\n')) : undefined;
  if (method === 'HEAD' && body) throw Error(t(invalid));
  return { method, url, headers, body };
}

function createTransport() {
  // 一个 origin 复用一个客户端。独立的 Agent 不修改其他 VS Code 扩展的网络设置。
  const agent = new Agent({ connections: 1, pipelining: 1, keepAliveTimeout: 60000 });
  async function send({ method, url, headers, body }, signal, onData, t) {
    const started = performance.now();
    const elapsed = () => Math.round((performance.now() - started) * 10) / 10;
    // 面板串行发送，只有新建连接时 Agent 才会触发 connect。
    let connect, res;
    function connected(origin) {
      if (origin.origin === url.origin) connect = elapsed();
    }
    agent.on('connect', connected);
    try {
      res = await request(url, {
        dispatcher: agent, method, headers, body, signal,
        headersTimeout: 30000, bodyTimeout: 60000
      });
    } finally {
      agent.off('connect', connected);
    }
    const head = { status: res.statusCode, reason: STATUS_CODES[res.statusCode], headers: res.headers, connect, firstByte: elapsed() };
    const mime = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    let binary = /^(?:(?:image|audio|video|font|model)\/|application\/(?:octet-stream|pdf|zip|gzip|x-(?:rar|7z|tar|gzip|bzip)|wasm|vnd\.(?:ms-|openxmlformats)))/.test(mime) && !mime.endsWith('+xml');
    const stream = /^text\/event-stream\b/i.test(res.headers['content-type']);
    const decoder = new StringDecoder('utf8');
    const encoding = res.headers['content-encoding']?.toLowerCase();
    const decompress = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate };
    let bytes = 0, pending = '', last = 0, timer;
    function flush() {
      onData({ ...head, bytes, elapsed: elapsed(), chunk: pending });
      pending = '';
      last = performance.now();
    }
    async function consume(source) {
      try {
        for await (const chunk of source) {
          bytes += chunk.length;
          if (bytes > 16 * 1024 * 1024) throw Error(t('Response exceeds 16 MiB.'));
          if (!binary && !stream && /[\x00-\x08\x0e-\x1f]/.test(chunk.toString('latin1', 0, 512))) {
            binary = true;
            pending = '';
          }
          if (binary) continue;
          pending += decoder.write(chunk);
          if (!stream || timer) continue;
          // 合并密集事件，稀疏事件也须及时展示，不能一直等到下一个数据块。
          const delay = last + 40 - performance.now();
          if (!last || delay <= 0) flush();
          else timer = setTimeout(() => { timer = undefined; flush(); }, delay);
        }
      } finally {
        clearTimeout(timer);
      }
    }
    if (method !== 'HEAD' && ![204, 304].includes(res.statusCode) && Object.hasOwn(decompress, encoding)) {
      await pipeline(res.body, decompress[encoding](), consume, { signal });
    } else {
      await consume(res.body);
    }
    return { ...head, bytes, elapsed: elapsed(), binary, mime, chunk: binary ? '' : pending + decoder.end(), done: true };
  }
  return { send, dispose() { void agent.destroy(); } };
}

module.exports = { parseRequest, createTransport };
