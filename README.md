# Markdown HTTP Runner

Send a request directly from the built-in VS Code Markdown preview. Each supported code block gets a **▶ Send Request** link. [httpYac](https://marketplace.visualstudio.com/items?itemName=anweber.vscode-httpyac) resolves variables, runs request scripts and displays the response.

[简体中文](https://github.com/ragdollcb/markdown-http-runner/blob/main/README.zh-CN.md) · [Report an issue](https://github.com/ragdollcb/markdown-http-runner/issues)

![Send a GET from the Markdown preview and see the JSON response in httpYac](assets/response.png)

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

![Markdown source beside the rendered preview with a Send Request button for each HTTP block](assets/preview.png)

## Reuse an environment

For `GET {{base_url}}/health`, put this in a local `http-client.private.env.json` next to the Markdown file and run **httpYac: Select Environment** from the source editor. Choose `local`.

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
