const {visit} = require('jsonc-parser');

function pathText(path) {
  return '$' + path.map(k => typeof k === 'number' ? '['+k+']' :
    /^[A-Za-z_$][\w$]*$/.test(k) ? '.'+k : '['+JSON.stringify(k)+']').join('');
}

// 只索引有界的 JSON。保留数字原文，避免将长整型 ID 转成浮点数再写回。
function indexJSON(text) {
  if (!text || text.length > 65536) return;
  const nodes = new Map(), offsets = new Map();
  let root, pathSize = 0;
  try {
    root = JSON.parse(text);
    function add(type,offset,length,getPath) {
      if (nodes.size >= 4096) throw Error();
      const path = getPath();
      if (path.length > 80) throw Error();
      const key = pathText(path);
      pathSize += key.length;
      if (pathSize > 524288 || nodes.has(key)) throw Error();
      const node = {type,path,raw:text.slice(offset,offset+length)};
      nodes.set(key,node);
      if (type !== 'object' && type !== 'array') offsets.set(offset,node);
    }
    visit(text,{
      onObjectBegin:(offset,len,line,col,path) => add('object',offset,len,path),
      onArrayBegin:(offset,len,line,col,path) => add('array',offset,len,path),
      onLiteralValue:(v,offset,len,line,col,path) => add(v === null ? 'null' : typeof v,offset,len,path),
      onError:() => { throw Error(); }
    });
  } catch { return; }
  return {root,nodes,offsets};
}

function differences(base,current) {
  const result = [];
  for (const path of new Set([...base.nodes.keys(),...current.nodes.keys()])) {
    const a = base.nodes.get(path), b = current.nodes.get(path);
    if (a?.type === b?.type && (a.raw === b.raw ||
        (a.type === 'string' && JSON.parse(a.raw) === JSON.parse(b.raw)))) continue;
    const display = node => !node ? '∅' : node.type === 'array' ? '[]' : node.type === 'object' ? '{}' : node.raw;
    result.push(path + '\n  − ' + display(a) + '\n  + ' + display(b));
  }
  return result;
}

function validate(root,fields) {
  const types = {string:'string',str:'string','字符串':'string',integer:'integer',int:'integer',long:'integer','整数':'integer','整型':'integer',
    number:'number',float:'number',decimal:'number',double:'number','数字':'number',boolean:'boolean',bool:'boolean','布尔':'boolean',
    object:'object','对象':'object',array:'array','数组':'array','列表':'array'};
  let checked = 0, skipped = 0, budget = 8192;
  const issues = [];
  for (const field of fields) {
    const key = field.key.replace(/^\$(?:\.|(?=\[))/,'');
    const type = (field.type || '').toLowerCase().trim();
    const expected = /\[\]$/.test(type) ? 'array' : Object.hasOwn(types,type) ? types[type] : undefined;
    const parts = key.replace(/\[(\d*)\]/g,(_,i)=>'.'+(i || '*')).replace(/^\.(?=\d|\*)/,'').split('.');
    if (key.length > 512 || parts.length > 80 || parts.includes('') || budget <= 0) {skipped++;continue;}
    function walk(value,path,index) {
      if (--budget < 0) return;
      if (index === parts.length) {
        const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
        if (!expected) { skipped++; return; }
        checked++;
        if (actual !== expected && !(expected === 'integer' && Number.isInteger(value))) {
          issues.push(pathText(path) + ' · ' + expected + ' ≠ ' + actual);
        }
        return;
      }
      const part = parts[index];
      if (part === '*') {
        if (Array.isArray(value) && value.length) {
          for (let i=0; i<value.length && budget>0; i++) walk(value[i],[...path,i],index+1);
        } else skipped++;
        return;
      }
      const k = Array.isArray(value) && /^\d+$/.test(part) ? Number(part) : part;
      if (value && typeof value === 'object' && Object.hasOwn(value,k)) walk(value[k],[...path,k],index+1);
      else if (field.required) {
        checked++;
        issues.push(pathText([...path,k]) + ' · ' + field.key + ' ∅');
      } else skipped++;
    }
    walk(root,[],0);
  }
  return {checked,skipped,issues,limited:budget<=0};
}

module.exports = {indexJSON,differences,validate,pathText};
