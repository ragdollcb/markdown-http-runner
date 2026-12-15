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
  for (const match of text.matchAll(/\{\{\s*[\w.$-]+\s*\}\}/g)) {
    if (match.index < request.index || slots.some(s => s.start <= match.index && match.index < s.end)) continue;
    references.push({source:match[0],start:match.index,end:match.index + match[0].length});
  }
  for (const {source,start,end} of references) {
    const key = source.slice(2,-2).trim();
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

if (typeof module !== 'undefined') module.exports = { requestParameters, presetLiteral, relevantPresets };

// 两种编辑器共用同一个选择器。候选内容始终作为文本渲染。
function attachPresets(field, hints, data, snapshot, change, notify) {
  const labels = data.presetLabels;
  const temporary = data.temporary ??= Object.create(null);
  const toolbar = hints.previousElementSibling;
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
  const launcher = button('＋',labels.presets,() => open(launcher));
  launcher.className = 'mhr-preset-add';
  toolbar.append(launcher);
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
  const add = button(labels.add,labels.add,store);
  const apply = button(labels.apply,labels.apply,() => choose(input.value));
  footer.append(status,add,apply);
  menu.append(heading,input,list,footer);
  hints.after(menu);
  let target, editing, params, timer;
  const aliases = new Map();
  const hasChoices = Object.keys(data.presets).length > 0 || data.fields.some(f => f.choices?.length);
  if (hasChoices) {
    for (const param of requestParameters(data.initial)) {
      if (param.variable) aliases.set(param.id,param.variable);
    }
  }
  function options(p) {
    const keys = presetKeys(p);
    if (p.variable) aliases.set(p.id,p.variable);
    if (aliases.has(p.id)) keys.push(aliases.get(p.id));
    const config = keys.find(k => Object.hasOwn(data.presets,k));
    const doc = data.fields.find(f => keys.includes(f.key));
    const values = [...(config ? data.presets[config] : []), ...(doc?.choices || [])];
    return [...new Set(values.map(String))].filter(v => presetLiteral(p,v) !== undefined);
  }
  function refresh() {
    clearTimeout(timer);
    for (const old of hints.querySelectorAll('.mhr-choice')) old.remove();
    const buttons = [...hints.querySelectorAll('button[data-key]')];
    for (const b of buttons) b.hidden = false;
    if (!hasChoices && !Object.keys(temporary).length) {
      hints.hidden = !buttons.length;
      return;
    }
    params = requestParameters(snapshot());
    for (const p of params) {
      if (!temporary[p.id]?.length && !options(p).length) continue;
      const doc = data.fields.find(f => f.key === p.key);
      const hint = buttons.find(b => b.dataset.key === p.key);
      if (hint) hint.hidden = true;
      const label = (doc?.required ? '* ' : '') + p.key + '  ·  ' + (p.value || '""') + '  ▾';
      const title = [p.kind + '.' + p.key,p.value,doc?.type,doc?.description].filter(Boolean).join(' · ');
      const chip = button(label,title,() => open(chip,p));
      chip.className = 'mhr-choice';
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
  function store() {
    if (!valid(input.value)) return;
    const values = temporary[target.id] || [];
    if (editing != null) values.splice(editing,1);
    if (!options(target).includes(input.value) && !values.includes(input.value)) values.push(input.value);
    temporary[target.id] = values;
    notify();
    refresh();
    show(target);
  }
  function draw() {
    const filter = input.value.toLowerCase();
    const matches = text => !filter || text.toLowerCase().includes(filter);
    list.replaceChildren();
    if (!target) {
      for (const p of params) {
        const name = p.kind + '.' + p.key;
        if (matches(name)) list.append(button(name,name,() => show(p)));
      }
      if (!params.length) list.append(make('span',labels.empty));
      return;
    }
    function row(value,index) {
      if (!matches(value)) return;
      const line = make('div');
      const pick = button((value === target.value ? '✓ ' : '') + (value || '""'),value,() => choose(value));
      line.append(pick);
      if (index != null) {
        line.append(make('small',labels.temporary), button('✎',labels.edit,() => {
          editing = index;
          input.value = value;
          add.textContent = add.title = labels.save;
          add.setAttribute('aria-label',labels.save);
          input.select();
        }), button('×',labels.remove,() => {
          temporary[target.id].splice(index,1);
          if (!temporary[target.id].length) delete temporary[target.id];
          notify();
          refresh();
          show(target);
        }));
      }
      list.append(line);
    }
    for (const value of options(target)) row(value);
    (temporary[target.id] || []).forEach(row);
  }
  function show(param) {
    target = param;
    editing = undefined;
    input.value = '';
    heading.textContent = param ? param.key + ' · ' + param.type : labels.presets;
    status.textContent = '';
    add.textContent = add.title = labels.add;
    add.setAttribute('aria-label',labels.add);
    footer.hidden = !param;
    draw();
    input.focus();
  }
  function open(anchor,param) {
    const rect = anchor.getBoundingClientRect();
    params = requestParameters(snapshot());
    if (param) param = params.find(p => p.id === param.id);
    menu.showPopover();
    show(param);
    menu.style.left = Math.max(4,Math.min(rect.left,innerWidth - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(rect.bottom + 4,innerHeight - Math.min(innerHeight-8,310))) + 'px';
  }
  input.oninput = () => { status.textContent = ''; draw(); };
  input.onkeydown = event => {
    if (event.isComposing || event.key !== 'Enter') return;
    event.preventDefault();
    if (!target) list.querySelector('button')?.click();
    else if (editing != null) store();
    else choose(input.value);
  };
  refresh();
  return {
    update() {
      if (menu.matches(':popover-open')) menu.hidePopover();
      clearTimeout(timer);
      timer = setTimeout(refresh,120);
    },
    dispose() { clearTimeout(timer); launcher.remove(); menu.remove(); }
  };
}
