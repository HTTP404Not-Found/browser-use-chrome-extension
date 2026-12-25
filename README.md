# Browser Use — AI agent in your Chrome sidebar

A Chrome extension that puts an AI agent (à la Perplexity Comet) inside
Chrome. It can chat with you about the current page, summarize it,
translate it — and in **Agent** mode it can drive the browser for you:
clicking links, filling forms, navigating, scraping, even typing into
terminals and code editors.

Works with any OpenAI-compatible API endpoint (OpenAI, DeepSeek,
OpenRouter, vLLM, Ollama, …).

**Current version:** 0.5.6. See [CHANGELOG.md](./CHANGELOG.md),
[architecture.md](./architecture.md) and [test-report.md](./test-report.md).

繁體中文、簡體中文與英文可在側欄右上方切換。更新後請重新載入
`src/`，並重整既有網頁。第一次使用請先打開設定，輸入 API 根網址與金鑰，
選擇探索到的模型或填入模型 ID，再按「儲存並啟用」。本機回環服務可不填金鑰。
「歷史」可以搜尋與恢復對話；「記憶」可關閉擷取或刪除筆記；「續作」只會在確認後重新開始。

### 網頁懸浮球（不需要開右側欄）

更新外掛並重新整理網頁。一般 HTTP/HTTPS 網站預設顯示懸浮球，可拖曳吸附左右邊緣。按一下直接展開完整介面，再按一次或按右上角「−」收合，原分頁保留草稿。不同分頁分開使用，重新整理或離開網頁後未送出的草稿不保證保留。可在設定中即時開關。瀏覽器內部頁、受限制網站或不允許外掛存取的網頁不適用。

### 整個側欄懸浮與代理游標

點側欄頂部「＋」右邊的小視窗按鈕即可懸浮整個主介面。點同一按鈕、按原側欄的「收回側欄」或關閉浮窗都可收回。原側欄必須保持開啟。設定頁仍由齒輪另開。代理任務的「游標」預設開啟，點選可停用，選擇保存在本機。更新外掛後需重新整理已開啟的網頁。

### 改寫提示詞

按改寫介面右上角的「懸浮」切出小窗。支援時使用文件子母畫面，否則改開一般視窗（未置頂）。按「收回」或關閉小窗可返回側欄。請保持原側欄開啟；只能在原分頁套用。

在一般對話或代理任務輸入草稿，按「改寫提示詞」。外掛會用目前設定的模型改寫內容，不會執行草稿、傳送網頁或另附圖片。可檢閱完整結果、選擇推薦版或精簡版、再編輯、複製、套用及復原。需要修訂時把上一版與新增要求一起放入輸入框。模型可能誤解限制，送出前請核對。改寫屬一次模型請求，可能依供應商方案計費。

### Chat skills

Import a trusted SKILL.md file or create one under Skills. For example:

```markdown
---
name: brief
description: 摘要文章及列出待辦
keywords: [摘要, summarize]
---
先用一句話說明重點，再列出有明確依據的待辦事項。
```

Select one or more skills, type `/skill brief` before a question, or let
the metadata matcher choose. Skills are text instructions, not executable plugins.

## Features

- **Side-panel chat** with streaming responses.
- **Automatic page context** — the model sees URL, title and readable
  text of the current page; toggle it off when you don't want it.
- **Agent mode** for high-level tasks like *"Find the cheapest iPhone on
  Amazon and add it to my cart"* — the agent plans, clicks, types,
  scrolls, observes, repeats until done.
- **Real keyboard input** via the Chrome DevTools Protocol, so the
  agent can drive terminals (xterm.js, term.js/tty.js), code editors
  (CodeMirror, Monaco) and canvas-based widgets that ignore synthetic
  events. Typed text is verified before `Enter` is pressed.
- **Frame-aware actions** — content that lives in an `<iframe>` (LMS
  lab consoles, embedded editors, OAuth flows) is first-class. The
  agent lists the real Chrome frame tree, switches focus with a probed
  `frameId`, and every observation is stamped with the frame that
  served it.
- **Quick actions**: summarize, extract facts, translate, ELI5.
- **Right-click** any selected text → "Ask Browser Use about this".
- **Multi-tab** (`browser_tabs`, `browser_new_tab`, `browser_switch_tab`)
  and **asking the user clarifying questions** mid-task
  (`browser_ask_user`).
- **Multimodal** — with a vision model, attach, paste or drop images (or a
  screenshot of the page) in the side panel, and the agent can take
  screenshots with `browser_screenshot` and click what it sees with
  `browser_click_at`.
- **Configurable** — any OpenAI-compatible endpoint, a context window of up
  to 1M tokens, and a configurable agent step budget.

## Install (unpacked, dev mode)

1. Clone or copy this folder.
2. Open Chrome → `chrome://extensions/`.
3. Toggle **Developer mode** on (top right).
4. Click **Load unpacked** → choose the `src/` folder inside this
   project.
5. The Browser Use icon appears in your toolbar. Click it to open the
   side panel.
6. Click the ⚙ button (or the extension's "Options" link) and set your
   API key, base URL and model.

## Use

### Chat tab

Type a question in the composer. The current page content is
automatically attached as context (toggle the "Include page" checkbox
off if you don't want that). The chips below the message list are
one-click summarises, translations, ELI5, key facts.

### Agent tab

Describe a goal in plain language. The agent will:

1. Open the current page (or navigate somewhere new).
2. Take a numbered snapshot of all interactive elements.
3. Decide what to click/type/navigate next.
4. Repeat until the task is done, then call `browser_done` with a final
   answer.

You can press **Stop** at any time. If the agent asks you a clarifying
question (via `browser_ask_user`), the composer switches to answer mode.

### Right-click

Select any text on any page → right-click → **Ask Browser Use about
"%s"**. This opens the side panel with the selection pre-filled.

## API compatibility

Any OpenAI-compatible endpoint that supports `POST /chat/completions`
with:

- Server-sent events streaming (`stream: true`).
- Function calling / tool use (for Agent mode).

No provider, API root or model is preselected. Discovery calls `GET /models`.
Use HTTPS except on loopback. The optional connection test sends a short
completion request and may cost money with a paid provider.

## Project layout

```
src/
├── manifest.json              MV3 manifest
├── background.js              service worker (chat + agent orchestrator)
├── content/
│   └── extractor.js           page reading + DOM actions
├── lib/
│   ├── llm.js                 OpenAI-compatible streaming client
│   ├── tools.js               browser action definitions (function-calling format)
│   └── prompts.js             system prompts
├── sidepanel/
│   ├── index.html
│   ├── sidepanel.css
│   └── sidepanel.js           side panel UI + streaming renderer
├── options/
│   ├── options.html
│   ├── options.css
│   └── options.js              settings page
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## How browser automation works

The agent doesn't use the heavyweight `chrome.debugger` API for
**reading**. It runs DOM-level interactions through a content script:

1. `browser_snapshot` injects `data-bu-ref="N"` attributes on every
   visible interactive element and returns a numbered list.
2. `browser_click`, `browser_type`, etc. look up `[data-bu-ref="N"]` and
   dispatch real DOM events.
3. `browser_navigate` uses `chrome.tabs.update`. `browser_new_tab` /
   `browser_switch_tab` manage tabs.
4. `browser_send_keys` / `browser_press_key` attach the DevTools
   debugger to the focus tab and use `Input.dispatchKeyEvent` so
   terminals and editors receive trusted keystrokes. The extension
   shows Chrome's "being debugged" banner on the affected tab while
   attached.

This keeps the extension lightweight and avoids the user-facing "attach
debugger" prompt for ordinary page interactions, while still being able
to drive widgets that ignore synthetic events.

## Security note

Provider keys are encrypted using AES-GCM with a non-exportable CryptoKey in
the extension's IndexedDB. This does not protect a compromised extension or
an unlocked profile. History, skills, checkpoints and notes are local text,
not an encrypted vault. Do not attach secrets. Relevant notes, selected skills
and included page text go to the active provider. Turning off page context does
not revoke Agent tools. Keep sensitive tabs out of automation windows.

## Limitations

- Doesn't handle `chrome://`, `chrome-extension://`, or the Chrome Web
  Store (you can't inject a content script there).
- Some sites use Shadow DOM or virtualized lists that aren't fully
  visible to the snapshot helper.
- Login walls and 2FA need `browser_ask_user` (the agent will prompt
  you when needed).
- Without a vision model the agent reads the DOM, not pixels. Canvas-rendered
  xterm.js terminals cannot be read from the DOM, and `browser_read_terminal`
  says so instead of letting the agent burn steps guessing selectors. With a
  vision model it can read them through `browser_screenshot`.
- Screenshots of a tab that is not showing in its window go through the
  DevTools protocol and can fail while Chrome is not painting that tab.

## License

MIT. Use at your own risk — browser automation can do destructive
things if you give the agent the wrong task.
