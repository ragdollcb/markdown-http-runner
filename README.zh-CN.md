# Markdown HTTP Runner

直接在 VS Code 内置 Markdown（.md）预览中测试 REST API。演示时可以改参数、切环境、重复发送，保留文档原文。

![上方预览显示原文，下方 HTTP 请求面板临时修改了 JSON 查询内容](assets/editor.png)

- 代码块上方的 **发送请求** 始终发送原文。
- 点击 **编辑** 打开底部面板，修改请求方法、URL、请求头或正文。按 `Ctrl+Enter`（macOS 为 `Cmd+Enter`）或点击面板里的 **发送请求** 发送草稿。点击 **还原** 恢复原文。
- 点击 **环境** 选择当前文档的 [httpYac](https://marketplace.visualstudio.com/items?itemName=anweber.vscode-httpyac) 环境，工具栏显示已选环境名。

每个代码块单独保留内存草稿。关闭文档、移动代码块所在行或修改原代码块会清除对应草稿。变量、脚本和响应展示沿用 httpYac 配置。

## 安装

```sh
code --install-extension monstercat.markdown-http-runner
```

界面跟随 VS Code 显示语言，支持英语、简体中文、繁体中文、日语、韩语、德语、法语、西班牙语、意大利语、巴西葡萄牙语、俄语、土耳其语、波兰语、捷克语和匈牙利语。httpYac 自带的选择窗口使用其自身文案。

![在 Markdown 预览中发送 GET 请求，右侧显示 httpYac 返回的 JSON](assets/response.png)

## 快速开始

1. 使用 VS Code 1.90 或更高版本，安装本扩展及依赖 httpYac。若已安装旧版本地原型，请先禁用旧版，避免显示两组按钮。
2. 在受信任的工作区打开本地 Markdown 文件，写入下面的代码块。地址请换成自己的服务地址。

```http
GET http://127.0.0.1:8000/health
Accept: application/json
```

3. 按 `Ctrl+Shift+V` 打开预览，macOS 使用 `Cmd+Shift+V`。选择内置的 **Markdown Preview**。富文本 Markdown Editor 和第三方独立预览器不支持此按钮。
4. 点击代码块上方的 **发送请求**。若 VS Code 询问是否打开扩展链接，请核对目标为 `monstercat.markdown-http-runner`。响应会在 httpYac 配置的视图里展示。

![左侧为 Markdown 源码，右侧预览为每个 HTTP 代码块显示独立的发送按钮](assets/preview.png)

## 环境变量

使用 `GET {{base_url}}/health` 时，可在同目录的 `http-client.private.env.json` 中配置本地环境。

```json
{ "local": { "base_url": "http://127.0.0.1:8000" } }
```

在预览中点击 **环境**，选择 `local`。私有环境文件应排除在版本控制之外。

## 发送规则

- 使用顶格的三个反引号，语言标记为 `http` 或 `rest`，每块只放一条启用的请求。
- 点击才会发送。发送前请检查目标环境和脚本，GET 也可能执行脚本。
- 用户设置 `markdownHttpRunner.confirmRequests` 默认值为 `nonReadOnly`，除 GET、HEAD、OPTIONS 外均需确认。`always` 表示每次确认，`never` 表示关闭插件的发送确认。
- 发送期间忽略同一按钮的重复点击。请求内容修改或链接过期时，执行 **Markdown: Refresh Preview**。
- 扩展使用 httpYac 的文档解析接口和发送命令。已在 Windows 上配合 httpYac 6.16.7 测试。升级后若内部接口变化，可能需要适配。

## 开发

使用 Node.js 24 和 npm，依次执行 `npm ci`、`npm test`、`npm run package`。通过 **Extensions: Install from VSIX** 安装生成的扩展包。

[MIT 许可证](LICENSE) · [提交反馈](https://github.com/ragdollcb/markdown-http-runner/issues)
