// js-yaml 4.3.3, packaged locally for MV3. See vendor/js-yaml/LICENSE.
import { load, CORE_SCHEMA } from './vendor/js-yaml/js-yaml.mjs';

const INDEX = 'skills.index.v1';
const sourceKey = id => 'skills.source.' + id;
const fold = value => value.normalize('NFKC').toLowerCase();
export const MAX_SKILL_BYTES = 128 * 1024;

function requireSkill(condition, code = 'invalid') {
  if (!condition) throw new Error(code);
}

export function parseSkill(source) {
  requireSkill(typeof source === 'string');
  requireSkill(new TextEncoder().encode(source).length <= MAX_SKILL_BYTES, 'size');
  const md = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n([\s\S]+)$/.exec(md);
  requireSkill(match && match[1].length <= 16384 && match[2].trim());
  let data;
  try {
    data = load(match[1], { schema: CORE_SCHEMA, maxDepth: 16 });
  } catch {
    throw new Error('invalid');
  }
  const name = data?.name;
  const description = data?.description;
  requireSkill(typeof name === 'string' && /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.-]{0,63}$/u.test(name));
  requireSkill(typeof description === 'string' && description.trim() && description.length <= 1024);
  const keywords = [];
  for (const field of ['keywords', 'triggers', 'tags']) {
    const value = data[field] ?? data.metadata?.[field] ?? [];
    const terms = typeof value === 'string' ? value.split(/[,，]/) : value;
    requireSkill(Array.isArray(terms) && terms.length <= 64);
    for (const term of terms) {
      requireSkill(typeof term === 'string' && term.trim() && term.length <= 100);
      keywords.push(term.trim());
    }
  }
  return { name, description: description.trim(), keywords: [...new Set(keywords)], body: match[2].trim() };
}

export async function listSkills() {
  return (await chrome.storage.local.get(INDEX))[INDEX] ?? [];
}

export async function readSkill(id) {
  const key = sourceKey(id);
  return (await chrome.storage.local.get(key))[key];
}

// Multiple windows can manage the same index. Serialize read-modify-write operations.
function exclusive(callback) {
  return globalThis.navigator?.locks ? navigator.locks.request(INDEX, callback) : callback();
}

export function saveSkill(source, id = null) {
  return exclusive(async () => {
    const { name, description, keywords } = parseSkill(source);
    const index = await listSkills();
    const old = index.find(item => item.id === id);
    requireSkill(!id || old, 'missing');
    requireSkill(!index.some(item => item.id !== id && fold(item.name) === fold(name)), 'duplicate');
    const item = { id: old?.id ?? crypto.randomUUID(), name, description, keywords, enabled: old?.enabled ?? true };
    if (old) index[index.indexOf(old)] = item;
    else index.push(item);
    await chrome.storage.local.set({ [INDEX]: index, [sourceKey(item.id)]: source });
    return item;
  });
}

export function enableSkill(id, enabled) {
  return exclusive(async () => {
    const index = await listSkills();
    const item = index.find(entry => entry.id === id);
    requireSkill(item, 'missing');
    item.enabled = Boolean(enabled);
    await chrome.storage.local.set({ [INDEX]: index });
  });
}

export function deleteSkill(id) {
  return exclusive(async () => {
    const index = await listSkills();
    await chrome.storage.local.set({ [INDEX]: index.filter(entry => entry.id !== id) });
    await chrome.storage.local.remove(sourceKey(id));
  });
}

const stop = new Set(('this that with from when about your have need want user users asks request please using help create make skill should ' +
  '使用 用於 用于 需要 幫忙 帮忙 請幫 请帮 可以 這個 这个 一個 一个 技能 用戶 用户 使用者').split(' '));
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
function terms(text) {
  const result = new Set();
  for (const { segment, isWordLike } of segmenter.segment(text)) {
    if (isWordLike && !stop.has(segment) && (/\p{Script=Han}/u.test(segment) ? segment.length >= 2 : segment.length >= 4)) {
      result.add(segment);
    }
  }
  return result;
}

function matches(text, keyword) {
  const term = fold(keyword);
  if (/\p{Script=Han}/u.test(term)) return text.includes(term);
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?:^|[^a-z0-9_])' + escaped + '(?![a-z0-9_])').test(text);
}

export async function resolveSkills(text, ids = []) {
  const index = (await listSkills()).filter(item => item.enabled);
  const chosen = new Set();
  const select = item => { if (item) chosen.add(item); };
  for (const id of ids) select(index.find(item => item.id === id));
  const query = fold(text).replace(/(?:^|\s)\/skill(?:\s+|:)\s*([\p{L}\p{N}\p{M}_.-]+)/gu, (_, name) => {
    select(index.find(item => fold(item.name) === name));
    return ' ';
  });
  const words = terms(query);
  for (const item of index) {
    if ([item.name, ...item.keywords].some(term => matches(query, term)) ||
        [...terms(fold(item.description))].some(term => words.has(term))) select(item);
  }
  const keys = [...chosen].map(item => sourceKey(item.id));
  const sources = keys.length ? await chrome.storage.local.get(keys) : {};
  const names = [], sections = [];
  for (const item of chosen) {
    const source = sources[sourceKey(item.id)];
    if (!source) continue;
    const { name, body } = parseSkill(source);
    if (name !== item.name) continue;
    names.push(name);
    sections.push('## Skill: ' + name + '\n' + body);
  }
  return { names, prompt: sections.join('\n\n') };
}
