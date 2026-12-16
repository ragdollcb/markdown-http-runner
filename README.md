# Markdown HTTP Runner

[![Marketplace version](https://vsmarketplacebadges.dev/version/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner)
[![Marketplace installs](https://vsmarketplacebadges.dev/installs/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner)
[![Marketplace rating](https://vsmarketplacebadges.dev/rating/monstercat.markdown-http-runner.svg)](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner&ssr=false#review-details)
[![GitHub stars](https://img.shields.io/github/stars/ragdollcb/markdown-http-runner?style=flat)](https://github.com/ragdollcb/markdown-http-runner/stargazers)
[![Release workflow](https://img.shields.io/github/actions/workflow/status/ragdollcb/markdown-http-runner/publish.yml?label=release)](https://github.com/ragdollcb/markdown-http-runner/actions/workflows/publish.yml)

**Run HTTP requests in VS Code’s Text Editor, Markdown Preview and Markdown Editor.** Try a preset, compare two responses and check the result against the Markdown table. Your examples stay intact.

[Install from Marketplace](https://marketplace.visualstudio.com/items?itemName=monstercat.markdown-http-runner) · [简体中文](https://github.com/ragdollcb/markdown-http-runner/blob/main/README.zh-CN.md) · [Report an issue](https://github.com/ragdollcb/markdown-http-runner/issues)

![Pin Paris results, choose Tokyo in the inline draft, compare both responses and exit to the original Paris example](assets/demo.gif)

**New in 0.3.6** · [Reuse a JSON value and compare results](#work-with-a-response) · [Escape variables](#escape-variable-values) · [Inspect SSE events](#streaming-responses)

## Where to find your requests

- **Text Editor** shows actions above each HTTP block using CodeLens.
- **Markdown Preview** shows buttons above each HTTP block.
- **Markdown Editor** (rich text) has an **HTTP Requests** list in the top-right editor toolbar. Search by URL or line number, press Enter to send the original, click the pencil to edit, or use the gear to select environments.

The list is also available in the other two editors, including when CodeLens is disabled. Run **Markdown HTTP Runner: HTTP Requests** from the Command Palette. All three use the same drafts and environment selection for the open document.

| Action | What happens |
| --- | --- |
| **Send Request** | Runs the original example. A reusable response panel shows status, elapsed time, decoded bytes, formatted JSON, headers and the request template. |
| **Edit** | Edit resolved values directly in the preview code block. Use **Send draft** to test, **Exit** to keep the draft in memory and return to the example, or **Reset** to undo edits. Source and rich-text editors use the bottom panel with Ctrl+Enter or Cmd+Enter. |
| **Environment** | Selects one or more environments for this document. The toolbar shows the selected names. |
| **Presets ▾** | [Switch parameter values](#parameter-presets). Choose a value with ▾. Use **Parameters** to save variables and presets. |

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
| Parameter | Type | Options | Description |
| --- | --- | --- | --- |
| city | string | Paris, Tokyo | City |

```http
POST http://127.0.0.1:8000/search
Content-Type: application/json

{"city": "Paris"}
```

### Response fields

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| city | string | yes | Selected city |
| results | array | yes | Places to visit |
````

**3. Open the built-in Markdown preview** with `Ctrl+Shift+V` (`Cmd+Shift+V` on macOS). Click **Send Request** to send the POST. If VS Code asks to open an extension link, check that it targets `monstercat.markdown-http-runner`.

**4. Pin the Paris result** with 📌. Both fields should pass validation. In Markdown Preview, choose **Edit → city · Paris ▾ → Tokyo**, then **Send draft**.

**5. Select Compare** in the Tokyo response. Look for `$.city` and `$.results[0]` to see Paris become Tokyo and the Louvre become Tokyo Tower. **Exit** returns to the original Paris example. The recording uses a local environment for the same URL.

## Parameter presets

**Try it without a configuration file.** Copy both the table and the HTTP block from the example above. Choose **Edit → city · Paris ▾ → Tokyo**. The body changes to `{"city": "Tokyo"}`. Choose **Send draft** to send or **Reset** to restore the original value.

### Read options from Markdown

Place the parameter table near its request. Use **Options**, **Enum**, **Allowed values**, **Choices**, **可选值** or **枚举值** as the column heading. Separate values with commas, semicolons or `<br>`. Use a JSON array in the environment file for sentences containing commas. For a missing parameter, click its hint to insert it before choosing a value.

### Read options from environment files

Merge the following example into `http-client.env.json` alongside your document, refresh the preview and select `local`. The request below works with the local example server above.


```json
{
  "local": {
    "base_url": "http://127.0.0.1:8000",
    "username": ["demo", "guest"],
    "$presets": {
      "city": ["Paris", "Tokyo"],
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

Use parameter names, variable names or nested paths. Qualify names with `query.page`, `header.Content-Type` or `body.user.role` to distinguish similar fields. Query values are URL encoded. JSON strings, numbers and booleans retain their types.

A variable can be an array such as `"username": ["demo", "guest", "alice"]`. **Index 0 is the default** for the original request. Click `{{username}}` to choose another value for the draft, or press Alt+digit while the picker is open. An empty array is treated as a missing variable.

### Inspect and choose values

Hover over a parameter name or value to see its type, required marker and description. Click to open the draft picker. Use ↑ and ↓ to choose, Enter to apply and Esc to dismiss. Click in the draft to position the cursor. Click a ▾ chip to browse choices. Common choices for `Content-Type`, `Accept` and `Cache-Control` supplement configured and documented choices. Changing a header leaves the body format unchanged.

### Draft highlighting and completion

Inline drafts and the bottom editor highlight HTTP methods, variables, parameters and JSON. Type `{{us` to complete a variable name or try `app` in a Content-Type value. Prefix matching ignores case and shows up to eight choices in configuration order.

Press Ctrl+Space for suggestions, ↑ / ↓ to navigate, Tab or Enter to accept and Esc to dismiss. Suggestions pause during IME composition and are disabled when masking is enabled. Drafts over 32,768 UTF-16 code units use plain text editing without highlighting or completion.

### Save variables and presets

1. Click **Parameters** to search the unified list. Use **Add preset** or paste multiple lines. Click **↑** to move an item to index 0 or **×** to remove it. Press Enter or click **Save** to write the list.
2. Each field shows the destination file. Saving updates only that field. Existing keys update in their own JSON file, with the private file taking precedence. New keys go to `http-client.private.env.json` next to the active configuration or, if none exists, alongside the Markdown file. Keep private files out of version control.
3. With multiple environments selected, changes go to the last one. With none selected they go to `$shared`. Changing an inherited list saves an override in the current environment. Variables are saved as arrays. Legacy scalar values come first, followed by matching `$presets` choices. A saved array takes precedence. Literal request fields still use `$presets` and retain the original value until edited. Markdown choices stay read-only.

Selecting a value with **▾** or choosing **Apply** only changes the draft. Saved settings survive **Clear temporary data**. Masking hides preset controls.

## Work with a response

- **Fill draft**. Click a JSON value such as a session ID and choose a placeholder in another request in the same document. Matching names appear first. Only that occurrence changes. Nothing is sent or written to Markdown or your environment. Switching environments restores the draft from before the insertion, so keep any edits you want first. Masking disables insertion.
- **Compare**. Pin a response, send another request and select Compare. The diff uses field paths, ignores object key order and compares array entries by index. Both responses must use the same masking mode. Comparing never resends requests.
- **Validation**. Add a nearby Response fields table with Field, Type, Required and Description columns. Paths such as `data.items[].id` work. Click the summary to inspect missing required fields and type mismatches. Unknown types, absent optional fields and children of empty arrays are skipped.

These tools work on complete JSON objects and arrays. Responses exceeding 65,536 UTF-16 code units, 4,096 nodes, 80 levels or the path budget, and responses with duplicate keys, remain available as raw text without analysis.

### Escape variable values

`{{name}}` still inserts the raw value. Use `{{name|url}}` for a query value and `{{name|json}}` inside a quoted JSON string. For example, the query value `a&b` becomes `a%26b`. Avoid encoding an already encoded value twice.

```http
POST {{base_url}}/search?q={{q|url}}
Content-Type: application/json

{"text":"{{text|json}}"}
```

In a draft, select **Escape variables** to fix detected risks together. The editor also flags malformed small JSON bodies. These hints do not block sending.

### Streaming responses

For `text/event-stream`, switch between the raw body, events and merged text. Merging recognizes plain text and common fields such as `choices[0].delta.content`, `answer` and `text`. First event and first text times are estimates based on received chunks. Event and text previews each stop at 524,288 UTF-16 code units. Return to Body to see the original data.

## Switch environments

Replace the URL with `{{base_url}}/search`. Add a local `http-client.private.env.json` next to the Markdown file and keep it out of version control.

```json
{ "local": { "base_url": "http://127.0.0.1:8000" } }
```

When you open a document, the first environment in file order is selected automatically, skipping `$shared`. Click **Environment** to switch or clear all selections to use shared variables only. Your choice lasts until you close the document or clear temporary data.

The extension looks for the nearest directory containing `http-client.env.json` or `http-client.private.env.json`, starting beside the document and stopping at the workspace root. Private values override public ones within the same environment. Selected environments override `$shared` in picker order. Use `{{name}}` in URLs, headers and bodies. Closing the document clears its environment selection.

Untouched placeholders follow environment changes. Edited values stay literal. Drafts retain placeholders when masking is enabled.

### Pin responses and fill missing variables

- Click **📌** on a completed response to keep its request and result in their own tab. The next send uses a separate tab. Click again to unpin or close the tab to free memory. Up to five responses can be pinned. Clearing temporary data or changing masking closes these panels.
- Missing variables appear together before the request is sent. **Send once** keeps the file untouched. **Save and send** writes the values together to the indicated private environment file. Resending reads the environment again.

### Parameter hints

In trusted workspaces the built-in preview prepares drafts so **Edit** and **Exit** switch only the current block. With masking off, referenced environment values are loaded into the preview ahead of time. Refresh the preview after editing environment files. The bottom panel remains available when preview scripts are unavailable or an environment file exceeds 256 KiB.

Use nearby Markdown tables under Request parameters and Response fields headings. Common English and Chinese column names for field, type, required, description, example and location are recognized. Click a field to find it or insert a query parameter, header or top-level JSON property. Check example values before sending. Expand **Request fields** above the color-coded HTTP block to see types and descriptions. Small JSON responses show descriptions inline without changing the copied JSON. Open **Response fields** for the complete list. When starting from one editor group, a new response pane uses about one third of the width. Custom tables and nested schemas may require manual editing.

### Data retention

Choose **Clear temporary data** in the response panel or run **Markdown HTTP Runner: Clear temporary data**. This cancels the current request, closes the response panel, releases connections and clears drafts and environment selections for all documents in this window. Source files, environment files and the system clipboard are untouched. Use **Clear** to discard only the current response.

### Response panel

- Masking is off by default. Drafts, request details, responses and copies can contain credentials. For demos, enable `markdownHttpRunner.maskSensitive` in user settings and resend to mask common fields such as Authorization, Cookie, token, password and API keys. Matching depends on field names. Free text and custom fields can still contain sensitive values. Source documents, Markdown previews and editable drafts retain their original text.
- **Copy as cURL** builds a POSIX shell command from the resolved request. Replace masked values (`***`) before running it.
- Click a triangle to fold a JSON object or array. Large responses use pages of about 65,536 UTF-16 code units. Large or complex JSON falls back to plain text. Press `Ctrl+F` or `⌘F` to search the entire active tab, `Enter` or `Shift+Enter` to navigate, and `Esc` to exit. Copy includes all pages.
- Binary responses show the media type and byte count. Connect shows new connection setup time or reuse. TTFB approximates the time from starting the request to receiving response headers, including connection setup. Download covers body reading and decompression after headers arrive.

The extension reads environment files on demand without keeping a long-lived variable cache. It does not automatically save request history or write response files. Closing the source document clears its drafts and environment selection. Each response tab keeps its request and response available while hidden. Select **Clear** or close the tab to release its contents. New requests replace only unpinned responses. Closing the panel also cancels an active request.

## Upgrading from 0.3.2

Your environment files still work. In **Parameters**, the first value (index 0) is the default. Selecting another value changes only the draft. Missing variables now appear together in the response panel. Choose **Send once** to avoid saving them.

## Moving from 0.2

- Requests now run directly through Undici. Review the destination before sending. The extension does not inherit httpYac settings, scripts, proxy configuration or cookies. Script blocks and file directives are rejected. Redirects are shown as responses.
- Use GET, HEAD, POST, PUT, PATCH, DELETE or OPTIONS with an absolute HTTP(S) URL. Separate headers and the UTF-8 body with a blank line. Values are substituted as text unless you use an [escape filter](#escape-variable-values).
- The panel handles one request at a time, including live SSE updates. **Cancel** stops the client. The response panel's send button rechecks the original or unchanged draft and uses the current environment. **HTTP request** shows the resolved text captured at send time. Select **Template** to inspect the original placeholders. The decoded body limit is 16 MiB.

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
