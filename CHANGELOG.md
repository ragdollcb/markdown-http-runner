# Changelog

## 0.3.6 · 2026-12-16

- Add optional URL and JSON variable escaping, draft warnings and a one-click fix.
- Fill another draft from JSON values, copy paths and compare against pinned responses.
- Check required fields and types against Markdown response tables.
- Inspect SSE events, merged text and approximate first text timing.

## 0.3.5

- Highlight editable HTTP drafts and suggest variable names and matching values as you type.
- Pin completed responses in separate tabs. Fill missing variables in one form and optionally save them to the private environment.
- Hover over parameters for documentation, click to edit a draft, and choose common HTTP header values or custom presets.
- Manage each variable as an ordered list in Parameters. Index 0 supplies the default, with numbered alternatives for drafts.

## 0.3.2

- Automatically select the first environment in file order, skipping `$shared`.

- Choose parameter presets from environment files and Markdown tables, or save variables and presets through Parameters.

- Switch between a request and its draft inside the existing preview without reloading the Markdown document.

- Edit resolved requests inline in Markdown preview, highlight HTTP syntax and show field descriptions beside requests and JSON responses.
- Reserve response layout while loading and size new two-column layouts to leave 66% for the document.

## 0.3.1

- Send immediately by default. Localize confirmation options, navigation hints, clipboard feedback and common connection errors.

- Attach request actions to the Markdown code block, show the HTTP method on the send button and let users filter environments by variable name.

- Add binary detection, paged responses, JSON folding, cross-page search and connection, TTFB and download timings.
- Show live draft mappings and resolved requests at send time. Optionally mask common credentials, copy a POSIX cURL command and clear temporary data across documents.

- Release environment selections on document close, read private variables on demand and batch streaming updates to reduce memory use.

- Send and edit Markdown requests from source CodeLens actions and the HTTP Requests picker in the built-in rich-text editor.
- Share environment selection and drafts across open editors. Load Undici only when sending a request.

## 0.3.0

- Bundle an Undici 7 client with persistent connections. VS Code 1.98 or later is required.
- Select JSON environments per document and run original requests and drafts without httpYac.
- Reuse a response panel with JSON formatting, headers, elapsed time, streaming SSE, cancellation and resend.
- Migration: httpYac scripts, file directives and extension-specific settings are not supported. Review the README before upgrading.

## 0.2.0

- Switch httpYac environments from Markdown previews.
- Edit and send temporary requests in the HTTP Requests panel.
- Hide duplicate buttons from the legacy local extension and support fences on the first line.
- Localize the UI and settings in 15 languages and improve Marketplace search metadata.

## 0.1.0

- Send HTTP requests from built-in Markdown previews through httpYac.
- Reuse per-document environments and the configured response viewer.
- Add confirmation preferences, stale request checks and duplicate click protection.
- Provide English and Simplified Chinese messages.
