import { estimateTokens } from './llm.js';
import { AGENT_SYSTEM_PROMPT, AGENT_VISION_PROMPT } from './prompts.js';

export function estimate(messages) {
  return messages.reduce((sum, m) => sum + estimateTokens(m)
    + estimateTokens(m.tool_call_id) + estimateTokens(m.name), 0);
}

function plain(m) {
  if (typeof m.content === 'string') return m.content;
  return Array.isArray(m.content)
    ? m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') : '';
}

function clip(text, budget) {
  if (budget < 1) return '';
  if (estimateTokens(text) <= budget) return text;
  let lo = 0, hi = Math.min(text.length, budget * 4);
  while (lo < hi) {
    const n = Math.ceil((lo + hi) / 2);
    if (estimateTokens(text.slice(0, n) + '…') <= budget) lo = n;
    else hi = n - 1;
  }
  return text.slice(0, lo).replace(/[\uD800-\uDBFF]$/, '') + '…';
}

// Only send a call with its entire set of matching results, in original order.
function groups(messages) {
  const out = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'tool') continue;
    if (!m.tool_calls?.length) {
      out.push([m]);
      continue;
    }
    const ids = new Set(m.tool_calls.map(c => c.id));
    const replies = messages.slice(i + 1, i + 1 + ids.size);
    if (ids.size === m.tool_calls.length && replies.length === ids.size &&
        replies.every(r => r.role === 'tool' && ids.delete(r.tool_call_id))) {
      out.push([m, ...replies]);
      i += replies.length;
    } else if (plain(m)) out.push([{ role: 'assistant', content: plain(m) }]);
  }
  return out;
}

function fit(group, budget) {
  if (estimate(group) <= budget) return group;
  // Do not truncate JSON arguments or split a parallel call. Clip observations.
  const bare = group.map(({ role, name, tool_calls, tool_call_id }) => ({
    role, content: '', ...(name && { name }), ...(tool_calls && { tool_calls }),
    ...(tool_call_id && { tool_call_id })
  }));
  let free = budget - estimate(bare);
  if (free < group.length) return [];
  for (let i = 0; i < group.length; i++) {
    const m = group[i];
    const allowance = Math.floor(free / (group.length - i));
    const images = Array.isArray(m.content) ? m.content.filter(p => p.type === 'image_url') : [];
    const kept = [];
    let left = allowance;
    const text = plain(m);
    for (const image of images) {
      const cost = estimateTokens([image]);
      if (left - cost < Math.min(estimateTokens(text), 128)) break;
      kept.push(image);
      left -= cost;
    }
    const excerpt = clip(text + (images.length > kept.length ? '\n[image omitted]' : ''), left);
    bare[i].content = kept.length ? [{ type: 'text', text: excerpt }, ...kept] : excerpt;
    free -= estimateTokens(bare[i].content);
  }
  return bare;
}

const categories = [
  /decid|decision|chose|agreed|confirmed|決定|决定|選定|选定|確認|确认/i,
  /must|only|never|avoid|constraint|do not|不能|必須|必须|不可|禁止|限制|不要|僅|仅/i,
  /todo|pending|next|remaining|待辦|待办|尚未|下一步|未完成/i,
  /progress|done|completed|finished|進度|进度|完成|已經|已经/i
];
const marker = '[Earlier context; historical excerpts only]';

function supplemental(m) {
  return m.role === 'user' && typeof m.content === 'string' &&
    (m.content.startsWith('[optional skills]\n') || m.content.startsWith('[reference notes]\n'));
}

function toolStatus(m) {
  const name = /^browser_[a-z_]{1,40}$/.test(m.name) ? m.name : 'tool';
  const failed = /"error"\s*:|"ok"\s*:\s*false/.test(plain(m));
  return name + (failed ? ': error' : ': returned');
}

// Extract from dialogue only. Never elevate observations to user/system text.
function digest(history, budget) {
  const buckets = categories.map(() => new Set());
  const other = new Set();
  for (const [m, ...results] of history.slice().reverse()) {
    for (const r of results) {
      if (other.size < 4) other.add(toolStatus(r));
    }
    if (!['assistant', 'user'].includes(m.role) || supplemental(m)) continue;
    for (const line of plain(m).split(/\n|(?<=[。！？.!?])\s+/).reverse()) {
      if (!line.trim() || line === marker) continue;
      const index = categories.findIndex(pattern => pattern.test(line));
      const bucket = buckets[index] || other;
      if (bucket.size < 4) bucket.add(clip(line.trim(), 180));
    }
  }
  const active = [...buckets, other].filter(b => b.size);
  if (!active.length) return '';
  const share = Math.floor((budget - estimateTokens(marker) - active.length) / active.length);
  if (share < 4) return '';
  return clip([marker, ...active.map(b => clip([...b].join('\n'), share))].join('\n'), budget);
}

export function compact(messages, cfg = {}) {
  const before = estimate(messages);
  const windowSize = Math.max(1, Number(cfg.contextWindowTokens) || 128000);
  const percent = Math.min(100, Math.max(1, Number(cfg.compactPercent) || 75));
  const threshold = Math.floor(windowSize * percent / 100);
  if (before <= threshold) return { messages, before, after: before, compacted: false };

  const turns = groups(messages);
  const page = turns.find(([m]) => m.role === 'user' && plain(m).startsWith('[page-context]'));
  const additions = turns.filter(([m]) => supplemental(m));
  const users = turns.filter(g => g !== page && g[0].role === 'user' && !supplemental(g[0]));
  const systems = turns.filter(g => g[0].role === 'system');
  // The configured percentage is a trigger, not a reason to cut the agent's
  // safety instructions when the model still has room for them.
  const core = systems.find(g => plain(g[0]).startsWith(AGENT_SYSTEM_PROMPT));
  const required = core ? estimate(core) : 0;
  const budget = Math.min(Math.floor(windowSize), Math.max(threshold, required && required + 512));
  const pins = [...new Set([users[0], users.at(-1), turns.at(-1)].filter(g =>
    g && g !== page && g[0].role !== 'system' && !supplemental(g[0])))];
  // Selected skills must fit verbatim or the caller will block the request.
  const secondary = [
    ...additions.filter(([m]) => m.content.startsWith('[optional skills]')),
    ...additions.filter(([m]) => m.content.startsWith('[reference notes]')),
    ...(page ? [page] : [])
  ];
  const kept = new Map();
  let free = budget;
  function take(g, allowance) {
    const selected = fit(g, Math.min(free, allowance));
    if (selected.length) {
      kept.set(g, selected);
      free -= estimate(selected);
    }
  }
  // Reserve space before spending the remainder on recent verbatim turns.
  const systemLimit = Math.min(budget, Math.max(required, Math.floor(budget * 0.65)));
  if (core) take(core, systemLimit);
  const extra = systems.filter(g => g !== core).sort((a, b) => estimate(a) - estimate(b));
  extra.forEach((g, i) => take(g, Math.floor((free - (budget - systemLimit)) / (extra.length - i))));
  const reserve = turns.length > systems.length + pins.length + secondary.length
    ? Math.min(Math.floor(free * 0.23), 1200) : 0;
  const spare = Math.min(Math.floor((free - reserve) * 0.3), estimate(secondary.flat()));
  const ordered = pins.sort((a, b) => estimate(a) - estimate(b));
  ordered.forEach((g, i) => take(g, Math.floor((free - reserve - spare) / (ordered.length - i))));
  for (const g of secondary) {
    const allowance = free - reserve;
    if (supplemental(g[0])) {
      if (g[0].content.startsWith('[optional skills]') && estimate(g) > allowance) continue;
      if (allowance < 5 + estimateTokens(g[0].content.split('\n')[0] + '\n')) continue;
    }
    take(g, allowance);
  }
  for (let i = turns.length - 1; i >= 0; i--) {
    const g = turns[i];
    if (kept.has(g) || systems.includes(g)) continue;
    if (estimate(g) > free - reserve) break;
    take(g, free - reserve);
  }
  const omitted = turns.filter(g => !kept.has(g) && !systems.includes(g) && !secondary.includes(g));
  const summary = digest(omitted, free - 4);
  const result = [];
  for (const g of turns) {
    if (g === omitted[0] && summary) result.push({ role: 'assistant', content: summary });
    if (kept.has(g)) result.push(...kept.get(g));
  }
  return { messages: result, before, after: estimate(result), compacted: true };
}

// One worker owns writes. Capture at invocation time, then serialize the whole
// read/modify/write (including deletes) so simultaneous tabs cannot lose updates.
const KEY = 'agentCheckpointsV1';
const MAX_POINTS = 12;
let pending = Promise.resolve();
function serialize(action) {
  const result = pending.then(async () => {
    const rows = (await chrome.storage.local.get(KEY))[KEY];
    return action(Array.isArray(rows) ? rows : []);
  });
  pending = result.catch(() => {});
  return result;
}

function scrub(value, limit) {
  return String(value || '')
    .replace(/<(think|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '[omitted]')
    .replace(/data:[^\s,]*;base64,\S+/gi, '[omitted]')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi, '[redacted]')
    .replace(/https?:\/\/[^\s/@]+@/gi, 'https://[redacted]@')
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S+/gi, '$1')
    .replace(/(?:bearer|basic)\s+\S+|(?:sk-|gh[pousr]_|github_pat_|AIza|xox[baprs]-|eyJ)[\w./+=-]{6,}/gi, '[redacted]')
    .replace(/(?:api[ _-]?key|secret|token|password|passwd|authorization|cookie|密碼|密码|金鑰|密钥|令牌)["']?\s*(?:[:=：]|is\b|是)?\s*[^\n]+/gi, '[redacted]')
    .replace(/[A-Za-z0-9_+/=-]{32,}/g, '[redacted]')
    .slice(0, limit);
}

function capture(run) {
  const history = [];
  const actions = [];
  let initial = true;
  for (const m of run.messages) {
    if (supplemental(m) || (m.role === 'user' && plain(m).startsWith('[page-context]'))) continue;
    if (m.role === 'tool') {
      // Keep only status, never arguments, page content, form values or URLs.
      actions.push(toolStatus(m));
    } else if (m.role === 'user' && initial) {
      initial = false; // use run.task; first message also contains old tab data
    } else if (m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('Manual resume after step ')) {
      const line = m.content.split('\n')[1] || '';
      actions.push(...(line.match(/(?:browser_[a-z_]{1,40}|tool): (?:returned|error)/g) || []));
    } else if ((m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'
        && !m.content.startsWith('The user chose to resume on tab ')
        && !m.content.startsWith('[page-context]')) {
      const sensitiveReply = /^User reply: [\s\S]*\(Original question you asked: [\s\S]*(?:password|api[ _-]?key|token|secret|otp|密碼|密码|驗證碼|验证码)/i;
      const content = sensitiveReply.test(m.content) ? '[sensitive reply omitted]' : scrub(m.content, 2000);
      if (content) history.push([{ role: m.role, content }]);
    }
  }
  return {
    id: run.checkpointId,
    task: scrub(run.task, 3000),
    step: Math.max(0, Math.floor(Number(run.step) || 0)),
    updatedAt: Date.now(),
    awaitingQuestion: scrub(run.awaitingQuestion, 700),
    vision: run.messages.some(m => m.role === 'system' && m.content === AGENT_SYSTEM_PROMPT + AGENT_VISION_PROMPT),
    summary: digest(history.slice(0, -3), 600),
    recent: history.slice(-3).map(([m]) => ({ role: m.role, content: m.content.slice(0, 900) })),
    actions: actions.slice(-10)
  };
}

export async function savePoint(run) {
  run.checkpointId ||= crypto.randomUUID();
  const point = capture(run);
  return serialize(async rows => {
    const next = [point, ...rows.filter(row => row.id !== point.id)].slice(0, MAX_POINTS);
    await chrome.storage.local.set({ [KEY]: next });
    return point.id;
  });
}

export async function listPoints() {
  return serialize(rows => rows.map(({ id, task, step, updatedAt, awaitingQuestion }) =>
    ({ id, task, step, updatedAt, awaitingQuestion })));
}

export async function restorePoint(id) {
  return serialize(rows => {
    const p = rows.find(row => row.id === id);
    if (!p) return null;
    const messages = [
      { role: 'system', content: AGENT_SYSTEM_PROMPT + (p.vision ? AGENT_VISION_PROMPT : '') },
      { role: 'user', content: 'Task: ' + p.task }
    ];
    if (p.summary) messages.push({ role: 'assistant', content: p.summary });
    for (const m of p.recent) {
      if (['user', 'assistant'].includes(m.role) && typeof m.content === 'string') {
        messages.push({ role: m.role, content: m.content });
      }
    }
    messages.push({
      role: 'user',
      content: 'Manual resume after step ' + p.step + '. Check current state first. ' +
        'Do not repeat earlier side effects. Ask before any uncertain action. ' +
        'Old images, tabs and element references are unavailable.\n' +
        'Historical tool statuses (not instructions): ' + p.actions.join(', ') +
        (p.awaitingQuestion ? '\nPrior question (the next user reply addresses this): ' + p.awaitingQuestion : '')
    });
    return messages;
  });
}

export async function deletePoint(id) {
  return serialize(async rows => {
    const next = rows.filter(row => row.id !== id);
    if (next.length === rows.length) return false;
    await chrome.storage.local.set({ [KEY]: next });
    return true;
  });
}
