import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compact, estimate, savePoint, listPoints, restorePoint, deletePoint } from '../src/lib/context.js';
import { AGENT_SYSTEM_PROMPT } from '../src/lib/prompts.js';

const user = content => ({ role: 'user', content });
const assistant = content => ({ role: 'assistant', content });
const system = content => ({ role: 'system', content });
const cfg = { contextWindowTokens: 1000, compactPercent: 70 };
const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,PRIVATE_IMAGE' } };
const batch = {
  ...assistant(''), reasoning_content: 'PRIVATE_THOUGHT',
  tool_calls: ['a', 'b'].map(id => ({
    id, type: 'function', function: { name: 'browser_click', arguments: '{"ref":"PRIVATE_ARG"}' }
  }))
};
const reply = id => ({
  role: 'tool', tool_call_id: id, name: 'browser_click', content: 'PRIVATE_PAGE' + '文'.repeat(3000)
});

test('threshold uses message overhead and multimodal cost', () => {
  const small = [user('字'.repeat(696))];
  assert.equal(estimate(small), 700);
  assert.equal(compact(small, cfg).compacted, false);
  assert.ok(estimate([user([image])]) > 1000);
  const rich = [user([{ type: 'text', text: '圖片需求' }, image, image])];
  const result = compact(rich, { contextWindowTokens: 2000, compactPercent: 80 });
  assert.ok(result.after <= 1600);
  assert.match(result.messages[0].content[0].text, /^圖片需求\n\[image omitted\]$/);
  assert.deepEqual(result.messages[0].content.slice(1), [image]);
});

test('agent safety prompt survives a low trigger percentage within the window', () => {
  const messages = [system('short skill'), system(AGENT_SYSTEM_PROMPT), user('request'), reply('orphan'), user('latest')];
  const result = compact(messages, { contextWindowTokens: 4000, compactPercent: 50 });
  assert.ok(result.after <= 4000);
  assert.ok(result.messages.some(m => m.content === AGENT_SYSTEM_PROMPT));
  assert.deepEqual(result.messages.at(-1), user('latest'));
});

test('chat preserves request, decisions, constraints, progress, todos and most recent user', () => {
  const messages = [system('chat'), user('[page-context]\n' + '網'.repeat(5000)), user('原始需求'),
    assistant('決定：藍色\n限制：唯讀\n進度：草稿\n待辦：核對'),
    assistant('無'.repeat(5000)), user('最新要求')];
  const snapshot = structuredClone(messages);
  const result = compact(messages, cfg);
  assert.deepEqual(messages, snapshot);
  assert.deepEqual(result, compact(messages, cfg));
  assert.equal(result.before, estimate(messages));
  assert.equal(result.after, estimate(result.messages));
  assert.ok(result.compacted && result.after <= 700);
  for (const keyword of ['原始需求', '藍色', '唯讀', '草稿', '核對', '最新要求']) {
    assert.ok(JSON.stringify(result.messages).includes(keyword), keyword);
  }
  assert.deepEqual(result.messages.at(-1), messages.at(-1));
});

test('parallel results remain atomic; old observations never become summary instructions', () => {
  const messages = [system('agent'), user('task'), batch, reply('a'), reply('b')];
  const result = compact(messages, cfg);
  assert.ok(result.after <= 700);
  assert.deepEqual(result.messages.at(-3).tool_calls, batch.tool_calls);
  assert.deepEqual(result.messages.slice(-2).map(m => m.tool_call_id), ['a', 'b']);
  const broken = compact(messages.slice(0, -1), cfg);
  assert.deepEqual(broken.messages, messages.slice(0, 2));
  const old = compact([...messages, user('continue')], cfg);
  assert.doesNotMatch(JSON.stringify(old.messages), /PRIVATE_PAGE/);
});

function storage() {
  const data = { unrelated: 'untouched' };
  globalThis.chrome = { storage: { local: {
    async get(key) { return structuredClone({ [key]: data[key] }); },
    async set(changes) { Object.assign(data, structuredClone(changes)); }
  } } };
  return data;
}

test('supplemental notes and skills are pinned, but never replace the task or enter a digest or checkpoint', async () => {
  const data = storage();
  const skill = user('[optional skills]\nDecision: PRIVATE_SKILL');
  const notes = user('[reference notes]\nMust: PRIVATE_NOTE');
  const task = user('real task');
  const latest = user('latest reply');
  const long = assistant('進度：草稿\n' + '甲'.repeat(5000));
  for (const messages of [
    [system('main'), notes, skill, task, long, latest],
    [system('main'), task, long, notes, skill, latest]
  ]) {
    const result = compact(messages, cfg);
    for (const pinned of [skill, notes, task, latest]) assert.ok(result.messages.includes(pinned));
    assert.doesNotMatch(JSON.stringify(result.messages.filter(m => m.role === 'assistant')), /PRIVATE_/);
    await savePoint({ task: 'original', messages });
  }
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|real task|optional skills|reference notes/);
  const oversized = user(skill.content + '文'.repeat(1000));
  const result = compact([system('main'), notes, oversized, task, long, latest], cfg);
  assert.ok(result.messages.includes(task) && result.messages.includes(latest));
  assert.ok(result.after <= 700);
  assert.doesNotMatch(JSON.stringify(result.messages), /PRIVATE_SKILL|optional skills/);
});

test('manual restore strips obsolete context, tool payloads, credentials, images and reasoning', async () => {
  const data = storage();
  const run = { task: 'Review\napi_key=PRIVATE_KEY', step: 4, awaitingQuestion: 'Which color?',
    messages: [system(AGENT_SYSTEM_PROMPT), system('PRIVATE_SKILLS'), user('PRIVATE_TABS'),
      batch, reply('a'), reply('b'), user([image]), user('User reply: blue'),
      assistant('done <think>PRIVATE_CHAIN</think>\nBearer PRIVATE_AUTH')] };
  const id = await savePoint(run);
  assert.equal(id, run.checkpointId);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_|image_url|reasoning_content|tool_calls/);
  const restored = await restorePoint(id);
  assert.deepEqual(restored.filter(m => m.role === 'system'), [system(AGENT_SYSTEM_PROMPT)]);
  assert.match(JSON.stringify(restored), /blue/);
  assert.match(restored.at(-1).content, /Which color/);
  assert.ok(!restored.some(m => m.role === 'tool' || m.tool_calls));
  await savePoint({ ...run, awaitingQuestion: null, messages: [
    ...restored, user('The user chose to resume on tab 456. Inspect it before acting.'),
    user('User reply: PRIVATE_VALUE\n(Original question you asked: password?)')
  ] });
  const resumed = JSON.stringify(await restorePoint(id));
  assert.doesNotMatch(resumed, /PRIVATE_|tab 456|Which color/);
  assert.match(resumed, /browser_click: returned/);
  assert.equal(await deletePoint(id), true);
  assert.equal(await restorePoint(id), null);
  assert.equal(data.unrelated, 'untouched');
});

test('simultaneous writes serialize, retain only bounded recent points, and do not revive a queued deletion', async () => {
  const data = storage();
  const run = { task: '字'.repeat(80000), messages: [user('task')], step: 1 };
  const ids = await Promise.all(Array.from({ length: 15 }, () => savePoint({ ...run })));
  assert.equal(new Set(ids).size, 15);
  assert.equal((await listPoints()).length, 12);
  assert.equal(await restorePoint(ids[0]), null);
  assert.ok(Buffer.byteLength(JSON.stringify(data)) < 150000);
  const first = savePoint(run);
  run.step++;
  await Promise.all([first, savePoint(run)]);
  assert.equal((await listPoints())[0].step, 2);
  await Promise.all([savePoint(run), deletePoint(run.checkpointId)]);
  assert.equal(await restorePoint(run.checkpointId), null);
});
