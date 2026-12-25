// The worker, panel and options page share one origin. Serialize read/modify/write
// across contexts; only the encrypted record goes into chrome.storage.local.
import { t } from './i18n.js';

export const defaults = Object.freeze({
  providerId: '', name: '', baseUrl: '', model: '', contextWindowTokens: 128000,
  maxContextChars: 0, supportsVision: false, maxSteps: 0, compactPercent: 75,
  inputPrice: null, outputPrice: null
});
const pinned = new WeakMap();
const utf8 = new TextEncoder();
const locked = fn => navigator.locks.request('bu-provider-settings', fn);
const local = host => ['localhost', '127.0.0.1', '[::1]'].includes(host);

export class ProviderError extends Error {}
export function endpoint(raw) {
  if (!raw?.trim()) throw new ProviderError(t('Set up a provider and API root in Settings.',
    '請到設定新增供應商並填寫 API 根網址。', '请到设置添加供应商并填写 API 根网址。'));
  try {
    const url = new URL(raw.trim());
    if (url.username || url.password || /[?#]/.test(url.href) ||
        !(url.protocol === 'https:' || (local(url.hostname) && url.protocol === 'http:'))) throw Error();
    return url.href.replace(/\/+$/, '');
  } catch {
    throw new ProviderError(t('Enter an HTTPS API root without credentials, query or fragment. HTTP is local only.',
      '請輸入 HTTPS API 根網址，不含帳密、查詢或片段。僅本機可使用 HTTP。',
      '请输入 HTTPS API 根网址，不含账号密码、查询或片段。仅本机可使用 HTTP。'));
  }
}

function vaultKey() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('bu-private', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = open.onblocked = () => reject(new Error());
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('keys', 'readonly');
      const read = tx.objectStore('keys').get('providers');
      tx.onabort = () => { db.close(); reject(new Error()); };
      tx.oncomplete = async () => {
        try {
          if (read.result) return resolve(read.result);
          const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
          const write = db.transaction('keys', 'readwrite');
          write.objectStore('keys').add(key, 'providers');
          write.oncomplete = () => resolve(key);
          write.onabort = () => reject(new Error());
        } catch (error) { reject(error); }
        finally { db.close(); }
      };
    };
  });
}

// Bind ciphertext to both provider identity and complete API root.
function cipher(cfg, iv) {
  return { name: 'AES-GCM', iv, additionalData: utf8.encode(JSON.stringify([cfg.providerId, cfg.baseUrl])) };
}
async function seal(cfg, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(cipher(cfg, iv), await vaultKey(), utf8.encode(value));
  return { iv: [...iv], data: [...new Uint8Array(data)] };
}
async function unlock(cfg, secret) {
  try {
    const bytes = await crypto.subtle.decrypt(cipher(cfg, new Uint8Array(secret.iv)),
      await vaultKey(), new Uint8Array(secret.data));
    return new TextDecoder().decode(bytes);
  } catch {
    throw new ProviderError(t('Key unavailable. Enter it again.', '無法解密，請重新輸入金鑰。', '无法解密，请重新输入密钥。'));
  }
}

function settings(raw) {
  const cfg = { ...defaults };
  for (const k of Object.keys(defaults)) if (raw[k] != null) cfg[k] = raw[k];
  const integer = (v, lo, hi, fallback) => Number.isFinite(+v) && +v >= 0
    ? Math.min(hi, Math.max(lo, Math.floor(+v))) : fallback;
  cfg.contextWindowTokens = integer(cfg.contextWindowTokens || 128000, 8000, 1000000, 128000);
  cfg.compactPercent = integer(cfg.compactPercent, 50, 90, 75);
  cfg.maxSteps = integer(cfg.maxSteps, 0, Number.MAX_SAFE_INTEGER, 0);
  cfg.maxContextChars = integer(cfg.maxContextChars, 0, 4000000, 0);
  cfg.supportsVision = !!cfg.supportsVision;
  for (const k of ['inputPrice', 'outputPrice']) {
    if (!Number.isFinite(cfg[k]) || cfg[k] < 0) cfg[k] = null;
  }
  return cfg;
}

function snapshot(record = defaults) {
  const cfg = Object.freeze({ ...settings(record), hasKey: !!record.secret });
  if (record.secret) pinned.set(cfg, record.secret);
  return cfg;
}

async function load() {
  const { llmConfig: old } = await chrome.storage.local.get('llmConfig');
  if (old?.version === 2) return old;
  const state = { version: 2, activeId: '', providers: [] };
  if (!old) return state;
  // Do not turn the previous installer's untouched starter values into a provider.
  const starter = !old.apiKey && old.baseUrl === 'https://api.openai.com/v1' &&
    old.model === 'gpt-4o-mini' && old.maxContextChars === 80000 && old.contextWindowTokens == null;
  if (!starter && (old.baseUrl || old.apiKey || old.model)) {
    const cfg = settings(old);
    cfg.providerId = state.activeId = crypto.randomUUID();
    try { cfg.baseUrl = endpoint(cfg.baseUrl); }
    catch { cfg.baseUrl = ''; } // never retain an unsafe URL in plaintext
    cfg.name ||= cfg.baseUrl ? new URL(cfg.baseUrl).host : t('Imported', '已匯入', '已导入');
    if (old.apiKey) cfg.secret = await seal(cfg, old.apiKey);
    state.providers.push(cfg);
  }
  await chrome.storage.local.set({ llmConfig: state });
  return state;
}

export const listProviders = () => locked(async () => {
  const state = await load();
  return { activeId: state.activeId, providers: state.providers.map(snapshot) };
});
export const getLlmConfig = () => locked(async () => {
  const state = await load();
  return snapshot(state.providers.find(p => p.providerId === state.activeId));
});

function keyRequired() {
  return new ProviderError(t('Enter the API key for this endpoint.', '請輸入此端點的 API 金鑰。', '请输入此端点的 API 密钥。'));
}
function requireModel(model) {
  if (!model?.trim()) throw new ProviderError(t('Choose a model or enter its ID.', '請選擇模型或輸入 ID。', '请选择模型或输入 ID。'));
}
export const setLlmConfig = patch => locked(async () => {
  const state = await load();
  const id = patch.providerId ?? state.activeId;
  const prior = state.providers.find(p => p.providerId === id);
  if (id && !prior) throw new ProviderError(t('Provider removed. Reload settings.', '供應商已移除，請重新載入。', '供应商已移除，请重新加载。'));
  const cfg = settings({ ...prior, ...patch, providerId: id || crypto.randomUUID() });
  cfg.baseUrl = endpoint(cfg.baseUrl);
  cfg.model = cfg.model.trim();
  requireModel(cfg.model);
  cfg.name = cfg.name.trim() || new URL(cfg.baseUrl).host;
  const value = patch.apiKey?.trim();
  if (value) cfg.secret = await seal(cfg, value);
  else if (prior?.secret && patch.apiKey == null) {
    if (prior.baseUrl !== cfg.baseUrl) throw keyRequired();
    cfg.secret = prior.secret;
  }
  if (!cfg.secret && !local(new URL(cfg.baseUrl).hostname)) throw keyRequired();
  if (prior) state.providers[state.providers.indexOf(prior)] = cfg;
  else state.providers.push(cfg);
  state.activeId = cfg.providerId;
  await chrome.storage.local.set({ llmConfig: state });
  return snapshot(cfg);
});

export const removeProvider = id => locked(async () => {
  const state = await load();
  state.providers = state.providers.filter(p => p.providerId !== id);
  // Never silently route future conversations to a different service.
  if (state.activeId === id) state.activeId = '';
  await chrome.storage.local.set({ llmConfig: state });
});

export function draftConfig(saved, fields) {
  const cfg = { ...saved, ...fields, baseUrl: endpoint(fields.baseUrl) };
  if (fields.apiKey == null && pinned.has(saved)) {
    if (saved.baseUrl !== cfg.baseUrl) throw keyRequired();
    pinned.set(cfg, pinned.get(saved));
  }
  return Object.freeze(cfg);
}

function httpError(code) {
  const tip = [401,403].includes(code) ? t('Check key and permissions.', '請檢查金鑰和權限。', '请检查密钥和权限。')
    : code === 429 ? t('Check quota or try later.', '請檢查額度或稍後重試。', '请检查额度或稍后重试。')
    : code >= 500 ? t('Provider unavailable. Try later.', '供應商暫時無法使用。', '供应商暂时无法使用。')
    : t('Check API root, model and supported features.', '請檢查 API 根網址、模型及支援功能。', '请检查 API 根网址、模型及支持功能。');
  return new ProviderError('HTTP ' + code + ': ' + tip);
}
export const invalidResponse = () => new ProviderError(t('Invalid or incomplete provider response.',
  '供應商回應格式錯誤或傳輸中斷。', '供应商响应格式错误或传输中断。'));

// Own the abort deadline through body consumption. Never replay a partial
// stream, transport failure or ambiguous POST; retry only explicit rejection.
export async function request(cfg, body, signal, consume) {
  const base = endpoint(cfg.baseUrl);
  if (body) requireModel(cfg.model);
  const key = cfg.apiKey || (pinned.has(cfg) ? await unlock(cfg, pinned.get(cfg)) : '');
  if (!key && !local(new URL(base).hostname)) throw keyRequired();
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (body) headers['Content-Type'] = 'application/json';
  const url = base + (body ? '/chat/completions' : '/models');
  const ctrl = new AbortController();
  const cancel = () => ctrl.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  let timer;
  function reset() {
    clearTimeout(timer);
    timer = setTimeout(cancel, body ? 90000 : 15000);
  }
  reset();
  try {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
        redirect: 'error', credentials: 'omit', cache: 'no-store', signal: ctrl.signal
      });
      if (res.ok) return await consume(res, reset, key);
      // Some compatible servers explicitly reject the optional usage flag.
      // Only replay on a validation rejection naming this specific parameter.
      if (!attempt && (body?.stream_options || body?.response_format) && [400, 422].includes(res.status)) {
        const detail = await res.json().catch(() => null);
        const param = detail?.error?.param;
        const message = detail?.error?.message;
        if (body.response_format && (String(param || '').startsWith('response_format') ||
            /response_format/i.test(String(message || '')) || JSON.stringify(detail?.detail || '').includes('response_format'))) {
          const {response_format,...compatible}=body;
          body=compatible;
          reset();
          continue;
        }
        if (body.stream_options && (param === 'stream_options' || param === 'stream_options.include_usage' ||
            (typeof message === 'string' && /\bstream_options\b/.test(message) &&
             /unknown|unsupported|unrecognized|not (?:allowed|supported)/i.test(message)))) {
          const { stream_options, ...compatible } = body;
          body = compatible;
          reset();
          continue;
        }
      }
      await res.body?.cancel().catch(() => {});
      const retry = res.headers.get('Retry-After');
      const delay = retry == null ? 800 : Number(retry) * 1000;
      if (attempt || !(delay >= 0 && delay <= 5000) ||
          !(res.status === 429 || (!body && [502,503,504].includes(res.status)))) throw httpError(res.status);
      await new Promise(resolve => {
        const wait = setTimeout(resolve, delay);
        ctrl.signal.addEventListener('abort', () => { clearTimeout(wait); resolve(); }, { once: true });
      });
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (ctrl.signal.aborted) throw new ProviderError(t('Provider timed out.', '供應商回應逾時。', '供应商响应超时。'));
    if (error instanceof ProviderError) throw error;
    if (error instanceof SyntaxError) throw invalidResponse();
    throw new ProviderError(t('Connection failed. Check network, API root and site access.',
      '連線失敗，請檢查網路、API 根網址和網站權限。', '连接失败，请检查网络、API 根网址和网站权限。'));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    ctrl.abort();
  }
}

export function modelIds(data, key) {
  if (!Array.isArray(data?.data)) throw invalidResponse();
  const ids = data.data.map(m => m?.id).filter(id => typeof id === 'string' &&
    id.trim() && id.length <= 512 && (!key || !id.includes(key)));
  return [...new Set(ids)].sort();
}
export const discoverModels = (cfg, signal) => request(cfg, null, signal,
  async (res, _, key) => modelIds(await res.json(), key));
export const testModel = (cfg, content, signal) => request(cfg, {
  model: cfg.model, messages: [{ role: 'user', content }], max_tokens: 16
}, signal, async res => {
  const json = await res.json();
  if (!json?.choices?.[0]?.message || json.error) throw invalidResponse();
});
