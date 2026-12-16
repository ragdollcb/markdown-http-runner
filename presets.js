// 只记录标量在原文中的区间，替换一个参数不重新序列化整份 JSON。
function requestParameters({text, slots = []}) {
  const result = [];
  const counts = new Map();
  function add(kind, key, value, start, end, type = 'string') {
    const name = kind + '.' + key;
    const index = (counts.get(name) || 0) + 1;
    counts.set(name,index);
    result.push({id:name + '#' + index, kind, key, value:String(value), start, end, type});
  }
  const boundary = /\n[ \t]*\n/.exec(text);
  const head = text.slice(0, boundary?.index ?? text.length);
  const request = /^[ \t]*(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)[ \t]+(\S+)/im.exec(head);
  if (!request) return result;
  function decode(s) {
    try { return decodeURIComponent(s.replace(/\+/g,' ')); } catch { return s; }
  }
  const lines = head.slice(request.index).split('\n');
  let offset = request.index;
  for (const [i,line] of lines.entries()) {
    if (!i || /^\s*[?&]/.test(line)) {
      for (const pair of line.split('#')[0].matchAll(/[?&]([^=&\s]+)=([^&\s]*)/g)) {
        const end = offset + pair.index + pair[0].length;
        add('query',decode(pair[1]),decode(pair[2]),end - pair[2].length,end);
      }
    } else {
      const m = /^([^:\s]+):[ \t]*(.*)$/.exec(line);
      if (m) add('header',m[1],m[2],offset + line.length - m[2].length,offset + line.length);
    }
    offset += line.length + 1;
  }
  if (boundary) {
    const base = boundary.index + boundary[0].length;
    const body = text.slice(base);
    if (/^\s*[{[]/.test(body)) {
      // 手动输入时 JSON 可能暂时不完整，跳过正文直到结构恢复。
      try {
        JSON.parse(body);
        const stack = [];
        let key = '';
        for (const token of body.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]]|[^\s,:{}[\]"]+/g)) {
          const raw = token[0];
          if (raw === '}' || raw === ']') { stack.pop(); continue; }
          const end = token.index + raw.length;
          if (raw.startsWith('"') && /^\s*:/.test(body.slice(end))) {
            key = JSON.parse(raw);
            continue;
          }
          const parent = stack.at(-1);
          const path = !parent ? '' : parent.array ? parent.path + '[' + parent.index++ + ']' :
            (parent.path ? parent.path + '.' : '') + key;
          if (raw === '{' || raw === '[') {
            stack.push({path,array:raw === '[',index:0});
          } else if (raw !== 'null') {
            const string = raw.startsWith('"');
            add('body',path,string ? JSON.parse(raw) : raw,base + token.index,base + end,
              string ? 'string' : /^(true|false)$/.test(raw) ? 'boolean' : 'number');
          }
        }
      } catch { /* URL 和请求头仍然可以编辑。 */ }
    }
  }
  const references = [...slots];
  for (const match of text.matchAll(/\{\{\s*[\w.$-]+\s*(?:\|(?:url|json))?\s*\}\}/g)) {
    if (match.index < request.index || slots.some(s => s.start <= match.index && match.index < s.end)) continue;
    references.push({source:match[0],start:match.index,end:match.index + match[0].length});
  }
  for (const {source,start,end} of references) {
    const key = source.slice(2,-2).split('|')[0].trim();
    const exact = result.find(p => p.start === start && p.end === end ||
      p.kind === 'body' && p.type === 'string' && p.start + 1 === start && p.end - 1 === end);
    if (exact) exact.variable = key;
    else add('variable',key,text.slice(start,end),start,end);
  }
  return result;
}

function presetLiteral(param, value) {
  const raw = String(value);
  if (param.kind === 'query') return encodeURIComponent(raw);
  if (param.kind !== 'body') return /[\r\n\0]/.test(raw) ? undefined : raw;
  if (param.type === 'boolean') return /^(true|false)$/.test(raw) ? raw : undefined;
  if (param.type === 'number') return /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw) ? raw : undefined;
  return JSON.stringify(raw);
}

// 精确路径优先。允许同名字段通过 query.id、body.id 等限定位置。
function presetKeys(param) {
  const keys = [param.kind + '.' + param.key, param.key];
  if (param.variable) keys.push(param.variable);
  if (param.kind === 'body') keys.push(param.key.split('.').at(-1));
  return keys;
}

function relevantPresets(config, snapshots, fields) {
  const selected = Object.create(null);
  if (!Object.keys(config).length) return selected;
  const headers = new Map(Object.keys(config).map(k => [k.toLowerCase(),k]));
  for (const param of [...snapshots.flatMap(requestParameters), ...fields.map(f => ({key:f.key,kind:'body'}))]) {
    for (const key of presetKeys(param)) {
      const name = param.kind === 'header' ? headers.get(key.toLowerCase()) : key;
      if (name && Object.hasOwn(config,name)) selected[key] = config[name];
    }
  }
  return selected;
}

function parameterInfo(param, fields, presets, alias) {
  const keys = presetKeys(param);
  if (alias || param.variable) keys.unshift(alias || param.variable);
  const name = keys.find(k => Object.hasOwn(presets,k));
  const doc = fields.find(f => keys.includes(f.key));
  const builtIn = param.kind === 'header' ? {
    'content-type':['application/json','application/json; charset=utf-8','application/x-www-form-urlencoded','multipart/form-data','text/plain','application/xml','application/octet-stream'],
    accept:['application/json','text/event-stream','text/plain','text/html','application/xml','*/*'],
    'cache-control':['no-cache','no-store','max-age=0']
  }[param.key.toLowerCase()] : null;
  const values = [...(name ? presets[name] : []), ...(doc?.choices || []), ...(Array.isArray(builtIn) ? builtIn : [])];
  const choices = [...new Set(values.map(String))].filter(v => presetLiteral(param,v) !== undefined);
  return {doc,choices};
}

if (typeof module !== 'undefined') module.exports = { requestParameters, presetLiteral, presetKeys, relevantPresets, parameterInfo };

// 两种编辑器共用同一个选择器。候选内容始终作为文本渲染。
function attachPresets(field, hints, data, snapshot, change) {
  const labels = data.presetLabels;
  const make = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  function button(text, title, action) {
    const node = make('button',text);
    node.type = 'button';
    node.title = title;
    node.setAttribute('aria-label',title);
    node.onclick = action;
    return node;
  }
  const menu = make('div',null,'mhr-presets');
  menu.setAttribute('popover','auto');
  menu.setAttribute('role','dialog');
  menu.setAttribute('aria-label',labels.presets);
  const heading = make('strong');
  const input = make('input');
  input.type = 'search';
  input.placeholder = labels.search;
  input.setAttribute('aria-label',labels.search);
  const list = make('div',null,'mhr-options');
  const footer = make('div',null,'mhr-footer');
  const status = make('span');
  status.setAttribute('role','status');
  const apply = button(labels.apply,labels.apply,() => choose(input.value));
  footer.append(status,apply);
  menu.append(heading,input,list,footer);
  hints.after(menu);
  let target, timer;
  const aliases = new Map();
  const defaults = new Map();
  for (const param of requestParameters(data.initial)) {
    if (param.variable) aliases.set(param.id,param.variable);
    if ((param.variable || param.kind === 'variable') && !param.value.includes('{{')) defaults.set(param.id,param.value);
  }
  const cached = new Map();
  function options(p) {
    const saved = cached.get(p.id);
    if (saved && saved.type === p.type && (!p.variable || p.variable === aliases.get(p.id))) return saved.choices;
    if (p.variable) aliases.set(p.id,p.variable);
    const {choices} = parameterInfo(p,data.fields,data.presets,aliases.get(p.id));
    // 旧配置只有单值时，表格或内置选项也应从变量原值开始编号。
    const original = defaults.get(p.id);
    if (choices.length && original !== undefined && !Object.hasOwn(data.presets,aliases.get(p.id) ?? p.key)) {
      const i = choices.indexOf(original);
      if (i >= 0) choices.splice(i,1);
      choices.unshift(original);
    }
    cached.set(p.id,{type:p.type,choices});
    return choices;
  }
  function refresh() {
    clearTimeout(timer);
    for (const old of hints.querySelectorAll('.mhr-choice')) old.remove();
    const buttons = [...hints.querySelectorAll('button[data-key]')];
    for (const b of buttons) b.hidden = false;
    const params = requestParameters(snapshot());
    for (const p of params) {
      if (!options(p).length) continue;
      const doc = data.fields.find(f => f.key === p.key);
      const hint = buttons.find(b => b.dataset.key === p.key);
      if (hint) hint.hidden = true;
      const label = (doc?.required ? '* ' : '') + p.key + '  ·  ' + (p.value || '""') + '  ▾';
      const title = [p.kind + '.' + p.key,p.value,doc?.type,doc?.description].filter(Boolean).join(' · ');
      const chip = button(label,title,() => open(chip,p));
      chip.className = 'mhr-choice';
      chip.dataset.param = p.id;
      if (doc?.description) chip.append(make('span',doc.description,'mhr-note'));
      hints.append(chip);
    }
    hints.hidden = !hints.childElementCount;
  }
  function valid(value) {
    const ok = presetLiteral(target,value) !== undefined;
    status.textContent = ok ? '' : labels.invalid + ' ' + target.type;
    return ok;
  }
  function choose(value) {
    if (!valid(value)) return;
    const literal = presetLiteral(target,value);
    menu.hidePopover();
    field.setRangeText(literal,target.start,target.end,'select');
    change(target,literal);
    refresh();
    field.focus({preventScroll:true});
  }
  function draw() {
    const filter = input.value.toLowerCase();
    list.replaceChildren();
    const values = options(target);
    let i = 0;
    function more() {
      let added = 0;
      while (i < values.length && added < 40) {
        const position = i++;
        const value = values[position];
        if (filter && !value.toLowerCase().startsWith(filter)) continue;
        const label = (value === target.value ? '✓ ' : '') + (value || '""');
        const item = button(label,value,() => choose(value));
        item.prepend(make('small',String(position)));
        item.dataset.index = String(position);
        list.append(item);
        added++;
      }
    }
    more();
    list.onscroll = () => {
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 60) more();
    };
  }
  function open(anchor,param) {
    const rect = anchor.getBoundingClientRect();
    target = requestParameters(snapshot()).find(p => p.id === param.id);
    if (!target) return;
    input.value = status.textContent = '';
    input.placeholder = target.value || labels.search;
    const {doc} = parameterInfo(target,data.fields,data.presets);
    heading.textContent = [target.kind + '.' + target.key,doc?.type || target.type,doc?.description].filter(Boolean).join(' · ');
    draw();
    menu.showPopover();
    if (!list.childElementCount) input.value = target.value;
    input.focus();
    input.select();
    menu.style.left = Math.max(4,Math.min(rect.left,innerWidth - menu.offsetWidth - 4)) + 'px';
    const height = menu.offsetHeight;
    const above = rect.top - height - 5;
    menu.style.top = Math.max(4,above >= 4 ? above : Math.min(rect.bottom + 5,innerHeight - height - 4)) + 'px';
  }
  input.oninput = () => { status.textContent = ''; draw(); };
  menu.onkeydown = event => {
    if (event.isComposing) return;
    if (event.altKey && /^[0-9]$/.test(event.key)) {
      event.preventDefault();
      list.querySelector('[data-index="' + event.key + '"]')?.click();
    } else if (event.key === 'Enter' && event.target === input) {
      event.preventDefault();
      choose(input.value);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const entries = [input,...list.children];
      const next = entries.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1);
      entries[(next + entries.length) % entries.length].focus();
    }
  };
  function pick(id) {
    const p = requestParameters(snapshot()).find(item => item.id === id);
    if (!p) return;
    const chip = [...hints.querySelectorAll('.mhr-choice')].find(el => el.dataset.param === id);
    field.setSelectionRange(p.start,p.end);
    open(chip || field,p);
  }
  refresh();
  return {
    pick, options,
    update() {
      if (menu.matches(':popover-open')) menu.hidePopover();
      clearTimeout(timer);
      timer = setTimeout(refresh,120);
    },
    dispose() { cached.clear(); clearTimeout(timer); menu.remove(); }
  };
}
