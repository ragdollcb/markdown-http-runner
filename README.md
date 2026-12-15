# Markdown HTTP Runner

[![Marketplace version](https://vsmarketplacebadges.dev/version/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner)
[![Marketplace installs](https://vsmarketplacebadges.dev/installs/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner)
[![Marketplace rating](https://vsmarketplacebadges.dev/rating/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner&ssr=false#review-details)
[![GitHub stars](https://img.shields.io/github/stars/ragdollcb/markdown-http-runner?style=flat)](https://github.com/ragdollcb/markdown-http-runner/stargazers)
[![Release workflow](https://img.shields.io/github/actions/workflow/status/ragdollcb/markdown-http-runner/publish.yml?label=release)](https://github.com/ragdollcb/markdown-http-runner/actions/workflows/publish.yml)

**Run HTTP requests right from your Markdown preview in VS Code.** Change a parameter during a demo, send again and keep the example in your docs intact.

[Install from Marketplace](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner) · [简体中文](https://github.com/ragdollcb/markdown-http-runner/blob/main/README.zh-CN.md) · [Report an issue](https://github.com/ragdollcb/markdown-http-runner/issues)

![VS Code sends a Paris search from Markdown, edits the draft to Tokyo, then shows Tokyo results while the document still says Paris](assets/demo.gif)

| In the preview | What happens |
| --- | --- |
| **Send Request** | Runs the original example. A reusable response panel shows status, elapsed time, decoded bytes, formatted JSON, headers and the request template. |
| **Edit** | Opens a draft in the bottom panel. Change the method, URL, headers or body and press `Ctrl+Enter` (`Cmd+Enter` on macOS). **Reset** restores the original. |
| **Environment** | Selects one or more environments for this document. The toolbar shows the selected names. |

## Try the city search

Version 0.3.0 requires VS Code 1.98 or later. The [Undici](https://github.com/nodejs/undici) client is bundled, so you need no extra extension. Install from the command line or the Marketplace.

```sh
code --install-extension monstercat.markdown-http-runner
```

**1. Start a local API.** Use your own endpoint or run the small Node.js server below.

<details>
<summary>Run the demo server on port 8000</summary>

Save as `cities.cjs`, run `node cities.cjs` in a terminal and leave it running. Stop it with `Ctrl+C`.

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

**2. Paste this entire block into a local Markdown file** in a trusted workspace, including the backticks.

````markdown
```http
POST http://127.0.0.1:8000/search
Content-Type: application/json

{"city": "Paris"}
```
````

**3. Open the built-in Markdown preview** with `Ctrl+Shift+V` (`Cmd+Shift+V` on macOS). Click **Send Request** and confirm the POST. If VS Code asks to open an extension link, check that it targets `monstercat.markdown-http-runner`.

**4. Click Edit**, replace `Paris` with `Tokyo` and send from the panel. The response now lists Tokyo Tower and Ueno Park. The preview still says Paris.

## Switch environments

Replace the URL with `{{base_url}}/search`. Add a local `http-client.private.env.json` next to the Markdown file and keep it out of version control.

```json
{ "local": { "base_url": "http://127.0.0.1:8000" } }
```

Click **Environment**, check `local` and press Enter. Clear all selections to use shared variables only.

The extension looks for the nearest directory containing `http-client.env.json` or `http-client.private.env.json`, starting beside the document and stopping at the workspace root. Private values override public ones within the same environment. Selected environments override `$shared` in picker order. Use `{{name}}` in URLs, headers and bodies. Restarting VS Code clears environment selections.

## Moving from 0.2

- Requests now run directly through Undici. Review the destination before sending. The extension does not inherit httpYac settings, scripts, proxy configuration or cookies. Script blocks and file directives are rejected. Redirects are shown as responses.
- Use GET, HEAD, POST, PUT, PATCH, DELETE or OPTIONS with an absolute HTTP(S) URL. Separate headers and the UTF-8 body with a blank line. Values are substituted as text.
- The panel handles one request at a time, including live SSE updates. **Cancel** stops the client. The response panel's send button rechecks the original or unchanged draft and uses the current environment. **HTTP request** shows the template with placeholders. The decoded body limit is 16 MiB.

## Good to know

- Use one enabled request per top-level `http` or `rest` block. Start and end with exactly three backticks at column one. The buttons appear in VS Code’s built-in preview only.
- Drafts live in memory per block. Closing the document, changing the source block or moving it to another line clears the draft. If a link expires, run **Markdown: Refresh Preview**.
- The user setting `markdownHttpRunner.confirmRequests` defaults to `nonReadOnly`, which prompts for all methods except GET, HEAD and OPTIONS. Choose `always` or `never` to change this. Even GET requests can run scripts.
- The UI follows VS Code’s display language across 15 locales.

<details>
<summary>Development and compatibility</summary>

Use Node.js 24 and npm. Run `npm ci`, `npm test` and `npm run package`. Packaging runs esbuild automatically. For local development, run `npm run build` before launching the Extension Development Host.

</details>

[MIT license](https://github.com/ragdollcb/markdown-http-runner/blob/main/LICENSE) · [Releases](https://github.com/ragdollcb/markdown-http-runner/releases) · [Source code](https://github.com/ragdollcb/markdown-http-runner)
