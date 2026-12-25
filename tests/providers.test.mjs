import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, endpoint, modelIds, ProviderError, draftConfig } from '../src/lib/providers.js';
import { readCompletion, streamChat } from '../src/lib/llm.js';

test('fresh configuration has no endpoint, key or model', () => {
  assert.equal(defaults.baseUrl, '');
  assert.equal(defaults.model, '');
  assert.equal(defaults.apiKey, undefined);
  assert.equal(defaults.compactPercent, 75);
  assert.equal(defaults.inputPrice, null);
  assert.equal(defaults.outputPrice, null);
});

test('canonical API roots permit HTTP on loopback only', () => {
  assert.equal(endpoint(' HTTPS://Example.org/v1/// '), 'https://example.org/v1');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    const baseUrl = 'http://' + host + ':11434/v1';
    assert.equal(draftConfig(defaults, {baseUrl}).baseUrl, baseUrl);
  }
  for (const raw of ['', 'http://localhost.example.org', 'http://192.168.0.1', 'file:///tmp',
    'https://name@example.org', 'https://host/path?query', 'https://host/#fragment']) {
    assert.throws(() => endpoint(raw), ProviderError);
  }
});

test('do not start remote requests without credentials', async () => {
  let notified = false;
  await assert.rejects(streamChat({
    cfg: { baseUrl: 'https://example.invalid', model: 'id' },
    messages: [], onError: () => { notified = true; }
  }), ProviderError);
  assert.ok(notified);
});

test('model IDs are sorted, filtered and deduplicated', () => {
  const data = ['z', '', 'z', 'a', 'x-canary', 9, null].map(id => ({ id }));
  assert.deepEqual(modelIds({ data }, 'canary'), ['a', 'z']);
  assert.throws(() => modelIds({}), ProviderError);
});

// Offline byte fixtures test the parser only. No network or mock service.
function parse(lines, callbacks = {}, marker = '') {
  const bytes = new TextEncoder().encode(lines.map(line =>
    'data: ' + (typeof line === 'string' ? line : JSON.stringify(line))).join('\r\n'));
  const body = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
      controller.close();
    }
  });
  return readCompletion({ body }, () => {}, marker, callbacks);
}
const chunk = (delta, finish_reason = null) => ({ choices: [{ delta, finish_reason }] });
test('split UTF-8, reasoning, final usage and no trailing newline', async () => {
  let usage, text = '';
  const message = await parse([
    chunk({ reasoning_content: '想' }), chunk({ content: '繁體' }), chunk({}, 'stop'),
    { choices: [], usage: { prompt_tokens: 12, completion_tokens: 2, extra: true } }, '[DONE]'
  ], { onUsage: v => { usage = v; }, onDelta: s => { text += s; } });
  assert.equal(text, '繁體');
  assert.equal(message.content, text);
  assert.equal(message.reasoning_content, '想');
  assert.deepEqual(usage, { prompt_tokens: 12, completion_tokens: 2 });
});

test('never forward a key echo across chunks or provider errors', async () => {
  let text = '';
  await assert.rejects(parse([chunk({ content: 'visible can' }), chunk({ content: 'ary' }), '[DONE]'],
    { onDelta: v => { text += v; } }, 'canary'), ProviderError);
  assert.equal(text, 'visible ');
  await assert.rejects(parse([{error: { message: 'canary' }}]), e =>
    e instanceof ProviderError && !e.message.includes('canary'));
});

test('incomplete streams and malformed arguments never dispatch tools', async () => {
  let count = 0;
  const callbacks = { onToolCall: () => count++ };
  const part = args => chunk({ tool_calls: [{ index: 0, id: '1', function: { name: 'test', arguments: args } }] });
  for (const lines of [[part('{}')], [part('{'), '[DONE]'], [part('{}'), chunk({}, 'length'), '[DONE]'],
    [part('{}'), 'invalid', '[DONE]']]) await assert.rejects(parse(lines, callbacks), ProviderError);
  assert.equal(count, 0);
  const message = await parse([part('{'), chunk({ tool_calls: [
    { index: 0, function: { arguments: '}' } }
  ] }, 'tool_calls')], callbacks);
  assert.equal(count, 1);
  assert.equal(message.tool_calls[0].function.arguments, '{}');
});

test('reject textual tool markers in agent mode without dispatching or marking completion', async()=>{
  let events=0;
  const callbacks={declaredNames:new Set(['browser_navigate']),onToolCall:()=>events++,onDone:()=>events++};
  for(const content of ['<tool_call>\n{"name":"browser_navigate"}\n</tool_call>', 'functions.browser_ask_user:\n','']){
    await assert.rejects(parse([chunk({content},'stop'),'[DONE]'],callbacks),ProviderError);
  }
  assert.equal(events,0);
});

test('llama-cpp repeated tool name is not appended to itself',async()=>{
  const name='browser_ask_user';
  const delta=args=>chunk({tool_calls:[{index:0,id:'call-1',function:{name,arguments:args}}]});
  const result=await parse([delta('{"question":'),delta('"Which color do you prefer?"}'),chunk({},'tool_calls'),'[DONE]'],
    {declaredNames:new Set([name])});
  assert.equal(result.tool_calls[0].function.name,name);
  assert.equal(JSON.parse(result.tool_calls[0].function.arguments).question,'Which color do you prefer?');
});
