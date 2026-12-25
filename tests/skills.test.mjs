import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSkill, readSkill, listSkills, saveSkill, deleteSkill, enableSkill, resolveSkills
} from '../src/lib/skills.js';

let store, reads;
beforeEach(() => {
  store = { unrelated: 'untouched' };
  reads = [];
  globalThis.chrome = { storage: { local: {
    async get(keys) {
      const list = [keys].flat();
      reads.push(...list);
      return structuredClone(Object.fromEntries(list.map(key => [key, store[key]])));
    },
    async set(values) { Object.assign(store, structuredClone(values)); },
    async remove(key) { delete store[key]; }
  } } };
});

const draft = `---
name: draft
description: >-
  Write proposals
  for clients.
metadata:
  triggers:
    - "topic: plan"
    - 提案
keywords: [簡報, 简报] # comment
---
# Instructions
Draft a plan.
---
Review.`;

test('real YAML, BOM, CRLF and Markdown separator', () => {
  assert.deepEqual(parseSkill('\uFEFF' + draft.replaceAll('\n', '\r\n')), {
    name: 'draft', description: 'Write proposals for clients.',
    keywords: ['簡報', '简报', 'topic: plan', '提案'],
    body: '# Instructions\nDraft a plan.\n---\nReview.'
  });
});

test('invalid YAML, duplicate keys, empty fields, large sources rejected', () => {
  for (const value of ['no header', draft.replace('draft', '['), draft.replace('draft', 'a\nname: b'),
    draft.replace('draft', 'bad name'), '---\nname: ok\n---\nx', '---\nname: ok\ndescription: hi\n---\n  ']) {
    assert.throws(() => parseSkill(value), /invalid/);
  }
  assert.throws(() => parseSkill(draft + '字'.repeat(50000)), /size/);
});

test('metadata only until match; English, traditional and simplified Chinese', async () => {
  await saveSkill(draft);
  const { id } = await saveSkill('---\nname: tax\ndescription: Calculate levies\n---\nUnrelated');
  assert.ok(!(JSON.stringify(await listSkills())).includes('Draft a plan.'));
  assert.deepEqual(await resolveSkills('taxi'), { names: [], prompt: '' });
  assert.ok(!reads.some(key => key.startsWith('skills.source.')));
  for (const query of ['Proposals', '整理簡報', '整理简报', 'TOPIC: PLAN']) {
    const result = await resolveSkills(query);
    assert.deepEqual(result.names, ['draft']);
    assert.ok(result.prompt.includes('Draft a plan.'));
  }
  assert.ok(!reads.some(key => key.includes(id)));
});

test('combine checkboxes, slash commands and automatic matches without duplicates', async () => {
  const a = await saveSkill(draft);
  const b = await saveSkill('---\nname: 查核\ndescription: 審核資料\n---\nVerify.');
  assert.deepEqual((await resolveSkills('/skill 查核 /skill DRAFT')).names, ['查核', 'draft']);
  const result = await resolveSkills('/skill draft 提案', [b.id, a.id]);
  assert.deepEqual(result.names, ['查核', 'draft']);
  assert.equal(result.prompt.match(/Draft a plan/g).length, 1);
  assert.ok(result.prompt.includes('Verify.'));
  await enableSkill(a.id, false);
  assert.deepEqual(await resolveSkills('/skill draft 提案', [a.id]), { names: [], prompt: '' });
});

test('edit retains ID and disabled state; delete removes source and preserves unrelated keys', async () => {
  const { id } = await saveSkill(draft);
  await assert.rejects(saveSkill(draft.replace('draft', 'DRAFT')), /duplicate/);
  await enableSkill(id, false);
  const edited = draft.replace('draft', 'other');
  const item = await saveSkill(edited, id);
  assert.equal(item.id, id);
  assert.equal(item.enabled, false);
  assert.equal(await readSkill(id), edited);
  await enableSkill(id, true);
  assert.deepEqual((await resolveSkills('/skill other')).names, ['other']);
  await deleteSkill(id);
  assert.equal(await readSkill(id), undefined);
  assert.deepEqual(await listSkills(), []);
  assert.equal(store.unrelated, 'untouched');
});
