// OpenAI-compatible streaming chat client with tool calling.
import { defaults as DEFAULTS, getLlmConfig, invalidResponse, request, ProviderError } from './providers.js';
import { t } from './i18n.js';
export { getLlmConfig, setLlmConfig } from './providers.js';

export const MIN_CONTEXT_WINDOW_TOKENS = 8000;
export const MAX_CONTEXT_WINDOW_TOKENS = 1000000;
// Rough request cost of one ~1280px image; OpenAI bills roughly 765–1105
// tokens for that size, other providers are in the same range.
export const IMAGE_TOKEN_ESTIMATE = 1100;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function windowTokens(cfg) {
  const n = Number(cfg?.contextWindowTokens);
  return Number.isFinite(n) && n > 0
    ? clamp(Math.floor(n), MIN_CONTEXT_WINDOW_TOKENS, MAX_CONTEXT_WINDOW_TOKENS)
    : DEFAULTS.contextWindowTokens;
}

// ---------------------------------------------------------------------------
// Context budgeting
// ---------------------------------------------------------------------------

/**
 * Cheap token estimate for a string, a multimodal content array or a whole
 * message. ~3.5 characters per token for Latin text; CJK and other wide
 * characters count as one token each.
 */
export function estimateTokens(value) {
  if (value == null) return 0;
  if (typeof value === 'string') {
    let wide = 0;
    for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) > 0x2e7f) wide++;
    return Math.ceil((value.length - wide) / 3.5 + wide);
  }
  if (Array.isArray(value)) {
    let n = 0;
    for (const part of value) {
      if (part?.type === 'image_url') n += IMAGE_TOKEN_ESTIMATE;
      else if (part?.type === 'text') n += estimateTokens(part.text);
      else n += estimateTokens(JSON.stringify(part));
    }
    return n;
  }
  if (typeof value === 'object') {
    let n = 4 + estimateTokens(value.content) + estimateTokens(value.reasoning_content);
    if (value.tool_calls) n += estimateTokens(JSON.stringify(value.tool_calls));
    return n;
  }
  return estimateTokens(String(value));
}

/** Tokens available for conversation history, leaving room for the tool
 *  schema, the system prompt and the reply. */
export function historyBudgetTokens(cfg) {
  return Math.max(6000, Math.floor(windowTokens(cfg) * 0.8) - 16000);
}

/** Largest single tool result kept in the conversation (characters). */
export function toolResultMaxChars(cfg) {
  return clamp(Math.floor(windowTokens(cfg) * 0.05 * 3), 12000, 150000);
}

/** Cap for one browser_page_text call (characters). */
export function pageTextMaxChars(cfg) {
  return clamp(Math.floor(windowTokens(cfg) * 0.1 * 3), 30000, 300000);
}

/** Page text attached to a chat message (characters). About a quarter of the
 *  window unless the user set a smaller explicit limit. */
export function pageContextChars(cfg) {
  const windowCap = Math.floor(windowTokens(cfg) * 0.25 * 3);
  const n = Number(cfg?.maxContextChars);
  return Number.isFinite(n) && n > 0 ? Math.min(n, windowCap) : windowCap;
}

// Delay only a possible key prefix so an echoed credential split across
// multiple SSE chunks cannot reach the side panel or history.
function textBuffer(key, emit) {
  let pending = '', full = '';
  return (value, final = false) => {
    if (typeof value !== 'string') throw invalidResponse();
    pending += value;
    if (key && pending.includes(key)) throw invalidResponse();
    let n = final || !key ? 0 : Math.min(key.length - 1, pending.length);
    while (n && !key.startsWith(pending.slice(-n))) n--;
    const text = pending.slice(0, pending.length - n);
    pending = pending.slice(pending.length - n);
    if (text) emit?.(text);
    full += text;
    return full;
  };
}

export async function readCompletion(res, reset, key, callbacks) {
  if (!res.body) throw invalidResponse();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const content = textBuffer(key, callbacks.onDelta);
  const reasoning = textBuffer(key, callbacks.onReasoningDelta);
  const calls = new Map();
  let buffer = '', finished = false, seen = false, usage, reason;
  try {
    while (!finished) {
      const { done, value } = await reader.read();
      reset();
      buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      if (buffer.length > 8_000_000) throw invalidResponse();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') { finished = true; break; }
        if (!data) continue;
        let evt;
        try { evt = JSON.parse(data); } catch { throw invalidResponse(); }
        if (!evt || evt.error) throw invalidResponse();
        const { prompt_tokens, completion_tokens } = evt.usage || {};
        if ([prompt_tokens, completion_tokens].every(v => Number.isSafeInteger(v) && v >= 0)) {
          usage = { prompt_tokens, completion_tokens };
        }
        const choice = evt.choices?.[0];
        if (!choice) continue;
        seen = true;
        reason = choice.finish_reason || reason;
        const delta = choice.delta || {};
        if (delta.content) content(delta.content);
        if (delta.reasoning_content) reasoning(delta.reasoning_content);
        for (const tc of delta.tool_calls || []) {
          const slot = calls.get(tc.index) || { id: '', name: '', args: '' };
          if (tc.id) slot.id = tc.id;
          // Some compatible servers resend the *complete* function name
          // alongside every arguments chunk. Only dedupe a declared name;
          // otherwise preserve streamed name fragments exactly.
          const part = tc.function?.name || '';
          if (part !== slot.name || !callbacks.declaredNames?.has(part)) slot.name += part;
          slot.args += tc.function?.arguments || '';
          calls.set(tc.index, slot);
        }
      }
      if (done) break;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  if (!seen || (!finished && !reason) || (calls.size && reason && reason !== 'tool_calls')) throw invalidResponse();
  const tool_calls = Array.from(calls.values(), ({ id, name, args }) => {
    if (!id || !name || (key && [id, name, args].some(v => v.includes(key)))) throw invalidResponse();
    let parsed;
    try { parsed = JSON.parse(args); } catch { throw invalidResponse(); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalidResponse();
    return { id, type: 'function', function: { name, arguments: args } };
  });
  const final = {
    role: 'assistant', content: content('', true),
    reasoning_content: reasoning('', true) || undefined,
    tool_calls: tool_calls.length ? tool_calls : undefined
  };
  // Never execute a text imitation of a tool call or mark it as success.
  if (callbacks.declaredNames?.size && !tool_calls.length &&
      (!final.content.trim() || reason === 'tool_calls' ||
       /^\s*(?:<tool_call>|functions\.browser_\w+\s*:|\{\s*"name"\s*:\s*"browser_)/i.test(final.content))) {
    throw new ProviderError(t('No structured tool call or usable answer. Choose a function-calling model and resume.',
      '模型沒有回傳結構化工具呼叫或有效回答。請改用支援工具呼叫的模型後續作。',
      '模型没有返回结构化工具调用或有效回答。请改用支持工具调用的模型后继续。'));
  }
  if (usage) callbacks.onUsage?.(usage);
  if (tool_calls.length) callbacks.onToolCall?.(tool_calls);
  callbacks.onDone?.(final);
  return final;
}

export async function streamChat({ cfg, messages, tools, toolChoice = 'auto', signal, responseFormat, ...callbacks }) {
  try {
    cfg ??= await getLlmConfig();
    const body = { model: cfg.model, messages, stream: true };
    if(responseFormat) body.response_format=responseFormat;
    if (callbacks.onUsage) body.stream_options = { include_usage: true };
    if (tools?.length) {
      Object.assign(body, { tools, tool_choice: toolChoice });
      callbacks.declaredNames = new Set(tools.map(tool=>tool.function.name));
    }
    return await request(cfg, body, signal, (res, reset, key) => readCompletion(res, reset, key, callbacks));
  } catch (error) {
    callbacks.onError?.(error);
    throw error;
  }
}

/** Truncate long page context to fit model context window. */
export function clipText(s, max = 80000) {
  if (!s) return '';
  if (s.length <= max) return s;
  return s.slice(0, max) + '\n\n[... content truncated ...]';
}
