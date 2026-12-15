# Markdown HTTP Runner

[![Marketplace version](https://vsmarketplacebadges.dev/version/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner)
[![Marketplace installs](https://vsmarketplacebadges.dev/installs/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner)
[![Marketplace rating](https://vsmarketplacebadges.dev/rating/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner&ssr=false#review-details)
[![GitHub stars](https://img.shields.io/github/stars/ragdollcb/markdown-http-runner?style=flat)](https://github.com/ragdollcb/markdown-http-runner/stargazers)
[![Release workflow](https://img.shields.io/github/actions/workflow/status/ragdollcb/markdown-http-runner/publish.yml?label=release)](https://github.com/ragdollcb/markdown-http-runner/actions/workflows/publish.yml)

**Run HTTP requests in VS Code’s Text Editor, Markdown Preview and Markdown Editor.** Change a parameter during a demo, send again and keep the example in your docs intact.

[Install from Marketplace](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner) · [简体中文](https://github.com/ragdollcb/markdown-http-runner/blob/main/README.zh-CN.md) · [Report an issue](https://github.com/ragdollcb/markdown-http-runner/issues)

![VS Code sends a Paris search from Markdown, edits the draft to Tokyo, then shows Tokyo results while the document still says Paris](assets/demo.gif)

## Where to find your requests

- **Text Editor** shows actions above each HTTP block using CodeLens.
- **Markdown Preview** shows buttons above each HTTP block.
- **Markdown Editor** (rich text) has an **HTTP Requests** list in the top-right editor toolbar. Search by URL or line number, press Enter to send the original, click the pencil to edit, or use the gear to select environments.

The list is also available in the other two editors, including when CodeLens is disabled. Run **Markdown HTTP Runner: HTTP Requests** from the Command Palette. All three use the same drafts and environment selection for the open document.

| Action | What happens |
| --- | --- |
| **Send Request** | Runs the original example. A reusable response panel shows status, elapsed time, decoded bytes, formatted JSON, headers and the request template. |
| **Edit** | Opens a draft in the bottom panel. Change the method, URL, headers or body and press `Ctrl+Enter` (`Cmd+Enter` on macOS). **Reset** restores the original. |
| **Environment** | Selects one or more environments for this document. The toolbar shows the selected names. |

## Try the city search

Requires VS Code 1.98 or later. The [Undici](https://github.com/nodejs/undici) client is bundled, so you need no extra extension. Install from the command line or the Marketplace.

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

**3. Open the built-in Markdown preview** with `Ctrl+Shift+V` (`Cmd+Shift+V` on macOS). Click **Send Request** to send the POST. If VS Code asks to open an extension link, check that it targets `monstercat.markdown-http-runner`.

**4. Click Edit**, replace `Paris` with `Tokyo` and send from the panel. The response now lists Tokyo Tower and Ueno Park. The preview still says Paris.

## Switch environments

Replace the URL with `{{base_url}}/search`. Add a local `http-client.private.env.json` next to the Markdown file and keep it out of version control.

```json
{ "local": { "base_url": "http://127.0.0.1:8000" } }
```

Click **Environment**, check `local` and press Enter. Clear all selections to use shared variables only.

The extension looks for the nearest directory containing `http-client.env.json` or `http-client.private.env.json`, starting beside the document and stopping at the workspace root. Private values override public ones within the same environment. Selected environments override `$shared` in picker order. Use `{{name}}` in URLs, headers and bodies. Closing the document clears its environment selection.

### Data retention

Choose **Clear temporary data** in the response panel or run **Markdown HTTP Runner: Clear temporary data**. This cancels the current request, closes the response panel, releases connections and clears drafts and environment selections for all documents in this window. Source files, environment files and the system clipboard are untouched. Use **Clear** to discard only the current response.

### Response panel

- Masking is off by default. Mappings, request details, responses and copies can contain credentials. For demos, enable `markdownHttpRunner.maskSensitive` in user settings and resend to mask common fields such as Authorization, Cookie, token, password and API keys. Matching depends on field names. Free text and custom fields can still contain sensitive values. Source documents, Markdown previews and editable drafts retain their original text.
- **Copy as cURL** builds a POSIX shell command from the resolved request. Replace masked values (`***`) before running it.
- Click a triangle to fold a JSON object or array. Large responses use pages of about 65,536 UTF-16 code units. Large or complex JSON falls back to plain text. Press `Ctrl+F` or `⌘F` to search the entire active tab, `Enter` or `Shift+Enter` to navigate, and `Esc` to exit. Copy includes all pages.
- Binary responses show the media type and byte count. Connect shows new connection setup time or reuse. TTFB approximates the time from starting the request to receiving response headers, including connection setup. Download covers body reading and decompression after headers arrive.

The extension reads environment files on demand without keeping a long-lived variable cache. It does not automatically save request history or write response files. Closing the source document clears its drafts and environment selection. The response panel keeps the latest request template and response available even when hidden. Select **Clear**, close the panel or send another request to remove the previous contents. Closing the panel also cancels an active request.

## Moving from 0.2

- Requests now run directly through Undici. Review the destination before sending. The extension does not inherit httpYac settings, scripts, proxy configuration or cookies. Script blocks and file directives are rejected. Redirects are shown as responses.
- Use GET, HEAD, POST, PUT, PATCH, DELETE or OPTIONS with an absolute HTTP(S) URL. Separate headers and the UTF-8 body with a blank line. Values are substituted as text.
- The panel handles one request at a time, including live SSE updates. **Cancel** stops the client. The response panel's send button rechecks the original or unchanged draft and uses the current environment. The draft shows referenced variables and updates their values when you switch environments. **HTTP request** shows the resolved text and mappings captured at send time. Select **Template** to inspect the original placeholders. The decoded body limit is 16 MiB.

## Good to know

- Use one enabled request per top-level `http` or `rest` block. Start and end with exactly three backticks at column one. Rich-text support requires a version of VS Code that offers the built-in Markdown Editor.
- Drafts live in memory per block. Closing the document, changing the source block or moving it to another line clears the draft. If a link expires, run **Markdown: Refresh Preview**.
- The user setting `markdownHttpRunner.confirmRequests` defaults to `never`. Sending and resending are immediate. Choose `always` to confirm every request or `nonReadOnly` to confirm all methods except GET, HEAD and OPTIONS.
- The UI follows VS Code’s display language across 15 locales.

<details>
<summary>Development and compatibility</summary>

Run `npm run stress` for 10,000 sequential requests against a local server. Use `npm run stress -- 10000 3` to set the count and pause in milliseconds. The test prints post-GC heap, RSS and socket counts every 1,000 requests.

Use Node.js 24 and npm. Run `npm ci`, `npm test` and `npm run package`. Packaging runs esbuild automatically. For local development, run `npm run build` before launching the Extension Development Host.

</details>

[MIT license](https://github.com/ragdollcb/markdown-http-runner/blob/main/LICENSE) · [Releases](https://github.com/ragdollcb/markdown-http-runner/releases) · [Source code](https://github.com/ragdollcb/markdown-http-runner)
