// Keep only visible chat text. Never persist data URLs, tool payloads or page context.
const KEY = 'buHistoryV1';
const MAX_BYTES = 3 * 1024 * 1024;

function snapshot({ role, content, imageCount }) {
  const parts = Array.isArray(content) ? content : [];
  const text = typeof content === 'string' ? content :
    parts.filter(p => p?.type === 'text').map(p => p.text).join('\n');
  const count = parts.filter(p => p?.type === 'image_url').length || Number(imageCount);
  return count > 0 ? { role, content: text, imageCount: count } : { role, content: text };
}

export async function readHistory() {
  const rows = (await chrome.storage.local.get(KEY))[KEY];
  return Array.isArray(rows) ? rows : [];
}

// Side panels and the worker share this lock; a rename cannot revert a new reply.
function update(change) {
  const commit = async () => {
    const rows = await readHistory();
    if (!change(rows)) return false;
    rows.sort((a, b) => b.updatedAt - a.updatedAt);
    const encoder = new TextEncoder();
    let bytes = 2;
    const kept = rows.slice(0, 150).filter(row => {
      const size = encoder.encode(JSON.stringify(row)).length + 1;
      if (bytes + size > MAX_BYTES) return false;
      bytes += size;
      return true;
    });
    await chrome.storage.local.set({ [KEY]: kept });
    return true;
  };
  return navigator.locks.request(KEY, commit);
}

export async function archive(chat) {
  if (!chat?.id || !Array.isArray(chat.messages)) return false;
  const messages = chat.messages.filter(m => ['user','assistant'].includes(m?.role)).map(snapshot);
  if (!messages.length) return false;
  const { id, updatedAt = Date.now() } = chat;
  return update(rows => {
    const previous = rows.find(row => row.id === id);
    if (previous?.updatedAt > updatedAt) return false;
    const entry = { id, updatedAt, messages, category: previous?.category || '' };
    if (new TextEncoder().encode(JSON.stringify(entry)).length > MAX_BYTES - 512) return false;
    if (previous) Object.assign(previous, entry);
    else rows.unshift(entry);
    return true;
  });
}

export function categorize(id, name) {
  return update(rows => {
    const row = rows.find(item => item.id === id);
    if (!row) return false;
    row.category = name.trim().slice(0, 48);
    return true;
  });
}

export function removeHistory(id) {
  return update(rows => {
    const index = rows.findIndex(item => item.id === id);
    if (index < 0) return false;
    rows.splice(index, 1);
    return true;
  });
}

export function filterHistory(rows, query, category = null) {
  const term = query.trim().toLowerCase();
  return rows.filter(row => (category === null || row.category === category) &&
    (!term || row.category.toLowerCase().includes(term) ||
      row.messages.some(m => m.content.toLowerCase().includes(term))));
}
