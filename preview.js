(() => {
  // 只在首次打开该请求时解码，退出后随对应的工具栏节点一起回收。
  const drafts = new WeakMap();
  function mount(toolbar) {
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
    button('{…}','variables','mhr-vars').title = data.variables;
    const editor = bindDraft(field,hints,update);
    reset.onclick = () => editor.reset();
    function update() {
      const verb = field.value.match(/^(?:[ \t]*(?:#.*|\/\/.*)?\r?\n)*[ \t]*(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s/i);
      method.hidden = !verb;
      method.textContent = verb ? verb[1].toUpperCase() : '';
      reset.disabled = field.value === data.initial.text;
      // 内置预览只转发用户直接点击的链接，编辑时提前生成密文，避免发送旧内容。
      const text = editor.template();
      const sequence = ++data.sequence;
      for (const [action, element] of actions) {
        element.removeAttribute('href');
        prepare({action, text, sequence, temporary:data.temporary}, element);
      }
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
  }

  function refresh() {
    if (!window.crypto?.subtle || typeof bindDraft !== 'function') return;
    for (const toolbar of document.querySelectorAll('.mhr-actions[data-draft]')) {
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
