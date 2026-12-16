// 只在当前接口附近找表。遇到下一个接口或同级标题即停止，避免跨接口套用说明。
const request = /^\x60{3}(?:http|rest)\s*$/i;
const endpoint = /\b(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+(?:https?:|\/|\{\{)/i;
const direction = line => /出参|返回|响应|输出|response|output|returns?\b/i.test(line) ? 'output' :
  /入参|请求|输入|参数|request|input|parameters?|query|body/i.test(line) ? 'input' : '';
const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/)
  .map(s => s.replace(/\\\|/g, '|').replace(/[*\x60]/g, '').trim());

function requestFields(lines, entry) {
  const result = { input: [], output: [] };
  let start = entry.start, end = entry.end, level = 0;
  while (start > 0 && entry.start - start < 150) {
    const line = lines[start - 1];
    if (request.test(line) || /^\s*(?:---+|\x60{3})\s*$/.test(line)) break;
    start--;
    const heading = /^(#{1,6})\s+/.exec(line);
    if (endpoint.test(line) || (heading && !direction(line) && !/示例|example/i.test(line))) {
      level = heading?.[1].length || 0;
      break;
    }
  }
  while (end + 1 < lines.length && end - entry.end < 150) {
    const line = lines[end + 1];
    const heading = /^(#{1,6})\s+/.exec(line);
    if (request.test(line) || endpoint.test(line) || /^\s*---+\s*$/.test(line) ||
        (heading && ((!direction(line) && !/示例|example/i.test(line)) || level && heading[1].length < level))) break;
    end++;
  }
  let section = '';
  for (let i = start; i < end; i++) {
    if (i === entry.start) { i = entry.end; section = ''; continue; }
    const line = lines[i];
    if (/^\s*(?:\x60{3}|~~~)/.test(line)) {
      while (++i <= end && !/^\s*(?:\x60{3}|~~~)/.test(lines[i])) {}
      continue;
    }
    if (!line.includes('|')) {
      if (!endpoint.test(line) && line.length < 100 && direction(line)) section = direction(line);
      continue;
    }
    const header = cells(line);
    if (header.length < 2 || !cells(lines[i + 1]).every(v => /^:?-{2,}:?$/.test(v))) continue;
    const col = pattern => header.findIndex(v => pattern.test(v));
    const name = col(/^(?:(?:请求|响应|返回|输入|输出)?(?:参数|字段|属性)(?:名|名称)?|名称|入参|出参|入参名|出参名|参数名称|字段名|变量名|name|key|field|property|param(?:eter)?)(?:\s*name)?$/i);
    if (name < 0) continue;
    const type = col(/类型|type/i), desc = col(/描述|说明|含义|备注|注释|解释|description|comments?|meaning|notes?/i);
    const required = col(/必填|必需|必须|required|mandatory/i);
    const example = col(/示例|默认|example|default/i);
    const location = col(/位置|传参方式|^in$|location/i);
    const options = col(/^(?:枚举值?|候选值|可选值|预选值|取值范围|enum(?: values?)?|options?|allowed values?|choices?)$/i);
    const side = (/^(?:出参|返回|响应)/.test(header[name]) ? 'output' : /^(?:入参|请求)/.test(header[name]) ? 'input' : '') || section || (i < entry.start ? 'input' : 'output');
    i++;
    while (i < end && lines[i + 1].includes('|')) {
      const row = cells(lines[++i]);
      const key = row[name];
      if (!key || !/^[\p{L}\d_$.[\]-]+$/u.test(key) || result[side].some(f => f.key === key)) continue;
      const choices = (row[options] || '').split(/[,，、;；|]|<br\s*\/?>/i).map(s => s.trim()).filter(Boolean);
      result[side].push({key, type:row[type] || '', description:row[desc] || '', location:row[location] || '', choices,
        required:/^(?:是|必填|必需|yes|y|true|1|✓|✅)$/i.test(row[required]), example:row[example] || ''});
    }
  }
  return result;
}

const variablePattern = /\{\{\s*([\w.$-]+)\s*(?:\|(url|json))?\s*\}\}/g;
function encodeValue(input,mode) {
  const value = String(input);
  if (mode === 'url') return encodeURIComponent(value);
  if (mode === 'json') return JSON.stringify(value).slice(1,-1);
  return value;
}

// 只为查询值和 JSON 引号内的变量提供修复，不推断整个地址或 JSON 对象。
function placement(source,index) {
  const boundary = /\r?\n[ \t]*\r?\n/.exec(source);
  if (boundary && index >= boundary.index + boundary[0].length) {
    const before = source.slice(boundary.index + boundary[0].length,index);
    if (!/^\s*[{[]/.test(before)) return 'body';
    let quoted = false;
    for (let i=0;i<before.length;i++) {
      if (before[i] === '\\') i++;
      else if (before[i] === '"') quoted = !quoted;
    }
    return quoted ? 'json' : 'body';
  }
  const line = source.slice(source.lastIndexOf('\n',index-1)+1,index);
  if (/^\s*(?:[A-Z]+\s+|[?&])/i.test(line)) {
    if (/[?&][^&#=?\s]+=[^&#\s]*$/.test(line)) return 'url';
    return 'path';
  }
  return 'header';
}

function expandDraft(source, values, hide) {
  const slots = [];
  let offset = 0;
  const text = source.replace(variablePattern, (raw, name, mode, index) => {
    if (hide || !Object.hasOwn(values, name)) return raw;
    const value = encodeValue(values[name],mode);
    let fix;
    if (!mode && /[&+#%\s"\\\x00-\x1f]/.test(value)) {
      const location = placement(source,index);
      if ((location === 'url' && /[&+#\s]|%(?![\da-f]{2})/i.test(value)) ||
          (location === 'json' && /["\\\x00-\x1f]/.test(value))) {
        fix = {source:'{{' + name + '|' + location + '}}',text:encodeValue(value,location)};
      }
    }
    if (/[\r\n\0]/.test(value)) {
      if (!fix) return raw;
      const start = index + offset;
      slots.push({start,end:start+raw.length,source:raw,fix});
      return raw;
    }
    const start = index + offset;
    slots.push({ start, end: start + value.length, source: raw, fix });
    offset += value.length - raw.length;
    return value;
  });
  return { text, slots };
}

module.exports = { requestFields, expandDraft, variablePattern, encodeValue, placement };
