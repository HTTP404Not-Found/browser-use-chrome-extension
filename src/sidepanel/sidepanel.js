// sidepanel/sidepanel.js
// Wires up the chat and agent views. Communicates with the background SW via
// a long-lived port (chrome.runtime.connect) so we can render streamed tokens
// and live agent events.
//
// Runs are per tab. The panel shows the chat thread of the tab the user is
// looking at, and the agent run started from (or driving) that tab. Events
// from runs in other tabs are ignored here; switching to such a tab loads and
// replays that run's log from the background, so an agent busy in one tab
// never blocks chatting or starting another task in a different tab.

import { getLlmConfig, pageContextChars } from '../lib/llm.js';
import { dataUrlToBlob, encodeScaled } from '../lib/images.js';
import { initI18n, t } from '../lib/i18n.js';
import { renderMarkdown } from './extras.js';
import { selectedSkills } from './skills.js';
import { mount } from './integration.js';
import { installRefiner } from './refiner.js';
import { installPanelFloat } from './floating.js';

// A panel embedded on a site stays bound to that page, even in background
// tabs. Only the extension's top-frame launcher can authorize its instance.
const embedded=window.top!==window;
const nonce=new URLSearchParams(location.hash.slice(1)).get('orb');
const binding=embedded ? await chrome.runtime.sendMessage({type:'orb:bind',nonce}).catch(()=>null) : null;
if(embedded && binding?.tabId==null){
  document.body.replaceChildren();
  throw new Error('Browser Use: invalid panel host');
}
async function ownerTab(){
  if(embedded) return chrome.tabs.get(binding.tabId);
  return (await chrome.tabs.query({active:true,currentWindow:true}))[0];
}

const language = document.getElementById('language');
language.value = await initI18n();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.language && changes.language.newValue !== language.value) location.reload();
});
language.setAttribute('aria-label', t('Language', '語言', '语言'));
language.addEventListener('change', async () => {
  try {
    await chrome.storage.local.set({ language: language.value });
    location.reload();
  } catch {
    language.value = document.documentElement.lang;
    onError({ message: t('Could not save language.', '無法儲存語言設定。', '无法保存语言设置。') });
  }
});

const els = {
  attachments: document.getElementById('attachments'),
  attach: document.getElementById('btn-attach'),
  shot: document.getElementById('btn-shot'),
  fileInput: document.getElementById('file-input'),
  pageContext: document.getElementById('page-context'),
  messages: document.getElementById('messages'),
  input: document.getElementById('input'),
  send: document.getElementById('send'),
  clear: document.getElementById('btn-clear'),
  settings: document.getElementById('btn-settings'),
  quickRow: document.getElementById('quick-row'),
  includePage: document.getElementById('include-page'),
  agentLog: document.getElementById('agent-log'),
  agentStatus: document.getElementById('agent-status'),
  focusBadge: document.getElementById('focus-badge'),
  focusTitle: document.querySelector('#focus-badge .focus-title'),
  focusBreadcrumb: document.getElementById('focus-breadcrumb'),
  otherRuns: document.getElementById('other-runs'),
  abort: document.getElementById('btn-abort'),
  askUserRow: document.getElementById('ask-user-row'),
  askQ: document.getElementById('ask-q'),
  askInput: document.getElementById('ask-input'),
  askSend: document.getElementById('ask-send'),
  viewChat: document.getElementById('view-chat'),
  viewAgent: document.getElementById('view-agent')
};

let currentTab = 'chat';
let currentAssistantMsg = null; // { node, content }
let currentTabId = null;        // the browser tab whose chat is shown right now
let currentAgentOwner = null;   // owner tab of the agent run shown in the Agent view
let shownRunActive = false;     // whether that agent run is still running
let myWindowId = null;          // ignore tab switches in other windows
let activeRuns = [];            // [{ ownerTabId, title, awaitingUser }]
let loadSeq = 0;
let chatRevision = 0;
let resetRevision = 0;
let streamStartedHere = false;

const noPage = t('No page', '尚未開啟網頁', '尚未打开网页');
const idle = t('Idle', '待命', '待命');
const send = t('Send', '送出', '发送');
const tabLabel = id => t('Tab ', '分頁 ', '标签页 ') + id;
const stepLabel = n => t('Step ' + n, '步驟 ' + n, '步骤 ' + n);
const imageLabel = n => t(n + (n === 1 ? ' image' : ' images'), n + ' 張圖片', n + ' 张图片');
const busyHere = t('An agent is already running here. Stop it first or use another tab.', '此分頁正在執行任務，請先停止或改用其他分頁。', '此标签页正在执行任务，请先停止或改用其他标签页。');
const busyElsewhere = id => t('Controlled by tab ' + id + '. Use another tab.', '此分頁正由分頁 ' + id + ' 控制，請改用其他分頁。', '此标签页正由标签页 ' + id + ' 控制，请改用其他标签页。');

els.pageContext.textContent = noPage;
els.askInput.placeholder = t('Your answer…', '輸入回覆…', '输入回复…');
els.askSend.textContent = send;
els.abort.textContent = t('Stop', '停止', '停止');
setAgentStatus('idle', idle);
for (const [element, title] of [
  [els.settings, t('Settings', '設定', '设置')],
  [els.clear, t('New chat', '新對話', '新对话')],
  [els.attach, t('Attach images, or paste or drop them here', '附加圖片，也可貼上或拖放', '添加图片，也可粘贴或拖放')],
  [els.shot, t('Attach a screenshot of this page', '附上此頁截圖', '添加此页截图')],
  [els.send, send]
]) {
  element.title = title;
  element.setAttribute('aria-label', title);
}
for (const [selector, label] of [
  ['[data-tab="chat"]', t('Chat', '對話', '对话')],
  ['[data-tab="agent"]', t('Agent', '代理任務', '代理任务')],
  ['.welcome strong', t('What would you like to know?', '想了解這個網頁嗎？', '想了解这个网页吗？')],
  ['.welcome span', t('Ask a question or try a shortcut below.', '輸入問題，或試試下方的快捷指令。', '输入问题，或试试下方的快捷指令。')],
  ['.agent-hint', t('Describe a task. The agent will operate your browser. You can stop it at any time.', '輸入任務後，代理會操作瀏覽器。你可以隨時按「停止」。', '输入任务后，代理会操作浏览器。你可以随时按“停止”。')],
  ['.toggle span', t('Include page', '附上網頁內容', '附上网页内容')],
  ['.kbd-hint', t('Enter to send · Shift+Enter for newline', 'Enter 送出 · Shift+Enter 換行', 'Enter 发送 · Shift+Enter 换行')]
]) document.querySelector(selector).textContent = label;

const shortcuts = [
  [t('Summarize', '摘要', '摘要'), t('Summarize this page in 5 bullet points', '請用五點摘要這個網頁。', '请用五点概括这个网页。')],
  [t('Key facts', '重點數據', '关键数据'), t('Extract the key facts and numbers mentioned', '請列出網頁中的重要事實和數據。', '请列出网页中的重要事实和数据。')],
  [t('Translate ZH', '翻成繁中', '翻成简中'), t('Translate the page to Simplified Chinese', '請將網頁翻譯成繁體中文。', '请将网页翻译成简体中文。')],
  [t('ELI5', '簡單解釋', '简单解释'), t("Explain this page like I'm five years old", '請用五歲小孩也聽得懂的方式解釋這個網頁。', '请用五岁孩子也听得懂的方式解释这个网页。')]
];
els.quickRow.querySelectorAll('.chip').forEach((chip, i) => {
  const [label, question] = shortcuts[i];
  chip.textContent = label;
  chip.dataset.q = chip.title = question;
});

chrome.windows?.getCurrent?.()
  .then((w) => { myWindowId = w?.id ?? null; })
  .catch(() => {});

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    btn.parentElement.querySelectorAll('.tab').forEach((b) => {
      b.classList.toggle('active', b === btn);
      b.setAttribute('aria-pressed', String(b === btn));
    });
    currentTab = btn.dataset.tab;
    els.viewChat.classList.toggle('active', currentTab === 'chat');
    els.viewAgent.classList.toggle('active', currentTab === 'agent');
    updateInputPlaceholder();
  });
});

function updateInputPlaceholder() {
  els.input.placeholder =
    currentTab === 'chat' ? t('Ask about this page…', '詢問此網頁的內容…', '询问此网页的内容…') : t('Tell the agent what to do…', '描述要執行的任務…', '描述要执行的任务…');
  els.input.setAttribute('aria-label', els.input.placeholder);
}

// ---------------------------------------------------------------------------
// Connection to background
// ---------------------------------------------------------------------------

// Keep one listener registry for the lifetime of the panel. A worker restart
// replaces only the transport; never replay a task that may already have run.
const listeners = new Set();
const liveChats = new Set();
let transport = null;
let retryTimer;
let retryDelay = 250;
let disconnected = false;
let incompatibleWorker = false;
const reloadHint = () => t(
  'The background may be outdated. Reload Browser Use in the extensions manager and reopen this panel. Keep your saved key.',
  '背景程式可能仍是舊版。請在擴充功能管理頁重新載入 Browser Use，再重開側欄。不必重填金鑰。',
  '后台程序可能仍是旧版。请在扩展管理页重新加载 Browser Use，再重新打开侧栏。无需重填密钥。');
function scheduleReconnect() {
  disconnected = true;
  clearTimeout(retryTimer);
  if (els.input.ownerDocument.hidden || !chrome.runtime?.id) return;
  retryTimer = setTimeout(connect, retryDelay);
  retryDelay = Math.min(15000, retryDelay * 2);
}
function connect() {
  if (transport) return transport;
  clearTimeout(retryTimer);
  try {
    const next = chrome.runtime.connect({ name: 'bu-stream' });
    transport = next;
    next.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (transport !== next) return;
      transport = null;
      scheduleReconnect();
    });
    next.onMessage.addListener(evt => {
      if (transport !== next) return;
      if (evt.type === 'hello-ack') {
        incompatibleWorker = evt.providerProtocol !== 2;
        retryDelay = 250;
        liveChats.clear();
        for (const id of evt.chats || []) liveChats.add(id);
        if (disconnected) {
          disconnected = false;
          syncActiveTab();
          streamStartedHere = false;
          currentAssistantMsg = null;
          if (shownRunActive && !evt.runs?.some(r => r.ownerTabId === currentAgentOwner)) {
            shownRunActive = false;
            els.abort.hidden = true;
            setAgentStatus('error', t('Interrupted', '已中斷', '已中断'));
          }
        }
      }
      if (evt.type === 'run:start' && evt.kind === 'chat') liveChats.add(evt.ownerTabId);
      if (evt.type === 'tab:closed' || (evt.type === 'chat:updated' && evt.reset)) liveChats.delete(evt.tabId);
      if (evt.runKind === 'chat' && evt.type === 'token' && !liveChats.has(evt.ownerTabId)) return;
      if (evt.type === 'run:end' && evt.kind === 'chat') liveChats.delete(evt.ownerTabId);
      for (const listener of listeners) listener(evt);
    });
    next.postMessage({ type: 'hello' });
    return next;
  } catch {
    transport = null;
    scheduleReconnect();
    return null;
  }
}
const port = {
  onMessage: { addListener: listener => listeners.add(listener) },
  postMessage(message) {
    try {
      const active = connect();
      if (!active) throw Error();
      active.postMessage(message);
      return true;
    } catch {
      transport = null;
      scheduleReconnect();
      onError({ message: t('Disconnected. Try again.', '連線中斷，請重試。', '连接中断，请重试。') });
      return false;
    }
  }
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) connect(); });

port.onMessage.addListener((evt) => {
  switch (evt.type) {
    case 'hello-ack':
    case 'runs:changed':
      activeRuns = evt.runs || [];
      renderOtherRuns();
      return;
    case 'tab:activated':
      // User switched tabs in the main browser window — reload the chat
      // thread and agent run for the newly active tab.
      if (myWindowId != null && evt.windowId != null && evt.windowId !== myWindowId) return;
      onTabActivated(evt.tabId);
      return;
    case 'tab:closed':
      // If the user closed the tab we're showing, blank the chat.
      if (evt.tabId === currentTabId) {
        ++loadSeq;
        currentTabId = null;
        refreshRefinerTab();
        renderThreadMessages([]);
        currentAssistantMsg = null;
      }
      return;
    case 'chat:updated':
      // Background pushed the new thread for the tab we care about (covers
      // local edits, regenerate, clear, and SW-restart rehydration).
      if (evt.tabId === currentTabId) {
        ++chatRevision;
        if (evt.reset) {
          ++resetRevision;
          streamStartedHere = false;
        }
        // run:end supplies the complete text for a live stream.
        if (evt.reset || !currentAssistantMsg || evt.messages.at(-1)?.role !== 'assistant') {
          renderThreadMessages(evt.messages);
        }
      }
      return;
  }

  // An agent from another tab just moved onto the tab we are showing.
  if (
    evt.type === 'agent:focus' &&
    evt.tabId === currentTabId &&
    evt.ownerTabId !== currentAgentOwner &&
    !shownRunActive
  ) {
    loadTab(currentTabId, true);
    return;
  }

  // Run events belong to the tab that started the run; errors about a request
  // this panel made (no ownerTabId) are always shown.
  if (evt.ownerTabId != null) {
    const shown = evt.runKind === 'agent' ? currentAgentOwner : currentTabId;
    if (evt.ownerTabId !== shown) return;
  }
  handleRunEvent(evt, false);
});

function handleRunEvent(evt, replay) {
  switch (evt.type) {
    case 'run:start':
      onRunStart(evt);
      break;
    case 'agent:task':
      appendAgentEntry('final', t('Task: ', '任務：', '任务：') + evt.task + (evt.imageCount ? ' (' + imageLabel(evt.imageCount) + ')' : ''));
      break;
    case 'agent:image': {
      const e = appendAgentEntry('observation', t('Screenshot ', '截圖 ', '截图 ') + evt.width + '×' + evt.height);
      if (evt.thumbnail) {
        const img = document.createElement('img');
        img.className = 'log-image';
        img.src = evt.thumbnail;
        img.alt = t('Screenshot viewed by the agent', '代理檢視的截圖', '代理查看的截图');
        e.appendChild(img);
      }
      break;
    }
    case 'token':
      onToken(evt);
      break;
    case 'reasoning':
      // Skip showing reasoning tokens (they waste space). Could be enabled later.
      break;
    case 'agent:step':
      setAgentStatus('running', stepLabel(evt.step));
      break;
    case 'agent:toolCall':
      onAgentToolCall(evt.name, evt.args);
      break;
    case 'agent:toolResult':
      onAgentToolResult(evt.name, evt.observation);
      break;
    case 'agent:focus':
      onAgentFocus(evt);
      break;
    case 'agent:awaitingUser':
      showAskUser(evt.question, !replay);
      break;
    case 'agent:userReplied':
      appendAskHistory(evt.text);
      hideAskUser();
      break;
    case 'error':
      onError(evt);
      break;
    case 'run:end':
      onRunEnd(evt);
      break;
  }
}

// chrome.tabs.onActivated doesn't fire reliably while the side panel is the
// focused surface, so we also re-sync on window focus as a fallback for the
// common case of "side panel open, click another tab".
chrome.tabs.onActivated.addListener?.((info) => {
  if (myWindowId != null && info.windowId !== myWindowId) return;
  onTabActivated(info.tabId);
});

// ---------------------------------------------------------------------------
// Page context
// ---------------------------------------------------------------------------

let selectionTabId = null;
const attachmentMarker = '[BEGIN ATTACHED FILE]';
async function refreshPageContext() {
  try {
    const tab=await ownerTab();
    if (!tab) {
      els.pageContext.textContent = noPage;
      return;
    }
    if (tab.id == null || tab.id !== currentTabId) return;
    els.pageContext.textContent = tab.title || tab.url || noPage;
    // Also pick up any pending selection from context menu
    chrome.storage.session?.get?.(['pendingSelection'], (r) => {
      const selection = r?.pendingSelection;
      if (selection?.tabId !== tab.id || tab.id !== currentTabId || els.input.value ||
          typeof selection.text !== 'string' || !selection.text.trim()) return;
      const text = selection.text.replace(/\[(BEGIN|END) ATTACHED FILE\]/gi, '［$1 ATTACHED FILE］');
      selectionTabId = tab.id;
      els.input.value = attachmentMarker + ' ' + t('Page selection', '網頁選取文字', '网页选中文字') +
        '\n' + text + '\n[END ATTACHED FILE]';
      els.input.setSelectionRange(0, 0);
      els.input.dispatchEvent(new Event('input', { bubbles: true }));
      chrome.storage.session?.remove?.(['pendingSelection']);
    });
  } catch {
    els.pageContext.textContent = noPage;
  }
}

async function getPageContext(tabId, cfg) {
  if (!els.includePage.checked) return null;
  try {
    const resp = await chrome.tabs.sendMessage(tabId, { type: 'extractContent' });
    if (!resp || !resp.ok) return null;
    const limit = pageContextChars(cfg);
    return {
      url: resp.url,
      title: resp.title,
      content: (resp.content || '').slice(0, limit)
    };
  } catch {
    return null;
  }
}

els.input.addEventListener('focus', refreshPageContext);
els.input.addEventListener('input', () => {
  if (!els.input.value) selectionTabId = null;
});

// ---------------------------------------------------------------------------
// Send / clear / settings
// ---------------------------------------------------------------------------

els.send.addEventListener('click', sendMessage);
els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendMessage();
  }
});

els.clear.addEventListener('click', () => {
  // Clear only the current tab's chat thread. A finished agent log for this
  // tab is cleared too; a running agent is left alone (use Stop).
  if (currentTabId != null) {
    if (!port.postMessage({ type: 'chat:clear', tabId: currentTabId })) return;
    liveChats.delete(currentTabId);
    ++chatRevision;
    ++resetRevision;
    streamStartedHere = false;
  }
  els.messages.innerHTML = '';
  currentAssistantMsg = null;
  if (!shownRunActive) {
    if (currentAgentOwner != null) port.postMessage({ type: 'agent:clear', ownerTabId: currentAgentOwner });
    resetAgentView();
    currentAgentOwner = currentTabId;
    renderOtherRuns();
  }
});

els.settings.addEventListener('click', async () => {
  try {
    await chrome.runtime.openOptionsPage();
  } catch {
    onError({ message: t('Could not open Settings.', '無法開啟設定頁。', '无法打开设置页。') });
  }
});

els.quickRow.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  els.input.value = selectionTabId == null ? chip.dataset.q : chip.dataset.q + '\n\n' + els.input.value;
  sendMessage();
});

els.abort.addEventListener('click', () => {
  if (currentAgentOwner != null) port.postMessage({ type: 'abort', ownerTabId: currentAgentOwner });
});

els.focusBadge.addEventListener('click', () => {
  const id = parseInt(els.focusBadge.dataset.tabId || '', 10);
  if (!isNaN(id)) chrome.tabs.update(id, { active: true });
});
els.focusBadge.style.cursor = 'pointer';
els.focusBadge.title = t("Follow the agent's tab", '前往代理操作的分頁', '前往代理操作的标签页');

els.askSend.addEventListener('click', sendAskReply);
els.askInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    sendAskReply();
  }
});

function sendAskReply() {
  const text = els.askInput.value.trim();
  if (!text || currentAgentOwner == null) return;
  // The background echoes an agent:userReplied event, which renders the reply.
  if (!port.postMessage({ type: 'agent:userReply', ownerTabId: currentAgentOwner, text })) return;
  els.askInput.value = '';
  hideAskUser();
}

function appendAskHistory(text) {
  const e = document.createElement('div');
  e.className = 'log-entry observation';
  e.innerHTML = `<div class="head">${t('Your reply', '你的回覆', '你的回复')}</div><div class="body"></div>`;
  e.querySelector('.body').textContent = text;
  els.agentLog.appendChild(e);
  els.agentLog.scrollTop = els.agentLog.scrollHeight;
}

async function sendMessage() {
  if (els.send.disabled) return;
  if (incompatibleWorker) return onError({message:reloadHint()});
  const mode = currentTab;
  const typed = els.input.value.trim();
  const images = pendingImages.map((p) => p.dataUrl);
  if (!typed && !images.length) return;

  // Snapshot the active tab id at the moment of send so the message belongs
  // to the tab the user is looking at, even if they switch mid-stream.
  const activeTab=await ownerTab();
  const tabId = activeTab?.id ?? currentTabId;
  if (tabId == null) return;
  if (selectionTabId != null && selectionTabId !== tabId) {
    onError({ message: t('Return to the source tab or clear the selection.', '請返回原分頁或清空選取內容。', '请返回原标签页或清空选中内容。') });
    return;
  }
  if (selectionTabId != null && !typed.includes(attachmentMarker)) {
    onError({ message: t('Keep the attachment marker or clear the draft.', '請保留附件標記或清空草稿。', '请保留附件标记或清空草稿。') });
    return;
  }
  if (tabId !== currentTabId) {
    currentTabId = tabId;
    await loadTab(tabId);
  }
  if (tabId !== currentTabId || mode !== currentTab) return;

  if (currentTab === 'agent' && shownRunActive) {
    appendAgentEntry(
      'error',
      currentAgentOwner === tabId
        ? busyHere
        : busyElsewhere(currentAgentOwner)
    );
    return;
  }

  let cfg;
  try {
    cfg = await getLlmConfig();
  } catch {
    onError({ message: t('Could not read provider settings. Check Settings and try again.', '無法讀取供應商設定，請檢查設定後重試。', '无法读取供应商设置，请检查设置后重试。') });
    return;
  }
  if (images.length && !cfg.supportsVision) {
    onError({
      message:
        t('Choose an image-capable model and enable vision in Settings. Your draft is still here.', '請在設定中選擇支援圖片的模型，並啟用視覺功能。草稿已保留。', '请在设置中选择支持图片的模型，并启用视觉功能。草稿已保留。')
    });
    return;
  }
  if (tabId !== currentTabId || mode !== currentTab || els.send.disabled) return;
  const text = typed || t('Please look at the attached images.', '請查看附上的圖片。', '请查看附上的图片。');

  els.send.disabled = true;
  try {
    const skillIds = mode === 'chat' ? selectedSkills() : [];
    const revision = resetRevision;
    const page = await getPageContext(tabId, cfg);
    if (tabId !== currentTabId || mode !== currentTab) return;
    if (mode === 'chat') {
      if (revision !== resetRevision) return;
      if (!port.postMessage({ type: 'chat:send', userText: text, images, page, tabId, skillIds })) return;
      ++chatRevision;
      appendMsg('user', text, images);
    } else {
      if (!port.postMessage({ type: 'agent:start', task: text, images, page, tabId })) return;
      resetAgentView();
      currentAgentOwner = tabId;
      renderOtherRuns();
    }
    if (els.input.value.trim() === typed) {
      els.input.value = '';
      els.input.dispatchEvent(new Event('input',{bubbles:true}));
      selectionTabId = null;
    }
    if (images.length) {
      pendingImages = pendingImages.filter(p => !images.includes(p.dataUrl));
      renderAttachments();
    }
  } finally {
    els.send.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Chat rendering
// ---------------------------------------------------------------------------

function appendMsg(role, text, images, imageCount) {
  const m = document.createElement('div');
  m.className = `msg ${role}`;
  if (role !== 'system' && role !== 'error') {
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = role === 'user' ? t('You', '你', '你') : 'Browser Use';
    m.appendChild(label);
  }
  const body = document.createElement('div');
  body.className = 'body';
  if (text && role === 'assistant') renderMarkdown(body, text);
  else body.textContent = text || '';
  m.appendChild(body);
  if (images && images.length) {
    const strip = document.createElement('div');
    strip.className = 'msg-images';
    for (const src of images) {
      const img = document.createElement('img');
      img.src = src;
      img.alt = t('Attached image', '附加圖片', '附加图片');
      strip.appendChild(img);
    }
    m.appendChild(strip);
  } else if (imageCount) {
    // Restored from session storage, which keeps text only.
    const note = document.createElement('div');
    note.className = 'msg-image-note';
    note.textContent = imageLabel(imageCount) + t(' (not kept after restart)', '（重新啟動後不保留）', '（重启后不保留）');
    m.appendChild(note);
  }
  els.messages.appendChild(m);
  els.messages.scrollTop = els.messages.scrollHeight;
  return body;
}

function ensureAssistantMsg() {
  if (currentAssistantMsg && currentAssistantMsg.role === 'assistant') {
    return currentAssistantMsg.node;
  }
  const node = appendMsg('assistant', '');
  currentAssistantMsg = { role: 'assistant', node, content: '' };
  return node;
}

function onRunStart(evt) {
  if (evt.kind === 'agent') {
    shownRunActive = true;
    els.abort.hidden = false;
    setAgentStatus('running', evt.resume ? t('Resuming…', '繼續執行中…', '继续执行中…') : t('Starting…', '啟動中…', '启动中…'));
    hideAskUser();
  } else {
    streamStartedHere = true;
    currentAssistantMsg = null;
  }
}

function onToken(evt) {
  if (evt.runKind === 'agent') {
    const last = els.agentLog.lastElementChild;
    if (last && last.classList.contains('streaming')) {
      last.querySelector('.body').textContent += evt.content;
    } else {
      const e = appendAgentEntry('observation', t('Progress', '執行進度', '执行进度'), evt.content);
      e.classList.add('streaming');
    }
    els.agentLog.scrollTop = els.agentLog.scrollHeight;
    return;
  }
  // After switching back mid-run the opening tokens are missing. Wait for
  // the complete chat:updated snapshot rather than showing a trailing fragment.
  if (!streamStartedHere) return;
  const node = ensureAssistantMsg();
  ++chatRevision;
  currentAssistantMsg.content += evt.content;
  node.textContent = currentAssistantMsg.content;
  els.messages.scrollTop = els.messages.scrollHeight;
}

function errorText(value) {
  const message = String(value || '');
  if (/already running in this tab/i.test(message)) return busyHere;
  const owner = message.match(/driven by the agent started from tab (\d+)/i);
  if (owner) return busyElsewhere(owner[1]);
  const steps = message.match(/hit max steps \((\d+)\)/i);
  if (steps) return t(message, '已達步驟上限（' + steps[1] + '）。請縮小任務範圍，或到設定中調高上限。', '已达步骤上限（' + steps[1] + '）。请缩小任务范围，或到设置中调高上限。');
  if (/no tab to run|needs a tabId|no tab with id/i.test(message)) return t('Open a tab first.', '請先開啟分頁。', '请先打开标签页。');
  if (/missing API key|no API key/i.test(message)) return reloadHint();
  if (/failed to fetch|networkerror/i.test(message)) return t('Check your network and endpoint.', '請檢查網路與服務網址。', '请检查网络和服务地址。');
  if (/timeout|timed out/i.test(message)) return t('Request timed out. Try again.', '請求逾時，請重試。', '请求超时，请重试。');
  const status = message.match(/^HTTP (\d{3})/i);
  if (status) {
    const code = status[1];
    if (code === '401' || code === '403') return 'HTTP ' + code + t(': Check your key and access.', '：請檢查金鑰與權限。', '：请检查密钥和权限。');
    if (code === '429') return t('Request limit reached. Try later.', '請求次數已達上限，請稍後再試。', '请求次数已达上限，请稍后再试。');
    return message;
  }
  return message || t('Request failed.', '請求失敗。', '请求失败。');
}

function onError(evt) {
  const inAgent = evt.runKind ? evt.runKind === 'agent' : currentTab === 'agent';
  if (inAgent) {
    appendAgentEntry('error', errorText(evt.message));
    if (evt.runKind === 'agent') setAgentStatus('error', t('Error', '錯誤', '错误'));
  } else {
    const m = document.createElement('div');
    m.className = 'msg error';
    m.textContent = errorText(evt.message);
    els.messages.appendChild(m);
    els.messages.scrollTop = els.messages.scrollHeight;
  }
  els.send.disabled = false;
}

function onRunEnd(evt) {
  els.send.disabled = false;
  if (evt.kind === 'agent') {
    shownRunActive = false;
    els.abort.hidden = true;
    hideAskUser();
    if (evt.error) {
      setAgentStatus('error', t('Stopped', '已停止', '已停止'));
    } else {
      setAgentStatus('done', t('Done', '已完成', '已完成'));
      if (evt.finalMessage?.content) {
        const title = t('Final answer', '最終回覆', '最终回复');
        const last = els.agentLog.lastElementChild;
        if (last?.classList.contains('streaming')) {
          last.className = 'log-entry final';
          last.querySelector('.head').textContent = title;
          last.querySelector('.body').textContent = evt.finalMessage.content;
        } else appendAgentEntry('final',title,evt.finalMessage.content);
      }
    }
  } else {
    streamStartedHere = false;
    if (currentAssistantMsg) {
      const { node, content } = currentAssistantMsg;
      node.replaceChildren();
      renderMarkdown(node, evt.finalMessage?.content || content);
      els.messages.scrollTop = els.messages.scrollHeight;
    }
    currentAssistantMsg = null;
  }
}

// ---------------------------------------------------------------------------
// Agent rendering
// ---------------------------------------------------------------------------

function appendAgentEntry(kind, head, body) {
  const e = document.createElement('div');
  e.className = `log-entry ${kind}`;
  const h = document.createElement('div');
  h.className = 'head';
  h.textContent = head;
  e.appendChild(h);
  if (body !== undefined) {
    const b = document.createElement('div');
    b.className = 'body';
    b.textContent = body;
    e.appendChild(b);
  }
  els.agentLog.appendChild(e);
  els.agentLog.scrollTop = els.agentLog.scrollHeight;
  return e;
}

function resetAgentView() {
  els.agentLog.innerHTML = '';
  setAgentStatus('idle', idle);
  els.abort.hidden = true;
  els.focusBadge.hidden = true;
  els.focusBreadcrumb.hidden = true;
  els.focusBreadcrumb.innerHTML = '';
  hideAskUser();
  shownRunActive = false;
}

function onAgentFocus(evt) {
  const { tabId, frameId, url, title, history } = evt;
  if (tabId == null) {
    els.focusBadge.hidden = true;
    els.focusBreadcrumb.hidden = true;
    return;
  }
  const label = title || url || tabLabel(tabId);
  const frameLabel = (frameId && frameId !== 0) ? t(' · frame ', ' · 框架 ', ' · 框架 ') + frameId : '';
  els.focusTitle.textContent = label + frameLabel;
  els.focusBadge.hidden = false;
  els.focusBadge.title = url ? `${title || ''}\n${url}${frameLabel}` : label;
  els.focusBadge.dataset.tabId = String(tabId);

  // Breadcrumb of recent focus changes
  if (Array.isArray(history) && history.length) {
    els.focusBreadcrumb.innerHTML = '';
    history.forEach((h, i) => {
      if (i > 0) {
        const a = document.createElement('span');
        a.className = 'arrow';
        a.textContent = '›';
        els.focusBreadcrumb.appendChild(a);
      }
      const c = document.createElement('button');
      c.className = 'crumb' + (i === history.length - 1 ? ' current' : '');
      c.textContent = (h.title || h.url || tabLabel(h.tabId)).slice(0, 40);
      c.title = h.url || '';
      c.dataset.tabId = String(h.tabId);
      c.addEventListener('click', () => {
        chrome.tabs.update(parseInt(c.dataset.tabId, 10), { active: true });
      });
      els.focusBreadcrumb.appendChild(c);
    });
    els.focusBreadcrumb.hidden = false;
  }
}

const toolLabels = Object.freeze({
  browser_navigate: t('Open a page', '開啟網頁', '打开网页'),
  browser_snapshot: t('Inspect page elements', '檢視網頁元素', '查看网页元素'),
  browser_click: t('Click an element', '點選元素', '点击元素'),
  browser_type: t('Enter text in a field', '在欄位輸入文字', '在字段中输入文字'),
  browser_read_terminal: t('Read terminal output', '讀取終端機輸出', '读取终端输出'),
  browser_focus_terminal: t('Focus the terminal', '聚焦終端機', '聚焦终端'),
  browser_send_keys: t('Send text to the active element', '將文字傳至目前元素', '将文字发送到当前元素'),
  browser_press_key: t('Press a key', '按下按鍵', '按下按键'),
  browser_scroll: t('Scroll the page', '捲動網頁', '滚动网页'),
  browser_extract: t('Extract page data', '擷取網頁資料', '提取网页数据'),
  browser_extract_from_tab: t('Extract data from a tab', '擷取指定分頁的資料', '提取指定标签页的数据'),
  browser_page_text: t('Read page text', '讀取網頁文字', '读取网页文字'),
  browser_iframes: t('List embedded frames', '列出內嵌框架', '列出内嵌框架'),
  browser_focus_frame: t('Switch frames', '切換框架', '切换框架'),
  browser_click_text: t('Click matching text', '點選符合的文字', '点击匹配的文字'),
  browser_wait: t('Wait for the page', '等待網頁回應', '等待网页响应'),
  browser_new_tab: t('Open a new tab', '開啟新分頁', '打开新标签页'),
  browser_switch_tab: t('Switch tabs', '切換分頁', '切换标签页'),
  browser_tabs: t('List open tabs', '列出已開啟的分頁', '列出已打开的标签页'),
  browser_screenshot: t('Capture the current page', '擷取目前網頁畫面', '截取当前网页画面'),
  browser_click_at: t('Click a point on the page', '點選網頁上的位置', '点击网页上的位置'),
  browser_done: t('Complete the task', '完成任務', '完成任务'),
  browser_ask_user: t('Ask for your input', '詢問你的意見', '询问你的意见')
});

function toolFailure(observation) {
  const reason = String(observation?.error || '');
  if (/no tab|no focus tab|closed|tabId/i.test(reason)) return t('The target tab is unavailable.', '找不到目標分頁。', '找不到目标标签页。');
  if (/screenshots are off/i.test(reason)) return t('Enable image support in Settings.', '請在設定中啟用圖片支援。', '请在设置中启用图片支持。');
  if (/screenshot|capture tab/i.test(reason)) return t('Check the page and capture a new screenshot.', '請確認網頁並重新截圖。', '请确认网页并重新截图。');
  if (/access|permission|restricted|denied/i.test(reason)) return t('Check page access permissions.', '請檢查網頁存取權限。', '请检查网页访问权限。');
  if (/no response|time.?out|timed out/i.test(reason)) return t('The page did not respond.', '網頁未回應。', '网页未响应。');
  if (/not found|no match|stale|unknown ref/i.test(reason)) return t('The element is no longer available.', '找不到指定元素。', '找不到指定元素。');
  if (/input|text|key|target|paste/i.test(reason)) return t('Check the input target and its contents.', '請檢查輸入位置與內容。', '请检查输入位置和内容。');
  if (/unknown tool|unhandled/i.test(reason)) return t('This action is not supported.', '不支援此操作。', '不支持此操作。');
  if (/invalid|must be|required|arguments/i.test(reason)) return t('The action parameters are invalid.', '操作參數無效。', '操作参数无效。');
  return t('Check the page or expand the result for details.', '請檢查網頁或展開結果查看詳情。', '请检查网页或展开结果查看详情。');
}

function toolDetails(label, value) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = label;
  const pre = document.createElement('pre');
  const json = JSON.stringify(value, null, 2) || 'null';
  pre.textContent = json.length > 4000 ? json.slice(0, 4000) + '…' : json;
  details.append(summary, pre);
  return details;
}

function toolEntry(name) {
  const label = Object.hasOwn(toolLabels, name) ? toolLabels[name] : t('Browser action', '瀏覽器操作', '浏览器操作');
  const entry = appendAgentEntry('tool', label);
  entry.dataset.tool = name;
  return entry;
}

function onAgentToolCall(name, args) {
  for (const node of els.agentLog.querySelectorAll('.streaming')) node.classList.remove('streaming');
  const entry = toolEntry(name);
  entry.append(toolDetails(t('Action details', '操作詳情', '操作详情'), { name, args }));
  els.agentLog.scrollTop = els.agentLog.scrollHeight;
}

function onAgentToolResult(name, observation) {
  const entry = Array.from(els.agentLog.querySelectorAll('.log-entry.tool:not([data-result])'))
    .findLast(node => node.dataset.tool === name) || toolEntry(name);
  const failed = !observation || observation.ok === false || observation.success === false ||
    (observation.ok !== true && !!observation.error);
  const confirmed = observation?.ok === true || observation?.success === true;
  entry.dataset.result = failed ? 'err' : confirmed ? 'ok' : 'log';
  const line = document.createElement('div');
  line.className = 'action-line';
  const status = document.createElement('span');
  status.className = 'action-name';
  status.textContent = failed ? t('Failed', '失敗', '失败') : confirmed ?
    t('Succeeded', '成功', '成功') : t('Result received', '已收到結果', '已收到结果');
  line.append(status);
  if (failed) line.append(document.createTextNode(toolFailure(observation)));
  entry.querySelector('.head').after(line);
  entry.append(toolDetails(t('Result details', '結果詳情', '结果详情'), observation));
  els.agentLog.scrollTop = els.agentLog.scrollHeight;
}

function setAgentStatus(kind, label) {
  els.agentStatus.querySelectorAll('.dot').forEach((d) => d.className = `dot ${kind}`);
  els.agentStatus.querySelector('.label').textContent = label;
}

function showAskUser(question, focus = true) {
  els.askQ.textContent = question;
  els.askUserRow.hidden = false;
  if (focus) els.askInput.focus();
  setAgentStatus('running', t('Waiting for you', '等待回覆', '等待回复'));
}

function hideAskUser() {
  els.askUserRow.hidden = true;
  els.askInput.value = '';
}

// Agents running in other tabs, with a shortcut to jump to each.
function renderOtherRuns() {
  const others = activeRuns.filter((r) => r.ownerTabId !== currentAgentOwner);
  els.otherRuns.innerHTML = '';
  if (!others.length) {
    els.otherRuns.hidden = true;
    return;
  }
  const label = document.createElement('span');
  label.textContent = t('Other active tabs: ', '其他執行中的分頁：', '其他运行中的标签页：') + others.length;
  els.otherRuns.appendChild(label);
  for (const r of others) {
    const b = document.createElement('button');
    b.className = 'crumb';
    b.textContent = (r.awaitingUser ? '? ' : '') + String(r.title || tabLabel(r.ownerTabId)).slice(0, 30);
    b.title = r.awaitingUser ? t('Waiting for your reply', '等待回覆', '等待回复') : t('Running', '執行中', '运行中');
    b.addEventListener('click', () => {
      chrome.tabs.update(r.ownerTabId, { active: true }).catch(() => {});
    });
    els.otherRuns.appendChild(b);
  }
  els.otherRuns.hidden = false;
}

// ---------------------------------------------------------------------------
// Image attachments (vision models)
// ---------------------------------------------------------------------------
// Attach with the 📎 button, paste, drag and drop, or 📷 to grab the visible
// page. Images are downscaled before they are stored, so a 4K screenshot does
// not cost several thousand image tokens.

const MAX_ATTACHMENTS = 6;
const IMAGE_MAX_SIDE = 1568;
let pendingImages = []; // [{ dataUrl }]

async function addImageBlob(blob) {
  if (!blob || !/^image\//.test(blob.type || '')) return;
  if (pendingImages.length >= MAX_ATTACHMENTS) {
    onError({ message: t('Image limit: ', '圖片上限：', '图片上限：') + MAX_ATTACHMENTS });
    return;
  }
  try {
    const bitmap = await createImageBitmap(blob);
    try {
      const { dataUrl } = await encodeScaled(bitmap, IMAGE_MAX_SIDE, 0.85);
      pendingImages.push({ dataUrl });
    } finally {
      bitmap.close?.();
    }
    renderAttachments();
  } catch (e) {
    onError({ message: t('Could not read this image.', '無法讀取此圖片。', '无法读取此图片。') });
  }
}

function renderAttachments() {
  els.attachments.innerHTML = '';
  pendingImages.forEach((p, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'attachment';
    const img = document.createElement('img');
    img.src = p.dataUrl;
    img.alt = t('Attachment', '附件', '附件');
    const remove = document.createElement('button');
    remove.className = 'attachment-remove';
    remove.textContent = '×';
    remove.title = t('Remove', '移除', '移除');
    remove.addEventListener('click', () => {
      pendingImages.splice(i, 1);
      renderAttachments();
    });
    wrap.append(img, remove);
    els.attachments.appendChild(wrap);
  });
  els.attachments.hidden = pendingImages.length === 0;
}

els.attach.addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', async () => {
  for (const f of Array.from(els.fileInput.files || [])) await addImageBlob(f);
  els.fileInput.value = '';
});

els.shot.addEventListener('click', async () => {
  try {
    const tab=await ownerTab();
    if (!tab?.active) return;
    const mask=hide=>chrome.tabs.sendMessage(tab.id,{type:'orb:mask',hide},{frameId:0}).catch(()=>false);
    const hidden=await mask(true);
    let url;
    try {url=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});}
    finally {if(hidden) await mask(false);}
    await addImageBlob(dataUrlToBlob(url));
  } catch (e) {
    onError({ message: t('Screenshot failed. Check page access.', '截圖失敗，請確認網頁存取權限。', '截图失败，请确认网页访问权限。') });
  }
});

els.input.addEventListener('paste', (e) => {
  const files = Array.from(e.clipboardData?.items || [])
    .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
    .map((it) => it.getAsFile())
    .filter(Boolean);
  if (!files.length) return;
  // Keep normal text pasting when the clipboard also carries text.
  if (!Array.from(e.clipboardData.types || []).includes('text/plain')) e.preventDefault();
  files.forEach((f) => addImageBlob(f));
});

const composer = document.querySelector('.composer');
composer.addEventListener('dragover', (e) => {
  if (Array.from(e.dataTransfer?.items || []).some((it) => it.kind === 'file')) {
    e.preventDefault();
    composer.classList.add('dragging');
  }
});
composer.addEventListener('dragleave', () => composer.classList.remove('dragging'));
composer.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  composer.classList.remove('dragging');
  Array.from(e.dataTransfer.files).forEach((f) => addImageBlob(f));
});

// Initial state
updateInputPlaceholder();
els.send.disabled = false;

// ---------------------------------------------------------------------------
// Per-tab routing
// ---------------------------------------------------------------------------
//
// Every open Chrome tab owns one chat thread and at most one agent run. When
// the side panel opens we load the active tab's state; whenever the user
// activates a different tab we swap to that tab's state.

async function syncActiveTab() {
  try {
    const tab=await ownerTab();
    const id = tab?.id ?? null;
    if (id !== currentTabId) {
      currentTabId = id;
      refreshRefinerTab();
      if (id != null) {
        refreshPageContext();
        await loadTab(id);
      } else {
        renderThreadMessages([]);
        resetAgentView();
      }
    }
  } catch {}
}

async function loadTab(tabId, agentOnly = false) {
  const seq = ++loadSeq;
  const revision = chatRevision;
  if (!agentOnly) {
    streamStartedHere = false;
    currentAssistantMsg = null;
    els.messages.replaceChildren();
  }
  let resp = null;
  try {
    resp = await chrome.runtime.sendMessage({ type: 'panel:load', tabId });
  } catch {}
  if (seq !== loadSeq || tabId !== currentTabId) return;

  if (!agentOnly && revision === chatRevision) renderThreadMessages(resp?.messages || []);
  resetAgentView();
  const agent = resp?.agent;
  currentAgentOwner = agent?.run?.ownerTabId ?? tabId;
  if (agent) {
    for (const evt of agent.log || []) handleRunEvent(evt, true);
    const run = agent.run;
    shownRunActive = !run.finished;
    els.abort.hidden = run.finished;
    if (!run.finished) {
      if (run.awaitingUser) showAskUser(run.awaitingQuestion, false);
      else setAgentStatus('running', stepLabel(run.step));
    }
  }
  if (resp?.runs) activeRuns = resp.runs;
  renderOtherRuns();
}

function renderThreadMessages(messages) {
  els.messages.innerHTML = '';
  currentAssistantMsg = null;
  for (const m of messages || []) {
    if (m.role === 'user') {
      if (Array.isArray(m.content)) {
        const text = m.content.filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
        const images = m.content.filter((p) => p?.type === 'image_url').map((p) => p.image_url?.url).filter(Boolean);
        appendMsg('user', text, images);
      } else {
        appendMsg('user', m.content || '', null, m.imageCount);
      }
    } else if (m.role === 'assistant') {
      appendMsg('assistant', m.content || '');
    }
  }
  els.messages.scrollTop = els.messages.scrollHeight;
}

function onTabActivated(tabId) {
  if(embedded && binding.tabId!==tabId) return;
  if (tabId == null || tabId === currentTabId) return;
  currentTabId = tabId;
  refreshRefinerTab();
  loadTab(tabId);
  refreshPageContext();
}

const refreshRefinerTab=installRefiner(els.input,()=>currentTabId);
if(embedded){
  const collapse=document.getElementById('btn-float-panel');
  collapse.textContent='−';
  collapse.style.fontSize='20px';
  collapse.title=t('Collapse to floating button','收合至懸浮球','收起至悬浮球');
  collapse.setAttribute('aria-label',collapse.title);
  collapse.onclick=()=>chrome.runtime.sendMessage({type:'orb:collapse',nonce});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && !document.querySelector('dialog[open]') && document.getElementById('workspace-panel').hidden && !e.isComposing) collapse.click();
  },true);
} else installPanelFloat(()=>{connect();syncActiveTab();});
connect();
syncActiveTab();
window.addEventListener('focus', () => { connect(); syncActiveTab(); });
mount({ els, port, getTab: () => currentTabId, getMode: () => currentTab, sendMessage });
