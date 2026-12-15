# Markdown HTTP Runner

[![Marketplace version](https://vsmarketplacebadges.dev/version/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner)
[![Marketplace installs](https://vsmarketplacebadges.dev/installs/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner)
[![Marketplace rating](https://vsmarketplacebadges.dev/rating/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner&ssr=false#review-details)
[![GitHub stars](https://img.shields.io/github/stars/ragdollcb/markdown-http-runner?style=flat)](https://github.com/ragdollcb/markdown-http-runner/stargazers)
[![Release workflow](https://img.shields.io/github/actions/workflow/status/ragdollcb/markdown-http-runner/publish.yml?label=release)](https://github.com/ragdollcb/markdown-http-runner/actions/workflows/publish.yml)

**在 VS Code 的文本编辑器、Markdown Preview 和 Markdown Editor 里直接调接口。** 演示时临时改个参数，再发一次请求，文档里的示例照旧。

[安装扩展](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner) · [English](https://github.com/ragdollcb/markdown-http-runner/blob/main/README.md) · [反馈问题](https://github.com/ragdollcb/markdown-http-runner/issues)

![从 Markdown 发送巴黎查询，在底部把草稿改为东京后重发，右侧返回东京景点，左侧原文仍是巴黎](assets/demo.gif)

## 三种打开方式

- **文本编辑器** 在每个 HTTP 代码块上方显示 CodeLens 操作。
- **Markdown Preview** 在每个 HTTP 代码块上方显示按钮。
- **Markdown Editor**（富文本）点击编辑器右上角的 **HTTP 请求** 列表图标。输入地址或行号筛选，回车发送原文，点铅笔编辑草稿，点齿轮切换环境。

三种模式都可以从右上角或命令面板的 **Markdown HTTP Runner: HTTP 请求** 打开列表，关闭 CodeLens 后也能用。只要同一文档仍处于打开状态，三种模式就共用草稿和环境选择。

| 操作 | 用法 |
| --- | --- |
| **发送请求** | 发送原始示例，在同一个响应面板查看状态码、耗时、解码后的字节数、格式化 JSON、响应头和请求模板。 |
| **编辑** | 在底部面板修改方法、URL、请求头或正文。按 `Ctrl+Enter`（macOS 为 `Cmd+Enter`）发送草稿，点 **还原** 恢复原文。 |
| **环境** | 为当前文档选择一个或多个环境，工具栏会显示选中的环境名。 |

## 从巴黎切换到东京

需要 VS Code 1.98 或更高版本。插件内置 [Undici](https://github.com/nodejs/undici)，无需额外安装其他扩展。可以在商店安装，也可以使用命令行。

```sh
code --install-extension monstercat.markdown-http-runner
```

**1. 启动本地接口。** 可以换成自己的服务，也可以用下面的 Node.js 示例复现动图。

<details>
<summary>展开示例，在本机 8000 端口启动服务</summary>

保存为 `cities.cjs`，在终端执行 `node cities.cjs`，保持终端运行。演示结束后按 `Ctrl+C` 停止。

```js
const http = require('node:http')
const places = {
  Paris: ['Louvre', 'Eiffel Tower'],
  Tokyo: ['Tokyo Tower', 'Ueno Park']
}

http.createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req.setEncoding('utf8')) body += chunk
  res.setHeader('Content-Type', 'application/json')
  try {
    const { city } = JSON.parse(body)
    res.end(JSON.stringify({ city, results: places[city] ?? [] }, null, 2))
  } catch {
    res.writeHead(400)
    res.end('{"error":"Expected a JSON body"}')
  }
}).listen(8000, '127.0.0.1')
```

</details>

**2. 复制下面的完整代码块**，包括首尾的反引号，粘贴到受信任工作区中的本地 Markdown 文件里。

````markdown
```http
POST http://127.0.0.1:8000/search
Content-Type: application/json

{"city": "Paris"}
```
````

**3. 打开内置 Markdown 预览。** 按 `Ctrl+Shift+V`（macOS 为 `Cmd+Shift+V`），点击 **发送请求** 即可发送 POST。若 VS Code 提示打开扩展链接，请核对目标为 `monstercat.markdown-http-runner`。

**4. 点击编辑**，把 `Paris` 改成 `Tokyo`，在底部面板发送。右侧会返回东京塔和上野公园，左侧文档中仍是巴黎。

## 切换环境

把请求地址换成 `{{base_url}}/search`，在 Markdown 文件同目录下创建 `http-client.private.env.json`，并将私有环境文件排除在版本控制之外。

```json
{ "local": { "base_url": "http://127.0.0.1:8000" } }
```

在预览中点击 **环境**，勾选 `local` 并回车。取消全部勾选后只使用共享变量。

插件从文档目录向上查找到工作区根目录，使用最近一层的 `http-client.env.json` 和 `http-client.private.env.json`。同名环境内，私有文件覆盖公共文件中的同名字段。选中的环境按列表顺序覆盖 `$shared`。URL、请求头和正文中均可使用 `{{变量名}}`，变量名支持英文、数字、点、下划线、美元符号和短横线。关闭文档后需要重新选择环境。

### 数据保留

在响应面板点击 **清除临时数据**，或从命令面板执行 **Markdown HTTP Runner: 清除临时数据**。这会取消当前请求、关闭响应面板、释放连接，并清除当前窗口所有文档的请求草稿和环境选择。源文件、环境文件和系统剪贴板不会被修改。若只想移除当前响应，点击 **清空**。

### 响应面板

- 脱敏默认关闭，映射值、请求与响应、复制内容均可包含明文凭据。演示前可在用户设置中开启 `markdownHttpRunner.maskSensitive` 并重新发送。开启后对常见凭据字段（如 Authorization、Cookie、token、password、API Key）脱敏，覆盖变量映射、响应正文、响应头、请求模板及复制内容。匹配基于字段名，任意文本和自定义字段可能仍含敏感信息。源码、Markdown 预览原文和可编辑草稿仍显示原值。
- **复制为 cURL** 使用解析后的请求生成适用于 Bash 等 POSIX shell 的命令。脱敏值用 `***` 代替，需要自行填入。
- 点击 JSON 旁的三角形折叠或展开。长正文每页约 65,536 个 UTF-16 代码单元，过大或过于复杂的 JSON 显示原文。在面板内按 `Ctrl+F` 或 `⌘F` 搜索当前标签页的完整原文，回车查找下一处，`Shift+Enter` 查找上一处，`Esc` 退出。复制会包含全部页面。
- 图片、压缩包等二进制响应显示类型和字节数。连接时间包括建立新连接的开销，复用时显示“已复用”。TTFB 为从发送到收到响应头的近似耗时，包含连接阶段。下载时间为收到响应头至正文读取、解压完成的时间。

插件按需读取环境文件，不长期缓存变量，不自动保存请求历史或生成响应文件。关闭源文档会清除草稿和环境选择。响应面板独立保留最近一次请求模板和响应，切换到其他标签页时仍可查看。点击 **清空**、关闭响应面板或发送下一次请求即可移除上一次内容。关闭响应面板也会中止正在接收的请求。

## 从 0.2 升级

- 请求改由 Undici 直连。发送前请核对目标地址。插件不继承 httpYac 设置、脚本、代理配置或 Cookie。遇到脚本块和文件指令会阻止发送。重定向直接显示原始响应。
- 支持 GET、HEAD、POST、PUT、PATCH、DELETE 和 OPTIONS，地址须为完整的 HTTP(S) URL。请求头与 UTF-8 正文之间留一个空行。变量按原始文本替换。
- 响应面板一次处理一个请求，支持 SSE 流式显示。点击 **取消** 可停止客户端接收。面板内重发会重新核对原文或未变动的草稿，使用当前环境。编辑时在草稿上方显示当前请求引用的变量和对应值，切换环境会更新映射。**HTTP 请求内容** 默认显示发送时替换后的内容及映射，点击 **模板** 查看原占位符。解码后的响应正文上限为 16 MiB。

## 使用说明

- 每个顶格的 `http` 或 `rest` 代码块只放一条启用的请求，首尾使用三个反引号。富文本模式需要 VS Code 本身提供 Markdown Editor。
- 每个代码块的草稿独立保存在内存中。关闭文档、修改原代码块或移动其所在行会清除草稿。链接过期时执行 **Markdown: Refresh Preview**。
- 用户设置 `markdownHttpRunner.confirmRequests` 默认为 `never`，发送和重发均无需二次确认。选择 `always` 可每次确认，选择 `nonReadOnly` 可在 GET、HEAD、OPTIONS 以外的请求发送前确认。
- 扩展界面支持 15 种语言，自动跟随 VS Code 显示语言。

<details>
<summary>开发与兼容性</summary>

运行 `npm run stress` 在本机串行发送一万次请求。可用 `npm run stress -- 10000 3` 设置次数和每次间隔的毫秒数。每千次采样一次 GC 后的堆、进程常驻内存和连接数，结果仅输出到终端。

使用 Node.js 24 和 npm，依次运行 `npm ci`、`npm test`、`npm run package`。打包时自动运行 esbuild。本地调试请先运行 `npm run build`，再启动扩展开发宿主。

</details>

[MIT 许可证](https://github.com/ragdollcb/markdown-http-runner/blob/main/LICENSE) · [版本记录](https://github.com/ragdollcb/markdown-http-runner/releases) · [源代码](https://github.com/ragdollcb/markdown-http-runner)
