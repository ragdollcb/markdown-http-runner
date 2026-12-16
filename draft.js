// 记录展开后的区间。只有改动过的变量才变成字面量，其余变量在切换环境时仍可替换。
function bindDraft(field, hints, onChange) {
  let previous = '', slots = [], initial, presets, assist;
  let notice, labels, delay;
  function diagnose() {
    if (!notice) return;
    clearTimeout(delay);
    notice.replaceChildren();
    const fixes = slots.filter(s => s.fix);
    if (fixes.length) {
      const button = document.createElement('button');
      button.textContent = '⚠ ' + labels.encode + ' · ' + fixes.map(s=>s.source).join(', ');
      button.title = fixes.map(s=>s.fix.source).join('\n');
      button.onclick = () => {
        let text = '', pos = 0;
        for (const slot of slots) {
          text += field.value.slice(pos,slot.start);
          const original = field.value.slice(slot.start,slot.end);
          pos = slot.end;
          slot.start = text.length;
          text += slot.fix?.text ?? original;
          if (slot.fix) {
            slot.source = slot.fix.source;
            delete slot.fix;
          }
          slot.end = text.length;
        }
        previous = field.value = text + field.value.slice(pos);
        presets?.update();
        assist?.update();
        diagnose();
        onChange(template());
      };
      notice.append(button);
    }
    const text = field.value;
    const split = /\n[ \t]*\n/.exec(text);
    if (split && text.length <= 262144 && /^content-type:\s*[^;\n]*\bjson\b/im.test(text.slice(0,split.index))) {
      const body = text.slice(split.index).trim();
      if (body && !body.includes('{{')) {
        try { JSON.parse(body); } catch { notice.append(' ⚠ ' + labels.invalidJSON); }
      }
    }
    notice.hidden = !notice.childNodes.length;
  }
  function template() {
    let text = '', pos = 0;
    for (const {start, end, source, literal} of slots) {
      if (literal) continue;
      text += field.value.slice(pos, start) + source;
      pos = end;
    }
    return text + field.value.slice(pos);
  }
  function change(target, replacement) {
    const next = field.value;
    let left = 0, right = 0;
    while (left < previous.length && previous[left] === next[left]) left++;
    while (right < Math.min(previous.length, next.length) - left &&
        previous.at(-1 - right) === next.at(-1 - right)) right++;
    const delta = next.length - previous.length;
    slots = slots.filter(slot => {
      // 显式选值时，即使新值仅多一个后缀，也要完整替换原占位符。
      if (target?.kind && slot.start >= target.start && slot.end <= target.end) return false;
      if (slot.end <= left) return true;
      if (slot.start < previous.length - right) return false;
      slot.start += delta;
      slot.end += delta;
      return true;
    });
    if (target?.kind === 'variable') {
      slots.push({start:target.start, end:target.start + replacement.length,
        source:'{{' + target.key + '}}', literal:true});
      slots.sort((a,b) => a.start - b.start);
    }
    previous = next;
    presets?.update();
    assist?.update(target);
    if (notice) {
      clearTimeout(delay);
      delay = setTimeout(diagnose,150);
    }
    onChange(template());
  }
  field.oninput = change;
  function load(data) {
    previous = field.value = data.text;
    slots = data.slots.map(s => ({...s}));
  }
  function insert({key, type, example, location}) {
    const text = field.value;
    const separator = /\n[ \t]*\n/.exec(text);
    const start = separator ? separator.index + separator[0].length : text.length;
    const line = /^[ \t]*(GET|HEAD|DELETE|OPTIONS|POST|PUT|PATCH)\s+(\S+)/im.exec(text);
    if (!line) return;
    const select = (a,b) => { field.focus(); field.setSelectionRange(a,b); };
    if (/header|请求头/i.test(location)) {
      const existing = text.slice(0, start).split('\n').find(s => s.toLowerCase().startsWith(key.toLowerCase() + ':'));
      if (existing) {
        const pos = text.indexOf(existing);
        return select(pos + key.length + 1, pos + existing.length);
      }
      const pos = separator?.index ?? text.length;
      field.setRangeText('\n' + key + ': ' + example,pos,pos,'end');
      select(field.selectionEnd - example.length,field.selectionEnd);
    } else if (/query|查询/i.test(location) || (/^(GET|HEAD|OPTIONS|DELETE)$/i.test(line[1]) && !text.slice(start).trim())) {
      const url = line[2].split('#')[0], pos = line.index + line[0].indexOf(line[2]) + url.length;
      const match = [...url.matchAll(/[?&]([^=&]+)=([^&#]*)/g)].find(m => m[1] === key);
      if (match) {
        const end = pos - url.length + match.index + match[0].length;
        return select(end - match[2].length,end);
      }
      const value = encodeURIComponent(example);
      field.setRangeText((url.includes('?') ? '&' : '?') + encodeURIComponent(key) + '=' + value, pos,pos,'end');
      select(field.selectionEnd - value.length,field.selectionEnd);
    } else {
      const body = text.slice(start);
      const index = body.indexOf(JSON.stringify(key));
      if (index >= 0) return select(start + index + 1,start + index + key.length + 1);
      const empty = !body.trim();
      if (!empty && (!body.trim().startsWith('{') || !body.trim().endsWith('}'))) return select(start,text.length);
      const pos = empty ? text.length : text.lastIndexOf('}');
      let value = JSON.stringify(example);
      if (/array|列表|数组|\[\]/i.test(type)) value = '[]';
      else if (/int|number|float|double|long|decimal/i.test(type)) value = /^-?(?:0|[1-9]\d*)(\.\d+)?$/.test(example) ? example : '0';
      else if (/bool/i.test(type)) value = example === 'true' ? 'true' : 'false';
      else if (/object|对象/i.test(type)) value = '{}';
      const prefix = empty ? (separator ? '{' : '\n\n{') : body.slice(0,body.lastIndexOf('}')).trim() === '{' ? '' : ', ';
      const item = prefix + JSON.stringify(key) + ': ' + value;
      field.setRangeText(item + (empty ? '}' : ''),pos,pos,'end');
      const pad = value.startsWith('"') ? 1 : 0;
      select(pos + item.length - value.length + pad, pos + item.length - pad);
    }
    change();
  }
  const snapshot = () => ({text:field.value, slots});
  return {
    template,
    snapshot,
    pick(id) { presets?.pick(id); },
    dispose() { clearTimeout(delay); notice?.remove(); assist?.dispose(); presets?.dispose(); },
    reset() { load(initial); diagnose(); assist?.update(); presets?.update(); onChange(template()); field.focus(); },
    show(data) {
      assist?.dispose();
      presets?.dispose();
      presets = undefined;
      initial = data.initial;
      load(data.draft);
      labels = data.presetLabels;
      notice?.remove();
      if (labels) {
        notice = document.createElement('div');
        notice.className = 'mhr-warning';
        hints.after(notice);
        diagnose();
      } else notice = undefined;
      hints.replaceChildren();
      for (const param of data.fields) {
        const button = document.createElement('button');
        button.dataset.key = param.key;
        button.textContent = (param.required ? '* ' : '') + param.key + (param.type ? ' · ' + param.type : '');
        if (param.description) {
          const note = document.createElement('span');
          note.className = 'mhr-note';
          note.textContent = param.description;
          button.append(note);
        }
        button.title = [param.description,param.example].filter(Boolean).join('\n');
        button.onclick = () => insert(param);
        hints.append(button);
      }
      hints.hidden = !data.fields.length;
      if (data.presets) presets = attachPresets(field, hints, data, snapshot, change);
      if (typeof draftAssist === 'function') assist = draftAssist(field,data,snapshot,change,presets);
    }
  };
}
