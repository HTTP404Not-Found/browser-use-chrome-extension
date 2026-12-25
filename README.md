# Browser Use

**English** · [繁體中文](./README.zh-TW.md) · [Release v0.5.6](https://github.com/HTTP404Not-Found/browser-use-chrome-extension/releases/tag/v0.5.6) · [Download ZIP](https://github.com/HTTP404Not-Found/browser-use-chrome-extension/releases/download/v0.5.6/Browser-Use-v0.5.6.zip)

Chat about the page you are reading or ask an AI agent to work across tabs. Open the floating button on a website, use the Chrome side panel, or pop the panel out into a separate window. Bring your own OpenAI-compatible model.

## Install

1. [Download Browser-Use-v0.5.6.zip](https://github.com/HTTP404Not-Found/browser-use-chrome-extension/releases/download/v0.5.6/Browser-Use-v0.5.6.zip) and extract it to a permanent folder. You can also clone this repository.
2. In Chrome 116 or later, open `chrome://extensions/` and enable **Developer mode**.
3. Choose **Load unpacked** and select the **`src/` folder containing `manifest.json`**. Do not select the ZIP or the repository root.
4. Refresh any open websites. Click the floating button on a standard HTTP or HTTPS page, or click the extension icon to open the side panel.

**Updating an existing installation:** Update the files in the same location, click **Reload** on the extension card, then refresh open pages. Do not uninstall first. If the panel and background versions disagree, reload the extension rather than entering the key again.

## Connect a model

1. Open **Settings**, enter the API base URL, then enter the key. Verify the URL before entering a key: discovery sends a request to `GET /models`. Use the API root, not the full endpoint.
2. Pick a model from the list or enter its ID manually. Click **Test connection**, then **Save and activate**. The test sends a small request and may incur charges.
3. Set the model's actual context window and enable vision only if supported. No provider or model is preselected. Switch between English, Traditional Chinese and Simplified Chinese in the interface.

Use HTTPS for remote providers. A local loopback service such as `http://localhost:11434/v1` may use HTTP without a key. Chat requires streaming `POST /chat/completions`; Agent tasks also require structured tool calls. Local servers and model weights are not included.

## Choose how to work

| Feature | How to use it |
| --- | --- |
| Floating button | Drag it to either edge. Click to open the full interface without the sidebar. Click again or use the minus button to collapse. Each tab keeps its own conversation. Disable the button in Settings. |
| Floating panel | In the sidebar, click the window icon beside **+**. Keep the original sidebar open. Where Document Picture-in-Picture is unavailable, a regular window opens instead. |
| Chat | Summarize, translate, ask about selected text, attach UTF-8 files or images, edit messages, copy code and regenerate answers. Turn off **Include page** to omit automatic page text. |
| Agent | Navigate tabs and frames, click, type, scroll and work with web editors or terminals. A visual cursor marks actions without moving your physical pointer. Use **Stop** to interrupt. |
| Rewrite | Enter a draft, click **Rewrite**, and review the full, recommended or compact version. Applying it updates the draft without sending it. The built-in refiner targets Traditional Chinese. |
| History and memory | Search, categorize and restore conversations. Review, edit, delete or disable automatic notes. Long contexts are compacted at a configurable threshold. |
| Resume and usage | Check the page before manually resuming a saved task. Usage is estimated when the provider omits token counts. Enter prices per million tokens to estimate cost. |

## Use skills in Chat

Create a skill under **Skills** or import a trusted `SKILL.md` file. Select multiple skills, type `/skill brief` before a question, or let matching keywords load the relevant instructions. Skills are prompt text, not executable plugins.

```markdown
---
name: brief
description: Summarize an article and identify action items
keywords: [summarize, summary]
---
Start with one sentence. List only action items supported by the article.
```

## Privacy and limits

- **Data sent to the model:** The active provider receives the request, selected skills, relevant notes and any included page text or attachments. Disabling automatic page context does not disable Agent tools.
- **Local storage:** Provider keys use AES-GCM with a non-exportable key in IndexedDB. This does not protect a compromised profile. History, skills, notes and checkpoints are local text, not an encrypted vault.
- **Browser access:** Site access and debugger permissions support page reading, keyboard input and screenshots. Keep sensitive tabs out of automation windows. Review actions before resuming; external changes may already have taken effect.
- **Compatibility:** Browser-internal pages, the Chrome Web Store and restricted sites may block the launcher. Some embedded frames, virtualized elements and canvas content may not be readable. Unsaved drafts may be lost on navigation.

## Development

There is no build step. Edit `src/`, reload the extension and refresh the page. Run `node --test tests/*.test.mjs` for module tests. Browser and live-model tests require separate dependencies; see the [test report](./test-report.md).

[Changelog](./CHANGELOG.md) · [Architecture](./architecture.md) · [Independent review](./review-report.md) · [MIT license](./LICENSE)

Release tags now use `v` followed by the manifest version. Historical tags v1.0 through v4.0 retain their original names.
