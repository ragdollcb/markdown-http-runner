# Markdown HTTP Runner

Run HTTP requests from VS Code’s built-in Markdown (.md) preview. Test a REST API during a demo, change a parameter and send again without editing your docs.

[简体中文](https://github.com/ragdollcb/markdown-http-runner/blob/main/README.zh-CN.md) · [Report an issue](https://github.com/ragdollcb/markdown-http-runner/issues)

![Markdown preview above the HTTP Requests panel with a modified JSON query](assets/editor.png)

- **Send Request** above a code block runs the original example.
- **Edit** opens the HTTP Requests panel. Change the method, URL, headers or body. Press Ctrl+Enter (Cmd+Enter on macOS) or click **Send Request** in the panel to run the draft. **Reset** restores the example.
- **Environment** opens the [httpYac](https://marketplace.visualstudio.com/items?itemName=anweber.vscode-httpyac) picker for this document. The toolbar shows selected names.

Each block has its own in-memory draft. Closing the document, moving the block to another line or changing the original block clears its draft. Requests use httpYac’s variables, scripts and response viewer.

## Install

```sh
code --install-extension monstercat.markdown-http-runner
```

The extension follows VS Code’s display language. English, Simplified and Traditional Chinese, Japanese, Korean, German, French, Spanish, Italian, Brazilian Portuguese, Russian, Turkish, Polish, Czech and Hungarian are supported. The httpYac picker uses its own labels.

## Try it

1. Install the extension and its httpYac dependency in VS Code 1.90 or later. Open a local Markdown file in a trusted workspace.
2. Put the following block in your document. Replace the URL with your own health endpoint.

```http
GET http://127.0.0.1:8000/health
Accept: application/json
```

3. Open **Markdown: Open Preview** with `Ctrl+Shift+V` on Windows and Linux or `Cmd+Shift+V` on macOS.
4. Click **Send Request** above the block. If VS Code prompts you to open an extension link, check that the target is `monstercat.markdown-http-runner`.

The response appears in your configured httpYac view. The source editor can stay closed. This extension targets the built-in preview. Markdown Editor and separate third-party preview engines use different renderers.

![Send a GET from the Markdown preview and see the JSON response in httpYac](assets/response.png)

## Reuse an environment

For `GET {{base_url}}/health`, put this in a local `http-client.private.env.json` next to the Markdown file. Click **Environment** in the preview and choose `local`.

```json
{ "local": { "base_url": "http://127.0.0.1:8000" } }
```

Keep private environment files out of version control. See [httpYac environments](https://httpyac.github.io/guide/environments.html).

## Sending rules

- Use one enabled HTTP request per top-level block. Start at column one with exactly three backticks and the language `http` or `rest`. Close with three backticks.
- Requests run only on click. Review scripts and the selected environment before sending. Even a GET can run scripts.
- The user setting `markdownHttpRunner.confirmRequests` accepts `nonReadOnly` (default, confirms every method except GET, HEAD and OPTIONS), `always` or `never`.
- Repeated clicks on a pending request are ignored. Changed blocks require a fresh preview. Run **Markdown: Refresh Preview** if a link has expired.
- The extension delegates to httpYac's document store and send command. Tested with httpYac 6.16.7 on Windows. Internal API changes may require an update.

## Development

Use Node.js 24 and npm. Run `npm ci`, `npm test` and `npm run package` to build the VSIX. Run **Extensions: Install from VSIX** to test it. Disable the old local prototype if it also adds a send button.

[MIT](https://github.com/ragdollcb/markdown-http-runner/blob/main/LICENSE) · Copyright 2026 ragdollcb
