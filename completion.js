// 预览和两种草稿编辑器使用同一套 HTTP 分词规则。
function httpTokens(text, token) {
  function parts(text,kind) {
    for (const part of text.split(/(\{\{\s*[\w.$-]+\s*(?:\|(?:url|json))?\s*\}\})/g)) {
      if (part) token(part,part.startsWith('{{') ? 'var' : kind);
    }
  }
  let started = false, body = false;
  for (const [i,line] of text.split('\n').entries()) {
    if (i) token('\n');
    const request = !started && /^(\s*)(GET|POST|HEAD|PATCH|DELETE|PUT|OPTIONS)(\s+)(.*)$/i.exec(line);
    if (request) {
      started = true;
      token(request[1]);
      token(request[2],'verb mhr-' + request[2].toLowerCase());
      token(request[3]);
      const [path,...query] = request[4].split(/([?&])/);
      parts(path,'path');
      for (const item of query) {
        if (item === '?' || item === '&') token(item,'punct');
        else {
          const eq = item.indexOf('=');
          if (eq === -1) parts(item,'name');
          else {
            parts(item.slice(0,eq),'name');
            token('=','punct');
            parts(item.slice(eq+1),'value');
          }
        }
      }
    } else if (started && !body && /^[^\s:]+:/.test(line)) {
      const colon = line.indexOf(':');
      token(line.slice(0,colon),'name');
      token(':','punct');
      parts(line.slice(colon+1),'value');
    } else {
      if (started && !line.trim()) body = true;
      if (!body) parts(line);
      else {
        let pos = 0;
        for (const m of line.matchAll(/"(?:\\.|[^"\\])*"|\{\{[^{}]+\}\}|\b(?:true|false|null|\d+(?:\.\d+)?)\b/g)) {
          token(line.slice(pos,m.index));
          pos = m.index + m[0].length;
          parts(m[0],/^\s*:/.test(line.slice(pos)) ? 'name' : 'value');
        }
        token(line.slice(pos));
      }
    }
  }
}

// 按实际查询展开前缀树。小分支直接扫描，避免为每个字符和叶节点分配 Map。
function prefixIndex(values) {
  // 常见前缀命中前几个分块即可返回，避免首次按键同步索引整个大型列表。
  const blockSize = 1024;
  if (values.length > blockSize) {
    const blocks = [];
    return (prefix, callback, cancelled) => {
      const hits = [];
      let offset = 0;
      function scan() {
        if (cancelled?.()) return;
        const start = performance.now();
        while (offset < values.length && hits.length < 8) {
          const index = offset / blockSize;
          blocks[index] ??= prefixIndex(values.slice(offset,offset+blockSize));
          hits.push(...blocks[index](prefix));
          offset += blockSize;
          if (callback && offset < values.length && hits.length < 8 && performance.now()-start >= 3) {
            // 罕见前缀需要检查很多分块时优先让出主线程。
            return setTimeout(scan,0);
          }
        }
        if (callback) callback(hits.slice(0,8));
        else return hits.slice(0,8);
      }
      return scan();
    };
  }
  const keys = values.map(value => value.toLowerCase());
  // 一批 ID 常常共用很长的开头，压缩这段路径，避免逐字符重复分组。
  let common = keys[0]?.slice(0,32) ?? '';
  for (const key of keys) {
    while (common && !key.startsWith(common)) common = common.slice(0,-1);
    if (!common) break;
  }
  const root = {items:values, hits:values.slice(0,8)};
  function split(node,offset) {
    const children = new Map();
    for (let i=0;i<node.items.length;i++) {
      const id = node === root ? i : node.items[i];
      const char = keys[id][offset];
      if (char === undefined) continue;
      let child = children.get(char);
      if (!child) {
        child = {items:[],hits:[]};
        children.set(char,child);
      }
      child.items.push(id);
      if (child.hits.length < 8) child.hits.push(values[id]);
    }
    node.children = children;
    node.items = undefined;
  }
  function lookup(prefix) {
    const key = prefix.toLowerCase();
    if (key.length <= common.length) return common.startsWith(key) ? root.hits : [];
    if (!key.startsWith(common)) return [];
    let node = root;
    for (let i=common.length;i<key.length;i++) {
      if (!node.children) {
        if (node.items.length <= 64 || i >= 32) {
          const matches = [];
          for (let j=0;j<node.items.length && matches.length<8;j++) {
            const id = node === root ? j : node.items[j];
            if (keys[id].startsWith(key)) matches.push(values[id]);
          }
          return matches;
        }
        split(node,i);
      }
      node = node.children.get(key[i]);
      if (!node) return [];
    }
    return node.hits;
  }
  return (prefix,callback) => callback ? callback(lookup(prefix)) : lookup(prefix);
}

if (typeof module !== 'undefined') module.exports = {httpTokens,prefixIndex};

function draftAssist(field,data,snapshot,change,presets) {
  const box = document.createElement('div');
  box.className = 'mhr-codebox';
  const paint = document.createElement('div');
  paint.className = 'mhr-paint';
  paint.setAttribute('aria-hidden','true');
  const menu = document.createElement('div');
  menu.className = 'mhr-suggest';
  menu.setAttribute('popover','manual');
  menu.setAttribute('role','listbox');
  field.before(box);
  box.append(paint,field,menu);
  const indexes = new WeakMap();
  const events = new AbortController();
  const listen = (name,fn) => field.addEventListener(name,fn,{signal:events.signal});
  let frame, searchId = 0, composing = false, active, index = 0, context, before, parsed, parsedText;
  const maxLength = 32768;
  function close() {
    searchId++;
    active = undefined;
    if (menu.matches(':popover-open')) menu.hidePopover();
    menu.replaceChildren();
  }
  function sync() {
    paint.scrollTop = field.scrollTop;
    paint.scrollLeft = field.scrollLeft;
  }
  // 保留原生输入、选择和撤销，只在下层绘制着色文本。
  function render() {
    const {text,slots} = snapshot();
    if (text.length > maxLength || composing) {
      box.classList.remove('mhr-colored');
      paint.replaceChildren();
      return;
    }
    const fragment = document.createDocumentFragment();
    let pos = 0, slot = 0;
    function append(value,kind) {
      if (!kind) fragment.append(value);
      else {
        const span = document.createElement('span');
        span.className = 'mhr-' + kind;
        span.textContent = value;
        fragment.append(span);
      }
    }
    httpTokens(text,(part,kind) => {
      const end = pos + part.length;
      while (pos < end) {
        while (slots[slot]?.end <= pos) slot++;
        const ref = slots[slot];
        const inside = ref && ref.start <= pos;
        const until = !ref ? end : Math.min(end,inside ? ref.end : ref.start);
        append(text.slice(pos,until),inside && !ref.literal ? 'var' : kind);
        pos = until;
      }
    });
    if (text.endsWith('\n')) fragment.append('\u200b');
    paint.replaceChildren(fragment);
    box.classList.add('mhr-colored');
    sync();
  }
  function current() {
    const pos = field.selectionStart;
    if (context && pos >= context.start && field.selectionEnd <= context.end) return context;
    if (parsedText !== field.value) {
      parsedText = field.value;
      parsed = requestParameters(snapshot());
    }
    const p = parsed.find(p => pos >= p.start && field.selectionEnd <= p.end);
    return p && {...p};
  }
  function candidates(manual) {
    const text = field.value, pos = field.selectionStart;
    if (!presets || text.length > maxLength || (!manual && field.selectionEnd !== pos)) return;
    const lead = text.slice(Math.max(0,pos-256),pos);
    const match = /\{\{\s*([\w.$-]*)$/.exec(lead);
    if (match) {
      const tail = /^[\w.$-]*(?:[ \t]*\}\}?)?/.exec(text.slice(pos))[0];
      return {start:pos-match[0].length,end:pos+tail.length,prefix:match[1],items:data.variableNames,variable:true};
    }
    const p = context;
    if (!p || pos < p.start || pos > p.end) return;
    let prefix = manual ? '' : text.slice(p.start,pos);
    if (p.kind === 'body' && p.type === 'string') prefix = prefix.replace(/^"/,'');
    if (p.kind === 'query') {
      try { prefix = decodeURIComponent(prefix.replace(/\+/g,' ')); } catch { return; }
    }
    if (!manual && !prefix) return;
    const items = presets.options(p);
    return {start:p.start,end:p.end,prefix,items,param:p};
  }
  function select(next) {
    index = (next + active.hits.length) % active.hits.length;
    for (const [i,button] of [...menu.children].entries()) button.setAttribute('aria-selected',String(i===index));
    menu.children[index].scrollIntoView({block:'nearest'});
  }
  function apply(i) {
    const {hits,start,end,variable,param} = active;
    const literal = variable ? '{{' + hits[i] + '}}' : presetLiteral(param,hits[i]);
    if (literal === undefined) return;
    close();
    field.setRangeText(literal,start,end,'end');
    change(param,literal);
    field.focus({preventScroll:true});
  }
  function suggest(manual) {
    close();
    if (composing || !field.matches(':focus') || !box.classList.contains('mhr-colored')) return;
    const c = candidates(manual);
    if (!c?.items?.length) return;
    if (!indexes.has(c.items)) indexes.set(c.items,prefixIndex(c.items));
    const id = searchId;
    const found = hits => {
      if (id === searchId) show(c,hits,manual);
    };
    indexes.get(c.items)(c.prefix,found,() => id !== searchId);
  }
  function show(c,hits,manual) {
    if (!hits.length || (!manual && !c.variable && hits.length === 1 && hits[0] === c.prefix)) return;
    active = {...c,hits};
    for (const [i,item] of hits.entries()) {
      const option = document.createElement('button');
      option.type = 'button';
      option.setAttribute('role','option');
      option.textContent = c.variable ? '{{' + item + '}}' : item || '""';
      option.onmousedown = e => e.preventDefault();
      option.onclick = () => apply(i);
      menu.append(option);
    }
    // 用着色层中的文本位置定位，避免复制整段文本到额外的测量节点。
    const walker = document.createTreeWalker(paint,NodeFilter.SHOW_TEXT);
    let offset = field.selectionStart, node, rect;
    while ((node = walker.nextNode())) {
      if (offset <= node.length) {
        const range = document.createRange();
        range.setStart(node,offset);
        range.collapse(true);
        rect = range.getBoundingClientRect();
        break;
      }
      offset -= node.length;
    }
    if (!rect?.height) rect = field.getBoundingClientRect();
    menu.showPopover();
    const width = menu.offsetWidth, height = menu.offsetHeight;
    menu.style.left = Math.max(4,Math.min(rect.left,innerWidth-width-4)) + 'px';
    menu.style.top = Math.max(4,rect.bottom+height+6 > innerHeight ? rect.top-height-4 : rect.bottom+4) + 'px';
    select(0);
  }
  function schedule(show) {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      render();
      if (show) suggest(false);
    });
  }
  listen('beforeinput',() => {
    if (!presets || field.value.length > maxLength) return;
    context = current();
    before = field.value.length;
  });
  listen('compositionstart',() => {composing = true; close(); box.classList.remove('mhr-colored');});
  listen('compositionend',() => {composing = false; schedule(true);});
  listen('scroll',() => {sync(); close();});
  listen('blur',close);
  listen('pointerdown',() => {context = undefined; close();});
  listen('keydown',event => {
    if (event.isComposing || composing) return;
    if (event.ctrlKey && event.code === 'Space' && presets && field.value.length <= maxLength) {
      event.preventDefault();
      context = current();
      suggest(true);
      return;
    }
    if (!active) return;
    if (event.ctrlKey || event.metaKey || event.altKey) {close(); return;}
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      select(index + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      apply(index);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) close();
  });
  render();
  return {
    update(event) {
      close();
      const typing = event?.type === 'input' && before !== undefined;
      if (typing && context) context.end += field.value.length - before;
      else context = undefined;
      before = undefined;
      schedule(typing && !composing);
    },
    dispose() {
      events.abort();
      cancelAnimationFrame(frame);
      close();
      box.replaceWith(field);
    }
  };
}
