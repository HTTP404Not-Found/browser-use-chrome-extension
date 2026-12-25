import { readHistory, categorize, removeHistory, filterHistory } from '../lib/history.js';
import { t } from '../lib/i18n.js';

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action) {
  const node = el('button', label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function copyButton(value) {
  const label = t('Copy', '複製', '复制');
  const copy = button(label, async () => {
    try {
      await copy.ownerDocument.defaultView.navigator.clipboard.writeText(value());
      copy.textContent = t('Copied', '已複製', '已复制');
    } catch {
      copy.textContent = t('Copy failed', '複製失敗', '复制失败');
    }
    setTimeout(() => { copy.textContent = label; }, 1500);
  });
  return copy;
}

// Parse a limited subset into fixed DOM elements only. No HTML, links or remote images.
const originals = new WeakMap();
function inline(parent, line) {
  let start = 0;
  for (const match of line.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*/g)) {
    parent.append(line.slice(start, match.index), match[1] ? el('code', match[1]) : el('strong', match[2]));
    start = match.index + match[0].length;
  }
  parent.append(line.slice(start));
}

function cells(line) {
  return line.trim().replace(/^\||\|$/g, '').split('|').map(value => value.trim());
}

export function renderMarkdown(node, text) {
  const raw = String(text ?? '');
  originals.set(node, raw);
  node.replaceChildren();
  node.classList.add('extra-md');
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^ {0,3}```(.*)$/);
    if (fence) {
      const content = [];
      while (++i < lines.length && !/^ {0,3}```\s*$/.test(lines[i])) content.push(lines[i]);
      const code = content.join('\n');
      const head = el('div', fence[1].trim(), 'extra-actions');
      head.append(copyButton(() => code));
      const pre = el('pre');
      pre.append(el('code', code));
      node.append(head, pre);
      continue;
    }
    if (line.includes('|') && lines[i+1]?.includes('|') &&
        cells(lines[i+1]).every(value => /^:?-{3,}:?$/.test(value))) {
      const wrap = el('div', null, 'extra-table');
      const table = el('table');
      function row(source, tag) {
        const tr = el('tr');
        for (const value of cells(source)) {
          const cell = el(tag);
          inline(cell, value);
          tr.append(cell);
        }
        table.append(tr);
      }
      row(line, 'th');
      i++;
      while (lines[i+1]?.includes('|')) row(lines[++i], 'td');
      wrap.append(table);
      node.append(wrap);
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    const block = el('div', null, heading ? 'extra-heading' : '');
    inline(block, heading?.[1] ?? line.replace(/^[-*] /, '• '));
    if (!line) block.append(el('br'));
    node.append(block);
  }
}

export async function showHistory(container, restore) {
  const root = el('div', null, 'extra-history');
  const search = el('input');
  search.type = 'search';
  search.placeholder = t('Search messages or category', '搜尋訊息或分類', '搜索消息或分类');
  search.setAttribute('aria-label', search.placeholder);
  const select = el('select');
  select.setAttribute('aria-label', t('Category', '分類', '分类'));
  const list = el('div');
  root.append(search, select, list);
  container.append(root);
  let rows = [];
  const fallback = t('Uncategorized', '未分類', '未分类');
  function draw() {
    list.replaceChildren();
    const results = filterHistory(rows, search.value, select.selectedIndex > 0 ? select.value : null);
    if (!results.length) list.append(el('p', t('No conversations', '沒有對話', '没有对话')));
    for (const { id, messages, updatedAt, category } of results) {
      const item = el('div', null, 'extra-thread');
      const title = messages.find(m => m.role === 'user')?.content.trim() || t('Conversation', '對話', '对话');
      const open = button(title.slice(0, 96), async () => {
        const latest = (await readHistory()).find(row => row.id === id);
        if (latest) await restore({ id, messages: latest.messages });
        else await refresh();
      });
      const meta = el('small', new Date(updatedAt).toLocaleString() + ' · ' + categoryOrDefault(category));
      const actions = el('div', null, 'extra-actions');
      actions.append(button(t('Category', '分類', '分类'), async () => {
        const next = prompt(t('Category (blank to clear)', '分類（留空移除）', '分类（留空移除）'), category);
        if (next == null) return;
        await categorize(id, next);
        await refresh();
      }), button(t('Delete', '刪除', '删除'), async () => {
        if (!confirm(t('Remove from history?', '從歷史紀錄移除？', '从历史记录移除？'))) return;
        await removeHistory(id);
        await refresh();
      }));
      item.append(open, meta, actions);
      list.append(item);
    }
  }
  const categoryOrDefault = category => category || fallback;
  async function refresh() {
    rows = await readHistory();
    const selected = select.selectedIndex > 0 ? select.value : null;
    select.replaceChildren(el('option', t('All categories', '全部分類', '全部分类')));
    for (const category of new Set(rows.map(item => item.category))) {
      const option = el('option', categoryOrDefault(category));
      option.value = category;
      option.selected = selected === category;
      select.append(option);
    }
    draw();
  }
  search.addEventListener('input', draw);
  select.addEventListener('change', draw);
  await refresh();
}

export async function attachmentText(files) {
  const parts = [];
  let size = 0;
  for (const file of files) {
    if (file.type.startsWith('image/')) continue;
    size += file.size;
    if (size > 128 * 1024 || parts.length >= 6 ||
        !(/^text\//.test(file.type) || /\.(md|txt|csv|json|log|ya?ml|xml|tsv)$/i.test(file.name))) {
      throw new Error(t('Choose up to 6 text files, 128 KB total.', '最多 6 個文字檔，合計 128 KB。', '最多 6 个文本文件，合计 128 KB。'));
    }
    let content;
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (content.includes('\0')) throw new Error();
    } catch {
      throw new Error(t('Cannot read as UTF-8 text.', '無法讀取 UTF-8 文字。', '无法读取 UTF-8 文本。'));
    }
    const escapeMarker = s=>s.replace(/\[(BEGIN|END) ATTACHED FILE\]/gi,'［$1 ATTACHED FILE］');
    parts.push('[BEGIN ATTACHED FILE] ' + escapeMarker(file.name.replace(/[\r\n]/g, ' ')) + '\n' + escapeMarker(content) + '\n[END ATTACHED FILE]');
  }
  return parts.join('\n\n');
}

export function installExtras({ els, port, getTab, getMode }) {
  const css = el('link');
  css.rel = 'stylesheet';
  css.href = new URL('./extras.css', import.meta.url).href;
  document.head.append(css);
  const selector = '.msg.user, .msg.assistant';
  function decorate(msg) {
    if (!msg.matches?.(selector) || msg.querySelector(':scope > .extra-actions')) return;
    const body = msg.querySelector('.body');
    if (!body) return;
    const raw = () => originals.get(body) ?? body.textContent;
    const bar = el('div', null, 'extra-actions');
    bar.append(copyButton(raw));
    if (msg.classList.contains('user')) {
      bar.append(button(t('Edit', '編輯', '编辑'), () => {
        const tabId = getTab();
        if (tabId == null || getMode() !== 'chat' || msg.querySelector('.extra-editor')) return;
        const editor = el('div', null, 'extra-editor');
        const input = el('textarea');
        input.value = raw();
        input.rows = 5;
        input.setAttribute('aria-label', t('Edit message', '編輯訊息', '编辑消息'));
        editor.append(input, button(t('Resend', '重新傳送', '重新发送'), () => {
          const text = input.value.trim();
          const index = Array.from(els.messages.querySelectorAll(selector)).indexOf(msg);
          if (!text || index < 0 || tabId !== getTab() || getMode() !== 'chat') return;
          if (!confirm(t('Replace this message and later replies?', '取代這則訊息與後續對話？', '替换这条消息及后续对话？'))) return;
          port.postMessage({ type: 'chat:edit', tabId, index, text });
          editor.remove();
        }), button(t('Cancel', '取消', '取消'), () => editor.remove()));
        msg.append(editor);
        input.focus();
      }));
    }
    msg.append(bar);
  }
  els.messages.querySelectorAll(selector).forEach(decorate);
  new MutationObserver(records => {
    for (const record of records) record.addedNodes.forEach(decorate);
  }).observe(els.messages, { childList: true });

  // Capture the selection before the existing image handler clears the file input.
  els.fileInput.accept = 'image/*,text/*,.md,.txt,.csv,.json,.log,.yaml,.yml,.xml,.tsv';
  els.attach.title = t('Attach images or text files', '附加圖片或文字檔', '附加图片或文本文件');
  els.attach.setAttribute('aria-label', els.attach.title);
  async function insert(source) {
    const files = Array.from(source || []);
    const tab = getTab();
    const mode = getMode();
    try {
      const block = await attachmentText(files);
      if (!block || tab !== getTab() || mode !== getMode()) return;
      els.input.value += (els.input.value ? '\n\n' : '') + block;
      els.input.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (error) {
      alert(error.message);
    }
  }
  els.fileInput.addEventListener('change', () => insert(els.fileInput.files), true);
  els.input.closest('.composer')?.addEventListener('drop', event => insert(event.dataTransfer?.files));
}
