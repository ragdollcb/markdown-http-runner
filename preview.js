(() => {
  // 只在首次打开该请求时解码，退出后随对应的工具栏节点一起回收。
  const drafts = new WeakMap();
  function mount(toolbar, paramId) {
    if (toolbar.hidden) return;
    const href = toolbar.querySelector('a.mhr-edit')?.getAttribute('href');
    if (!href || !/^[\w-]+:\/\/monstercat\.markdown-http-runner\/[\da-f-]+\/edit$/i.test(href)) return;
    const root = document.createElement('div');
    root.className = 'mhr-inline';
    const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
    let data = drafts.get(toolbar);
    if (!data || data.source !== toolbar.dataset.draft) {
      data = JSON.parse(new TextDecoder().decode(decode(toolbar.dataset.draft)));
      data.source = toolbar.dataset.draft;
      data.draft ??= data.initial;
      drafts.set(toolbar, data);
    }
    const key = crypto.subtle.importKey('raw', decode(data.key), 'AES-GCM', false, ['encrypt']);
    const field = document.createElement('textarea');
    field.spellcheck = false;
    field.setAttribute('aria-label',data.editor);
    const hints = document.createElement('div');
    hints.className = 'mhr-hints';
    const bar = document.createElement('div');
    bar.className = 'mhr-actions';
    const actions = new Map();
    const button = (title, action, className = '') => {
      const element = document.createElement(action === 'reset' ? 'button' : 'a');
      element.className = className;
      element.textContent = title;
      if (action !== 'reset') {
        actions.set(action, element);
        element.addEventListener('click', () => {
          if (!element.hasAttribute('href')) return;
          if (action === 'close') {
            data.draft = editor.snapshot();
            editor.dispose();
            cancelAnimationFrame(pending);
            toolbar.hidden = false;
            toolbar.querySelector('.mhr-edit').focus({preventScroll:true});
            root.hidden = true;
            setTimeout(() => root.remove(), 0);
          } else setTimeout(update, 0);
        });
      }
      bar.append(element);
      return element;
    };
    const send = button(data.send,'draft','mhr-send');
    const method = document.createElement('span');
    method.className = 'mhr-method';
    send.append(method);
    const reset = button(data.reset,'reset');
    button(data.close,'close');
    const env = button('','environment','mhr-env');
    env.append(document.createElement('span'));
    env.firstChild.textContent = data.environment;
    env.title = data.environment;
    env.dataset.selected = String(data.selected);
    button(data.variables,'variables','mhr-vars').title = data.variables;
    const editor = bindDraft(field,hints,update);
    reset.onclick = () => editor.reset();
    let pending;
    function update(template) {
      const verb = field.value.match(/^(?:[ \t]*(?:#.*|\/\/.*)?\r?\n)*[ \t]*(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s/i);
      method.hidden = !verb;
      method.textContent = verb ? verb[1].toUpperCase() : '';
      reset.disabled = field.value === data.initial.text;
      // 内置预览只转发用户直接点击的链接，编辑时提前生成密文，避免发送旧内容。
      const text = template ?? editor.template();
      const sequence = ++data.sequence;
      for (const element of actions.values()) element.removeAttribute('href');
      cancelAnimationFrame(pending);
      const prepareAll = () => {
        for (const [action, element] of actions) prepare({action, text, sequence}, element);
      };
      if (template == null) prepareAll();
      else pending = requestAnimationFrame(prepareAll);
      field.rows = Math.min(24,Math.max(3,field.value.split('\n').length));
    }
    function encode(bytes) {
      let raw = '';
      for (let i=0; i<bytes.length; i+=8192) raw += String.fromCharCode(...bytes.subarray(i,i+8192));
      return btoa(raw);
    }
    async function prepare(message, element) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},await key,
        new TextEncoder().encode(JSON.stringify(message)));
      const bytes = new Uint8Array(12 + encrypted.byteLength);
      bytes.set(iv);
      bytes.set(new Uint8Array(encrypted),12);
      if (message.sequence !== data.sequence) return;
      element.href = href.slice(0,-4) + 'apply/' + encode(bytes).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    }
    root.replaceChildren(bar,hints,field);
    editor.show(data);
    update();
    root.ondblclick = event => event.stopPropagation();
    toolbar.hidden = true;
    toolbar.after(root);
    field.focus({preventScroll:true});
    if (paramId) editor.pick(paramId);
  }

  // 仅重绘当前请求的代码文本，保留预览的复制按钮和 Markdown 行号容器。
  function highlight(toolbar) {
    const code = toolbar.nextElementSibling?.querySelector('code');
    if (!code || code.querySelector('.mhr-verb') || code.textContent.length > 65536) return;
    const text = code.textContent;
    const params = requestParameters({text});
    const docs = new Map([...toolbar.querySelectorAll('.mhr-doc div')].map(row => {
      const key = row.querySelector('b').firstChild.textContent.trim();
      return [key,[row.querySelector('em') ? '* ' + key : key,row.querySelector('small').textContent,
        row.querySelector('span').textContent].filter(Boolean).join(' · ')];
    }));
    const ranges = params.map(p => {
      const prefix = text.slice(Math.max(0,p.start - p.key.length - 40),p.start);
      const key = p.kind === 'query' ? /[^?&\s=]+=$/.exec(prefix) :
        p.kind === 'header' ? /[^\s:]+:[ \t]*$/.exec(prefix) :
        p.kind === 'body' ? /"(?:\\.|[^"\\])*"\s*:\s*$/.exec(prefix) : null;
      return {p,start:p.start - (key?.[0].length || 0)};
    }).sort((a,b) => a.start - b.start);
    let offset = 0, index = 0;
    const fragment = document.createDocumentFragment();
    function token(text,kind) {
      const start = offset;
      offset += text.length;
      if (!kind) return fragment.append(text);
      const span = document.createElement('span');
      span.className = 'mhr-' + kind;
      span.textContent = text;
      while (ranges[index]?.p.end <= start) index++;
      const range = ranges[index];
      if (range && range.start < offset && kind !== 'punct') {
        const {p} = range;
        const note = presetKeys(p).map(key => docs.get(key)).find(Boolean);
        if (note) span.title = note;
        if (toolbar.dataset.pick !== undefined) span.dataset.param = p.id;
      }
      fragment.append(span);
    }
    httpTokens(text,token);
    code.replaceChildren(fragment);
    code.onclick = event => {
      const id = event.target.dataset.param;
      if (!id || event.ctrlKey || event.metaKey || event.shiftKey || !window.getSelection().isCollapsed) return;
      event.stopPropagation();
      mount(toolbar,id);
    };
  }

  function refresh() {
    if (!window.crypto?.subtle || typeof bindDraft !== 'function') return;
    for (const toolbar of document.querySelectorAll('.mhr-actions[data-draft]')) {
      highlight(toolbar);
      const edit = toolbar.querySelector('.mhr-edit');
      if (!edit) continue;
      edit.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        try {
          mount(toolbar);
          event.preventDefault();
          event.stopPropagation();
        } catch { /* 不支持脚本时保留原编辑入口 */ }
      };
      if (toolbar.hasAttribute('data-open')) mount(toolbar);
    }
  }
  window.addEventListener('vscode.markdown.updateContent', refresh);
  window.addEventListener('load',refresh);
  refresh();
})();
