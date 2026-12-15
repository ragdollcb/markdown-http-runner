const actionCommand = 'markdownHttpRunner.block';
const listCommand = 'markdownHttpRunner.requests';
const { maskText, maskingEnabled } = require('./privacy');

// 源码和富文本不经过预览渲染器。按完整围栏跳过示例中的嵌套代码，
// 只给顶格、闭合的 HTTP 块生成与预览相同的行区间和内容。
function* requestBlocks(text) {
  const lines = text.split(/\r?\n/);
  let comment = false;
  for (let start = 0; start < lines.length; start++) {
    const line = lines[start];
    if (comment || /^ {0,3}<!--/.test(line)) {
      comment = !line.includes('-->');
      continue;
    }
    const fence = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (!fence || (fence[1][0] === '\x60' && fence[2].includes('\x60'))) continue;
    const close = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}[ \\t]*$');
    let end = start + 1;
    while (end < lines.length && !close.test(lines[end])) end++;
    if (end === lines.length) break;
    if (/^\x60{3}(?:http|rest)\s*$/i.test(line) && /^\x60{3}\s*$/.test(lines[end])) {
      const content = lines.slice(start + 1, end).join('\n') + '\n';
      if (content.trim()) yield { map: [start, end + 1], content };
    }
    start = end;
  }
}

function registerEditors(vscode, context, register, invoke, environment) {
  const t = vscode.l10n.t;
  const refresh = new vscode.EventEmitter();
  const send = t('Send Request');
  const edit = t('Edit');

  async function provideCodeLenses(document) {
    if (!vscode.workspace.isTrusted || document.uri.scheme !== 'file') return [];
    const result = [];
    const version = document.version;
    let label;
    for (const token of requestBlocks(document.getText())) {
      label ??= await environment(document);
      if (document.isClosed || document.version !== version) return [];
      const id = register(document.uri, token);
      const start = token.map[0];
      const range = new vscode.Range(start, 0, start, 3);
      for (const [action, title] of [['send', '▶ ' + send], ['edit', '✎ ' + edit], ['environment', '◎ ' + label]]) {
        result.push(new vscode.CodeLens(range, { title, command: actionCommand, arguments: [id, action] }));
      }
    }
    return result;
  }

  async function showRequests(resource) {
    // 自定义编辑器没有 activeTextEditor，必须从当前标签页取 URI。
    const uri = resource ?? vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri;
    if (!vscode.workspace.isTrusted || uri?.scheme !== 'file') return;
    const doc = await vscode.workspace.openTextDocument(uri);
    const items = [];
    const hide = maskingEnabled(vscode);
    const runButton = { iconPath: new vscode.ThemeIcon('play'), tooltip: send };
    const editButton = { iconPath: new vscode.ThemeIcon('edit'), tooltip: edit };
    for (const token of requestBlocks(doc.getText())) {
      const lines = token.content.split('\n');
      const line = lines.findIndex(s => !/^\s*(?:#|\/\/|$)/.test(s));
      const raw = lines[line]?.trim() || t('HTTP request');
      const label = hide ? maskText(raw) : raw;
      items.push({
        id: register(uri, token), label, description: '#' + (token.map[0] + 2 + Math.max(0, line)),
        buttons: [runButton, editButton]
      });
    }
    if (!items.length) {
      vscode.window.showInformationMessage(t('No HTTP requests found in this document.'));
      return;
    }
    const label = await environment(doc);
    if (doc.isClosed) return;
    const picker = vscode.window.createQuickPick();
    picker.title = t('HTTP request') + ' · ' + vscode.workspace.asRelativePath(uri) + ' · ' + label;
    picker.placeholder = t('Press Enter to send') + '     ·     ✎ ' + edit + '     ·     ⚙ ' + t('Environment');
    picker.matchOnDescription = true;
    picker.buttons = [{ iconPath: new vscode.ThemeIcon('gear'), tooltip: label }];
    picker.items = items;
    function choose(item, action) {
      if (!item) return;
      picker.hide();
      return invoke(item.id, action);
    }
    picker.onDidAccept(() => choose(picker.selectedItems[0], 'send'));
    picker.onDidTriggerItemButton(({ item, button }) => choose(item, button === editButton ? 'edit' : 'send'));
    picker.onDidTriggerButton(() => choose(items[0], 'environment'));
    picker.onDidHide(() => picker.dispose());
    picker.show();
  }

  context.subscriptions.push(refresh,
    vscode.commands.registerCommand(actionCommand, invoke),
    vscode.commands.registerCommand(listCommand, showRequests),
    vscode.languages.registerCodeLensProvider({ language: 'markdown', scheme: 'file' }, {
      provideCodeLenses, onDidChangeCodeLenses: refresh.event
    }));
  return { refresh: () => refresh.fire() };
}

module.exports = { registerEditors, requestBlocks };
