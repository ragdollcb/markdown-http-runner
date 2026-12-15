// 对常见凭据字段做展示层脱敏，发送的原始对象不变。
const sensitive = /(?:authorization|cookie|token|secret|password|passwd|pwd|api[-_]?key|access[-_]?key|private[-_]?key|session(?:[-_]?id)?|signature|(?:^|[-_.])sign|credentials?)$/i;
const mask = '***';

function maskHeaders(headers) {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) =>
    [name, sensitive.test(name) ? mask : Array.isArray(value) ? value.map(maskText) : maskText(value)]));
}

// 只扫描命中敏感键的值，避免长字符串在正则回溯时耗尽调用栈。
function maskFields(text) {
  const keys = /"([\w.-]{1,128})"\s*:\s*/g;
  let part = 0, output = '', match;
  while ((match = keys.exec(text))) {
    if (!sensitive.test(match[1])) continue;
    const start = keys.lastIndex;
    let end = start, depth = 0, quoted = false;
    for (; end < text.length; end++) {
      const char = text[end];
      if (quoted && char === '\\') { end++; continue; }
      if (char === '"') quoted = !quoted;
      else if (!quoted) {
        if (char === '{' || char === '[') depth++;
        else if (depth && (char === '}' || char === ']')) depth--;
        else if (!depth && /[,\s}\]]/.test(char)) break;
      }
      if (!quoted && !depth && /["}\]]/.test(char)) { end++; break; }
    }
    output += text.slice(part, start) + '"***"';
    part = keys.lastIndex = end;
  }
  return part ? output + text.slice(part) : text;
}

function maskText(text) {
  if (!text) return text;
  return maskFields(text)
    .replace(/^([ \t]*[\w.-]{1,128}:[ \t]*)(.*)$/gm, (line, key) =>
      sensitive.test(key.trim().slice(0, -1)) ? key + mask : line)
    .replace(/(^|[?&;\s])([\w.%-]{1,128})=([^&#\s"']*)/g, (pair, start, name) => {
      let key = name;
      try { key = decodeURIComponent(name); } catch {}
      return sensitive.test(key) ? start + name + '=' + mask : pair;
    })
    .replace(/\bBearer[ \t]+[\w.~+\/=-]+/gi, 'Bearer ***');
}

function curl(request, hide) {
  // POSIX shell 单引号转义，避免参数内容被当作命令执行。
  const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
  const { method, url, headers = {}, body } = request;
  const parts = ['curl', '--globoff', method === 'HEAD' ? '--head' : '-X ' + method];
  for (const [name, value] of Object.entries(hide ? maskHeaders(headers) : headers)) {
    parts.push('-H', quote(name + ': ' + value));
  }
  if (body !== undefined) {
    if (!Object.hasOwn(headers, 'content-type')) parts.push('-H', "'Content-Type:'");
    parts.push('--data-raw', quote(hide ? maskText(body) : body));
  }
  parts.push(quote(hide ? maskText(url.href) : url.href));
  return parts.join(' ');
}

function maskingEnabled(vscode) {
  return vscode.workspace.getConfiguration('markdownHttpRunner').get('maskSensitive', false);
}

// 只传递当前请求引用的变量。忽略请求行之前的注释，和解析器一致。
function requestDetails(template, values, hide, t) {
  const text = template.replace(/^(?:[ \t]*(?:#.*|\/\/.*)?\r?\n)*/, '');
  const variable = /\{\{\s*([\w.$-]+)\s*\}\}/g;
  const mapped = new Map();
  const hidden = new Set();
  if (hide) {
    // 即使变量取名为 value，也不能展示 Authorization 等敏感字段的映射。
    const keys = [];
    const marked = text.replace(variable, (_, key) => 'MHR_VAR_' + keys.push(key) + '_');
    const visible = new Set(maskText(marked).match(/MHR_VAR_\d+_/g));
    keys.forEach((key, i) => {
      if (sensitive.test(key) || !visible.has('MHR_VAR_' + (i + 1) + '_')) hidden.add(key);
    });
  }
  const resolved = text.replace(variable, (raw, key) => {
    if (!Object.hasOwn(values, key)) {
      mapped.set(key, t('Missing variable: {0}', key));
      return raw;
    }
    const value = hidden.has(key) ? mask : String(values[key]);
    mapped.set(key, hide ? maskText(value) : value);
    return value;
  });
  const mappings = [...mapped].map(([key, value]) => '{{' + key + '}} → ' + (value || '""')).join('\n');
  return { mappings, resolved: hide ? maskText(resolved) : resolved };
}

module.exports = { maskText, maskHeaders, curl, maskingEnabled, requestDetails };
