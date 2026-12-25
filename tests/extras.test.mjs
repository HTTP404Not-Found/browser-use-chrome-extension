import test from 'node:test';
import assert from 'node:assert/strict';
import { archive, readHistory, categorize, removeHistory, filterHistory } from '../src/lib/history.js';
import { attachmentText, renderMarkdown } from '../src/sidepanel/extras.js';

test('history serializes writes, preserves labels and message order, omits private fields', async () => {
  const storage = { other: true };
  globalThis.chrome = { storage: { local: {
    async get(key) { return { [key]: structuredClone(storage[key]) }; },
    async set(patch) { Object.assign(storage, structuredClone(patch)); }
  } } };
  const messages = [
    { role: 'system', content: 'hidden' },
    { role: 'user', content: [{ type:'text', text:'Hello' }, { type:'image_url', image_url:{url:'hidden'} }] },
    { role: 'assistant', content: 'Result', metadata: 'hidden' }
  ];
  await Promise.all(['a','b'].map(id => archive({ id, messages, updatedAt: 1 })));
  await Promise.all([categorize('b', '  Work '), archive({ id:'b', messages, updatedAt: 2 })]);
  assert.equal(await archive({ id:'b', messages, updatedAt: 1 }), false);
  const rows = await readHistory();
  assert.deepEqual(rows.map(row => row.id), ['b', 'a']);
  assert.deepEqual(rows[0].messages[0], { role:'user', content:'Hello', imageCount:1 });
  assert.ok(!JSON.stringify(rows).includes('hidden'));
  assert.equal(filterHistory(rows, 'result', 'Work').length, 1);
  assert.equal(filterHistory(rows, 'WORK')[0].id, 'b');
  assert.equal(filterHistory(rows, 'hello', '')[0].id, 'a');
  await removeHistory('a');
  assert.equal((await readHistory()).length, 1);
  assert.equal(storage.other, true);
});

test('text file limits, boundary, UTF-8 and image passthrough', async () => {
  const text = new File(['你好'], 'readme.md');
  const image = new File(['binary'], 'x.jpg', { type:'image/jpeg' });
  assert.equal(await attachmentText([image, text]), '[BEGIN ATTACHED FILE] readme.md\n你好\n[END ATTACHED FILE]');
  await assert.rejects(attachmentText([new File(['\0'], 'binary.txt')]));
  await assert.rejects(attachmentText([new File([new Uint8Array([255])], 'bad.txt')]));
  await assert.rejects(attachmentText([new File(['a'.repeat(131073)], 'big.txt')]));
  await assert.rejects(attachmentText(Array(7).fill(text)));
});

test('Markdown table, code and hostile markup use inert text only', () => {
  const tags = [];
  globalThis.document = { createElement(tag) {
    tags.push(tag);
    return {
      children: [], classList: { add() {} }, addEventListener() {},
      replaceChildren() { this.children = []; },
      append(...values) { this.children.push(...values); },
      set innerHTML(_) { assert.fail('unsafe HTML assignment'); }
    };
  }};
  const node = document.createElement('div');
  renderMarkdown(node, '# Header\n<img src=x>\n| A | B |\n| --- | --- |\n| **1** | 2 |\n```html\n<script>x</script>\n```');
  for (const expected of ['th','td','table','strong','pre','code']) assert.ok(tags.includes(expected));
  assert.ok(!tags.includes('img') && !tags.includes('script'));
  assert.match(JSON.stringify(node), /<script>x<\/script>/);
  renderMarkdown(node, 'new');
  assert.ok(!JSON.stringify(node).includes('script'));
});
