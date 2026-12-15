# Markdown HTTP Runner

在 VS Code 内置 Markdown 预览里点击 **▶ Send Request**，直接发送文档里的请求。环境变量、脚本和响应展示沿用 [httpYac](https://marketplace.visualstudio.com/items?itemName=anweber.vscode-httpyac) 的配置。只打开预览也能使用。

![在 Markdown 预览中发送 GET 请求，右侧显示 httpYac 返回的 JSON](assets/response.png)

## 快速开始

1. 使用 VS Code 1.90 或更高版本，安装本扩展及依赖 httpYac。若已安装旧版本地原型，请先禁用旧版，避免显示两组按钮。
2. 在受信任的工作区打开本地 Markdown 文件，写入下面的代码块。地址请换成自己的服务地址。

```http
GET http://127.0.0.1:8000/health
Accept: application/json
```

3. 按 `Ctrl+Shift+V` 打开预览，macOS 使用 `Cmd+Shift+V`。选择内置的 **Markdown Preview**。富文本 Markdown Editor 和第三方独立预览器不支持此按钮。
4. 点击代码块上方的 **Send Request**。若 VS Code 询问是否打开扩展链接，请核对目标为 `monstercat.markdown-http-runner`。响应会在 httpYac 配置的视图里展示。

![左侧为 Markdown 源码，右侧预览为每个 HTTP 代码块显示独立的发送按钮](assets/preview.png)

## 环境变量

使用 `GET {{base_url}}/health` 时，可在同目录的 `http-client.private.env.json` 中配置本地环境。

```json
{ "local": { "base_url": "http://127.0.0.1:8000" } }
```

在源码编辑器执行 **httpYac: Select Environment**，选择 `local`。私有环境文件应排除在版本控制之外。

## 发送规则

- 使用顶格的三个反引号，语言标记为 `http` 或 `rest`，每块只放一条启用的请求。
- 点击才会发送。发送前请检查目标环境和脚本，GET 也可能执行脚本。
- 用户设置 `markdownHttpRunner.confirmRequests` 默认值为 `nonReadOnly`，除 GET、HEAD、OPTIONS 外均需确认。`always` 表示每次确认，`never` 表示关闭插件的发送确认。
- 发送期间忽略同一按钮的重复点击。请求内容修改或链接过期时，执行 **Markdown: Refresh Preview**。
- 扩展使用 httpYac 的文档解析接口和发送命令。已在 Windows 上配合 httpYac 6.16.7 测试。升级后若内部接口变化，可能需要适配。

## 开发

使用 Node.js 24 和 npm，依次执行 `npm ci`、`npm test`、`npm run package`。通过 **Extensions: Install from VSIX** 安装生成的扩展包。

[MIT 许可证](LICENSE) · [提交反馈](https://github.com/ragdollcb/markdown-http-runner/issues)
