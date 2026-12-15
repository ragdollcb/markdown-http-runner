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
| **编辑** | 在 Markdown 预览的原代码框里修改展开后的地址、请求头和正文。点 **发送草稿** 测试，点 **退出** 返回原文，草稿保留在内存中，点 **还原** 撤销修改。源码和富文本入口仍使用底部面板，支持 Ctrl+Enter 或 Cmd+Enter。 |
| **环境** | 为当前文档选择一个或多个环境，工具栏会显示选中的环境名。 |
| **预选值 ▾** | [快速切换参数](#参数预选值)。点击带 ▾ 的参数选择候选值，或点击 **＋** 添加临时值。 |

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
| 参数 | 类型 | 可选值 | 说明 |
| --- | --- | --- | --- |
| city | string | Paris, Tokyo | 城市 |

```http
POST http://127.0.0.1:8000/search
Content-Type: application/json

{"city": "Paris"}
```
````

**3. 打开内置 Markdown 预览。** 按 `Ctrl+Shift+V`（macOS 为 `Cmd+Shift+V`），点击 **发送请求** 即可发送 POST。若 VS Code 提示打开扩展链接，请核对目标为 `monstercat.markdown-http-runner`。

**4. 点击编辑**，把 `Paris` 改成 `Tokyo`，点击 **发送草稿**。右侧会返回东京塔和上野公园，左侧文档中仍是巴黎。

## 参数预选值

**无需配置即可试用。** 把上面示例中的参数表和请求块一起复制到 Markdown，点 **编辑 → city · Paris ▾ → Tokyo**。正文会立即变成 `{"city": "Tokyo"}`。选值不会发请求，点 **发送草稿** 才会发送。点 **还原** 可恢复原值。

### 从接口文档读取

把参数表放在对应请求附近。列名支持 **可选值、枚举值、候选值、预选值、Enum、Options** 等，用英文或中文逗号、顿号、分号或 `<br>` 分隔。含逗号的句子建议放到环境文件。缺少的参数先点击字段提示补入，再打开下拉框。

### 从环境文件读取

在 Markdown 同目录的 `http-client.env.json` 中合并下面的配置，刷新预览并选择 `local`。可以直接使用前面的本地示例服务。以下请求中的地址、请求头、查询串和 JSON 都能在编辑框中查看或修改。


```json
{
  "local": {
    "base_url": "http://127.0.0.1:8000",
    "username": "demo",
    "$presets": {
      "city": ["Paris", "Tokyo"],
      "username": ["demo", "guest"],
      "query.page": [1, 2, 3],
      "header.Content-Type": ["application/json", "text/plain"],
      "user.role": ["guest", "admin"],
      "enabled": [true, false]
    }
  }
}
```

```http
POST {{base_url}}/search?page=1
Content-Type: application/json

{"city":"Paris","username":"{{username}}","user":{"role":"guest"},"enabled":true}
```

配置名可以用参数名、变量名或嵌套路径。用 `query.page`、`header.Content-Type`、`body.user.role` 区分同名参数。选值时会对查询值进行 URL 编码，JSON 字符串、数字和布尔值保留原类型。

同名配置按公共文件、私有文件的顺序覆盖。环境先使用 `$shared.$presets`，再按选中的环境顺序覆盖同名列表。表格中的候选值会追加到列表并去重。预选值不会自动替换环境变量的默认值。

### 临时添加、修改和删除

1. 点击 **＋**，搜索并选择当前请求中的参数。已有下拉框时也可以直接点击它。
2. 输入自定义值，点 **应用** 仅修改本次草稿，点 **添加预选值** 则加入临时列表。
3. 用临时值旁的铅笔和删除按钮管理列表。文档和环境文件里的候选值只读。
4. 临时列表归当前请求所有。退出编辑后可再次打开，切换环境、修改源代码块、关闭文档或执行 **清除临时数据** 会清除临时值。

插件不会根据发送历史自动收集候选值，也不会改写 Markdown 或环境文件。启用 `markdownHttpRunner.maskSensitive` 后隐藏预选值控件。

## 切换环境

把请求地址换成 `{{base_url}}/search`，在 Markdown 文件同目录下创建 `http-client.private.env.json`，并将私有环境文件排除在版本控制之外。

```json
{ "local": { "base_url": "http://127.0.0.1:8000" } }
```

在预览中点击 **环境**，勾选 `local` 并回车。取消全部勾选后只使用共享变量。

插件从文档目录向上查找到工作区根目录，使用最近一层的 `http-client.env.json` 和 `http-client.private.env.json`。同名环境内，私有文件覆盖公共文件中的同名字段。选中的环境按列表顺序覆盖 `$shared`。URL、请求头和正文中均可使用 `{{变量名}}`，变量名支持英文、数字、点、下划线、美元符号和短横线。关闭文档后需要重新选择环境。

点击环境旁的 **{…}** 可以临时修改当前文档的变量。切换环境、关闭文档、还原临时变量或清除临时数据会移除覆盖值，不会改写环境文件。编辑草稿时，已手改的值保持原样，未改动的变量跟随所选环境。开启脱敏时草稿保留占位符。

### 参数提示

在受信任的工作区里，内置预览会为请求块准备编辑数据，点击 **编辑** 或 **退出** 时只切换当前代码块。未开启脱敏时，预览会提前读取请求引用的环境值。修改环境文件后请刷新预览。单个环境文件超过 256 KiB 或预览脚本不可用时，编辑会回到底部面板。

插件会查找同一接口附近的 Markdown 表格，建议用“请求参数”和“响应参数”区分方向。支持参数名、字段、类型、必填、说明、示例、位置等中英文表头。点草稿上方的字段可以定位已有参数或补入查询串、请求头或顶层 JSON，星号表示必填。示例值仅供编辑，发送前请核对。响应面板的 **出参说明** 可查看字段，鼠标悬停在 JSON 键名上也能看到说明。复杂嵌套结构和自定义表格可能需要手动处理。

### 数据保留

在响应面板点击 **清除临时数据**，或从命令面板执行 **Markdown HTTP Runner: 清除临时数据**。这会取消当前请求、关闭响应面板、释放连接，并清除当前窗口所有文档的请求草稿和环境选择。源文件、环境文件和系统剪贴板不会被修改。若只想移除当前响应，点击 **清空**。

### 响应面板

- 脱敏默认关闭，草稿、请求与响应、复制内容均可包含明文凭据。演示前可在用户设置中开启 `markdownHttpRunner.maskSensitive` 并重新发送。开启后对常见凭据字段（如 Authorization、Cookie、token、password、API Key）脱敏，覆盖响应正文、响应头、请求模板及复制内容。匹配基于字段名，任意文本和自定义字段可能仍含敏感信息。源码、Markdown 预览原文和可编辑草稿仍显示原值。
- **复制为 cURL** 使用解析后的请求生成适用于 Bash 等 POSIX shell 的命令。脱敏值用 `***` 代替，需要自行填入。
- 点击 JSON 旁的三角形折叠或展开。长正文每页约 65,536 个 UTF-16 代码单元，过大或过于复杂的 JSON 显示原文。在面板内按 `Ctrl+F` 或 `⌘F` 搜索当前标签页的完整原文，回车查找下一处，`Shift+Enter` 查找上一处，`Esc` 退出。复制会包含全部页面。
- 图片、压缩包等二进制响应显示类型和字节数。连接时间包括建立新连接的开销，复用时显示“已复用”。TTFB 为从发送到收到响应头的近似耗时，包含连接阶段。下载时间为收到响应头至正文读取、解压完成的时间。

插件按需读取环境文件，不长期缓存变量，不自动保存请求历史或生成响应文件。关闭源文档会清除草稿和环境选择。响应面板独立保留最近一次请求模板和响应，切换到其他标签页时仍可查看。点击 **清空**、关闭响应面板或发送下一次请求即可移除上一次内容。关闭响应面板也会中止正在接收的请求。

## 从 0.2 升级

- 请求改由 Undici 直连。发送前请核对目标地址。插件不继承 httpYac 设置、脚本、代理配置或 Cookie。遇到脚本块和文件指令会阻止发送。重定向直接显示原始响应。
- 支持 GET、HEAD、POST、PUT、PATCH、DELETE 和 OPTIONS，地址须为完整的 HTTP(S) URL。请求头与 UTF-8 正文之间留一个空行。变量按原始文本替换。
- 响应面板一次处理一个请求，支持 SSE 流式显示。点击 **取消** 可停止客户端接收。面板内重发会重新核对原文或未变动的草稿，使用当前环境。**HTTP 请求内容** 默认显示发送时替换后的内容，点击 **模板** 查看原占位符。解码后的响应正文上限为 16 MiB。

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
