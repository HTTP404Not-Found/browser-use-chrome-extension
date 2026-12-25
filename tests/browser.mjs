// NODE_PATH=<temporary prefix>/node_modules PLAYWRIGHT_BROWSERS_PATH=<browser cache> node tests/browser.mjs [--smoke]
// Requires playwright-core and its matching full chromium build (not headless-shell).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const src = fileURLToPath(new URL('../src/', import.meta.url));
const smoke = process.argv.includes('--smoke');
const profile = await mkdtemp(join(tmpdir(), 'browser-use-profile-'));
const context = await chromium.launchPersistentContext(profile, {
  headless: true, channel: 'chromium', viewport: { width: 320, height: 720 },
  args: ['--disable-extensions-except=' + src, '--load-extension=' + src],
});
try {
  context.setDefaultTimeout(7000);
  const errors = [];
  context.on('weberror', event => errors.push(event.error().name + ' in ' + event.page()?.url().split('/').pop()?.split('?')[0]));
  const matches = w => /^chrome-extension:\/\/[a-p]{32}\/background\.js$/.test(w.url());
  const worker = context.serviceWorkers().find(matches) ??
    await context.waitForEvent('serviceworker', { predicate: matches, timeout: 15000 });
  const startup = worker.evaluate(() => {
    const m = chrome.runtime.getManifest();
    return { name: m.name, version: m.version, sidebar: chrome.runtime.getURL(m.side_panel.default_path),
      options: chrome.runtime.getURL(m.options_ui.page) };
  });
  const app = await Promise.race([startup, new Promise((_, reject) => {
    setTimeout(() => reject(new Error('Worker initialization failed; check static module imports.')), 10000).unref();
  })]);
  assert.equal(app.name, 'Browser Use');
  console.log('Chrome', context.browser()?.version(), app.name, app.version, 'MV3 worker active');
  const sidebar = await context.newPage();
  await sidebar.goto(app.sidebar);
  await sidebar.locator('#input').waitFor();
  await sidebar.locator('[data-tab="agent"]').click();
  await sidebar.locator('#view-agent.active').waitFor();
  await sidebar.locator('[data-tab="chat"]').click();
  await sidebar.locator('#view-chat.active').waitFor();
  console.log('PASS Chat / Agent');
  const options = await context.newPage();
  await options.setViewportSize({ width: 1100, height: 850 });
  await options.goto(app.options);
  await options.locator('body :is(input, select, button):visible').first().waitFor();
  console.log('PASS options page');
  if (!smoke) await regression(sidebar, options);
  assert.deepEqual(errors, []);
  console.log('PASS no uncaught page exceptions');
} finally {
  await context.close();
}

async function regression(sidebar, options) {
  const base = fileURLToPath(new URL('./evidence/', import.meta.url));
  await mkdir(base, { recursive: true });
  const out = await mkdtemp(join(base, 'run-'));
  console.log('Evidence:', out);
  async function capture(page, name) {
    await page.screenshot({ path: join(out, name + '.png'), fullPage: page === options, animations: 'disabled' });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, name + ' horizontal overflow ' + overflow);
    console.log('PASS', name);
  }
  await sidebar.locator('#workspace-tools #bu-memory').waitFor();
  const language = sidebar.locator('#language');
  assert.equal(await language.inputValue(), 'zh-TW');
  const labels = { en: 'Agent', 'zh-CN': '代理任务', 'zh-TW': '代理任務' };
  for (const code of ['en', 'zh-CN', 'zh-TW']) {
    await Promise.all([sidebar.waitForEvent('load'), language.selectOption(code)]);
    await sidebar.locator('#bu-memory').waitFor();
    assert.equal(await language.inputValue(), code);
    assert.equal(await sidebar.locator('[data-tab="agent"]').innerText(), labels[code]);
    await capture(sidebar, 'sidebar-320-' + code);
  }
  await options.reload();
  await options.getByRole('heading', {name: 'Browser Use 設定'}).waitFor();
  for (const selector of ['#base-url', '#model']) assert.equal(await options.locator(selector).inputValue(), '');
  await capture(options, 'settings');
  await options.setViewportSize({ width: 360, height: 800 });
  await capture(options, 'settings-360');
  await options.setViewportSize({ width: 1100, height: 850 });
  const panel = sidebar.locator('#workspace-panel');
  const action = name => panel.getByRole('button', {name, exact: true}).click();
  for (const feature of ['history', 'resume', 'memory', 'skills']) {
    const button = sidebar.locator('#bu-' + feature);
    await button.click();
    await panel.waitFor();
    if (feature === 'history') await panel.locator('input[type=search]').waitFor();
    if (feature === 'resume') await panel.getByText('沒有中斷的任務。').waitFor();
    if (feature === 'memory') {
      const field = panel.getByLabel('記憶內容');
      await field.fill('我喜歡條列摘要');
      await action('儲存');
      await panel.getByText('我喜歡條列摘要', {exact: true}).waitFor();
      await action('編輯');
      await field.fill('我喜歡精簡的條列摘要');
      await action('儲存');
      await panel.getByText('我喜歡精簡的條列摘要', {exact:true}).waitFor();
      await sidebar.reload();
      await button.click();
      await panel.getByText('我喜歡精簡的條列摘要', {exact:true}).waitFor();
      assert.equal(await panel.getByRole('button', {name: '編輯'}).count(), 1);
    }
    if (feature === 'skills') {
      for (const name of ['short-summary', 'list-format']) {
        await action('新增技能');
        await panel.getByLabel('SKILL.md').fill('---\nname: ' + name + '\ndescription: 格式測試\nkeywords: [摘要]\n---\n\n請使用短句。');
        await action('儲存');
        await panel.getByRole('checkbox', {name}).check();
      }
      assert.equal(await panel.locator('input:checked').count(), 2);
    }
    await capture(sidebar, feature);
    if (feature === 'memory') {
      const toggle = panel.getByRole('checkbox');
      await toggle.uncheck();
      await panel.locator('section:not([inert])').waitFor();
      await sidebar.reload();
      await button.click();
      await panel.getByText('我喜歡精簡的條列摘要', {exact:true}).waitFor();
      assert.equal(await toggle.isChecked(), false);
      await capture(sidebar, 'memory-off');
      await toggle.check();
      await panel.locator('section:not([inert])').waitFor();
      assert.ok(await toggle.isChecked());
      sidebar.once('dialog', dialog => dialog.message() === '刪除此記憶？' ? dialog.accept() : dialog.dismiss());
      await action('刪除');
      await panel.getByText('尚無記憶。').waitFor();
      console.log('PASS memory off/reload/on/delete');
    }
    if (feature === 'skills') await importSkill(sidebar, panel, capture);
    await button.click();
    await panel.waitFor({state: 'hidden'});
  }
  await sidebar.locator('#file-input').setInputFiles({name: 'example.txt', mimeType: 'text/plain', buffer: Buffer.from('文字附件驗收')});
  await sidebar.waitForFunction(() => document.querySelector('#input').value.includes('文字附件驗收'));
  console.log('PASS UTF-8 text attachment');
  await sidebar.locator('#input').fill('');
  await sidebar.bringToFront();
  await sidebar.locator('#file-input').setInputFiles(join(out, 'sidebar-320-zh-TW.png'));
  await sidebar.locator('#attachments img').waitFor();
  await sidebar.waitForFunction(() => document.querySelector('#attachments img')?.naturalWidth > 0);
  await capture(sidebar, 'image-preview');
  await sidebar.locator('#attachments .attachment-remove').click();
  await sidebar.locator('#attachments').waitFor({state:'hidden'});
  console.log('PASS actual PNG attach, preview and removal');
  await markdown(sidebar, capture);
  if (process.env.BU_LOCAL_URL) await liveChat(sidebar, options, capture);
  else console.log('SKIP live model: BU_LOCAL_URL not specified');
}

async function importSkill(sidebar, panel, capture) {
  const name = 'qa-writing';
  const src = '---\nname: qa-writing\ndescription: 整理句子\nkeywords: [conciseness]\n---\n\nUse a short sentence.';
  const chooser = sidebar.waitForEvent('filechooser');
  await panel.getByText('匯入 SKILL.md', {exact:true}).click();
  await (await chooser).setFiles({name:'SKILL.md', mimeType:'text/markdown', buffer: Buffer.from(src)});
  const field = panel.getByLabel('SKILL.md');
  await field.waitFor();
  assert.equal(await field.inputValue(), src);
  await capture(sidebar, 'skill-import');
  const save = () => panel.getByRole('button', {name:'儲存', exact:true}).click();
  await save();
  const card = panel.locator('article').filter({hasText:name});
  const act = label => card.getByRole('button', {name:label, exact:true}).click();
  await act('編輯');
  await field.fill(src.replace('整理句子', '精簡句子'));
  await save();
  await card.getByText('精簡句子').waitFor();
  await act('停用');
  await card.locator('input:disabled').waitFor();
  await capture(sidebar, 'skill-disabled');
  await act('啟用');
  await card.locator('input:enabled').waitFor();
  assert.equal(await card.getByRole('checkbox').isChecked(), false);
  console.log('PASS SKILL.md file import, edit and disable/enable');
}

async function markdown(sidebar, capture) {
  // Exercise the production renderer directly, not a model response or simulated transport.
  const code = 'const area = 4 * 7;';
  const fence = String.fromCharCode(96).repeat(3);
  const input = ['# Markdown 測試', '| 項目 | 數值 |', '| --- | --- |', '| 面積 | **28** |',
    fence + 'js', code, fence, '<b>純文字</b>'].join('\n');
  await sidebar.evaluate(async input => {
    const {renderMarkdown} = await import(chrome.runtime.getURL('sidepanel/extras.js'));
    const fixture = document.createElement('article');
    fixture.id = 'qa-renderer';
    document.querySelector('#messages').append(fixture);
    renderMarkdown(fixture, input);
  }, input);
  const box = sidebar.locator('#qa-renderer');
  assert.equal(await box.locator('pre code').textContent(), code);
  assert.equal(await box.locator('table td strong').textContent(), '28');
  assert.equal(await box.locator('th').count(), 2);
  assert.equal(await box.locator('b').count(), 0);
  await box.getByText('<b>純文字</b>', {exact:true}).waitFor();
  await box.getByRole('button', {name:'複製'}).click();
  await box.getByText('已複製', {exact:true}).waitFor();
  await capture(sidebar, 'markdown-copy');
  await box.evaluate(el => el.remove());
  console.log('PASS real Markdown module: table, code, literal HTML and resolved clipboard write');
}

async function liveChat(sidebar, options, capture) {
  const endpoint = new URL(process.env.BU_LOCAL_URL);
  assert.ok(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1' &&
    !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash &&
    /^\/v1\/?$/.test(endpoint.pathname), 'Only a local, credential-free http://127.0.0.1:PORT/v1 service is supported');
  await options.locator('#provider-name').fill('Local QA');
  await options.locator('#base-url').fill(endpoint.href);
  await options.locator('#base-url').blur();
  await options.locator('#discovery.ok').waitFor({timeout: 20000});
  const models = options.locator('#model-list');
  const [id] = await models.selectOption(process.env.BU_MODEL || {index: 1});
  assert.ok(id && await options.locator('#model').inputValue() === id);
  await options.locator('#vision').uncheck();
  await options.locator('#ctx-window').fill('8000');
  await options.locator('#test').click();
  await options.locator('#test-status.ok').waitFor({timeout: 90000});
  await capture(options, 'connection');
  await options.locator('#save').click();
  await options.locator('#status.ok').waitFor();
  const original = await options.locator('#provider').inputValue();
  assert.ok(original);
  await options.locator('#add-provider').click();
  await options.locator('#provider-name').fill('Local secondary');
  await options.locator('#base-url').fill(endpoint.href);
  await options.locator('#model').fill(id);
  await options.locator('#save').click();
  await options.locator('#status.ok').waitFor();
  assert.notEqual(await options.locator('#provider').inputValue(), original);
  await options.locator('#provider').selectOption(original);
  await options.locator('#save').click();
  await options.locator('#status.ok').waitFor();
  await options.reload();
  await options.waitForFunction(model => document.querySelector('#model')?.value === model, id);
  assert.equal(await options.locator('#provider').inputValue(), original);
  console.log('PASS provider discovery, connection, switching and persistence');

  await sidebar.bringToFront();
  await sidebar.locator('#include-page').uncheck();
  // Independent, read-only observer. No overrides, injected messages or saved prompt data.
  await sidebar.evaluate(() => {
    const port = chrome.runtime.connect({ name: 'bu-stream' });
    const metrics = window.qaMetrics = { tokens: 0, completed: 0, stopped: 0, errors: 0, usage: 0 };
    port.onMessage.addListener(evt => {
      if (evt.runKind !== 'chat') return;
      if (evt.type === 'token') metrics.tokens++;
      if (evt.type === 'context:usage' && evt.prompt > 0 && evt.completion > 0) metrics.usage++;
      if (evt.type === 'context:usage' && evt.compacted) {
        const {before, prompt, completion, limit} = evt;
        metrics.compact = {before, prompt, completion, limit};
      }
      if (evt.type === 'run:end') {
        if (evt.aborted) metrics.stopped++;
        else if (evt.error) metrics.errors++;
        else metrics.completed++;
      }
    });
    window.qaPort = port;
  });
  async function waitForRun(field, count) {
    await sidebar.waitForFunction(({field, count}) => window.qaMetrics[field] >= count || window.qaMetrics.errors,
      {field, count}, { timeout: 90000 });
    const metrics = await sidebar.evaluate(() => window.qaMetrics);
    console.log('Chat events', metrics);
    assert.equal(metrics.errors, 0);
    return metrics;
  }
  const prompt = 'What color is a ripe orange?';
  await sidebar.locator('#input').fill(prompt);
  await sidebar.locator('#send').click();
  const first = await waitForRun('completed', 1);
  assert.ok(first.tokens > 0 && first.usage > 0);
  await sidebar.locator('.msg.assistant .body').filter({hasText: /\S/}).first().waitFor({timeout: 90000});
  await sidebar.locator('.msg.user .extra-actions').waitFor({state: 'attached'});
  const usage = await sidebar.locator('#workspace-status').innerText();
  for (const label of ['short-summary', 'list-format', '已套用', '8,000']) assert.ok(usage.includes(label), label);
  await capture(sidebar, 'chat');
  await sidebar.locator('#bu-regenerate').click();
  await waitForRun('completed', 2);
  assert.equal(await sidebar.locator('.msg.user').count(), 1);
  assert.equal(await sidebar.locator('.msg.assistant').count(), 1);
  await sidebar.getByRole('button', {name:'編輯', exact:true}).click();
  const edited = prompt + ' One word only.';
  await sidebar.getByLabel('編輯訊息').fill(edited);
  sidebar.once('dialog', dialog => dialog.type() === 'confirm' ? dialog.accept() : dialog.dismiss());
  await sidebar.getByRole('button', {name:'重新傳送', exact:true}).click();
  await waitForRun('completed', 3);
  assert.equal(await sidebar.locator('.msg.user .body').innerText(), edited);
  assert.equal(await sidebar.locator('.msg.assistant').count(), 1);
  await capture(sidebar, 'edited-chat');
  await sidebar.locator('#input').fill('Write a very long story about a mountain lake.');
  await sidebar.locator('#send').click();
  await sidebar.locator('#bu-stop').click();
  await waitForRun('stopped', 1);
  console.log('PASS live tokens, usage, skills, regeneration, edit/resend and stop');
  await sidebar.locator('#btn-clear').click();
  await sidebar.locator('.msg.user').waitFor({state:'detached'});
  await sidebar.locator('#bu-history').click();
  const search = sidebar.locator('.extra-history input[type=search]');
  await search.fill('orange');
  const row = sidebar.locator('.extra-thread').filter({hasText: prompt});
  await row.waitFor();
  sidebar.once('dialog', dialog => dialog.type() === 'prompt' ? dialog.accept('QA') : dialog.dismiss());
  await row.getByRole('button', {name: '分類', exact: true}).click();
  await row.locator('small').filter({hasText:'QA'}).waitFor();
  await search.fill('absent-555');
  await row.waitFor({state:'detached'});
  await search.fill('QA');
  await row.waitFor();
  await capture(sidebar, 'history-search');
  await row.locator(':scope > button').click();
  await sidebar.locator('.msg.user .body').filter({hasText:edited}).first().waitFor();
  await sidebar.locator('.msg.assistant .body').first().waitFor();
  console.log('PASS live response, history search, category and restore');
  await sidebar.locator('#btn-clear').click();
  await sidebar.locator('.msg.user').waitFor({state:'detached'});
  await sidebar.locator('#bu-skills').click();
  const panel = sidebar.locator('#workspace-panel');
  for (const name of ['short-summary', 'list-format', 'qa-writing']) {
    await panel.getByRole('checkbox', {name}).uncheck();
  }
  await sidebar.locator('#bu-skills').click();
  async function send(text, count) {
    await sidebar.locator('#input').fill(text);
    await sidebar.locator('#send').click();
    return waitForRun('completed', count);
  }
  const status = sidebar.locator('#workspace-status');
  await send('/skill qa-writing Say hello.', 4);
  assert.match(await status.innerText(), /^qa-writing · 已套用/);
  await capture(sidebar, 'slash-skill');
  await send('What is conciseness?', 5);
  assert.match(await status.innerText(), /^qa-writing · 已套用/);
  await capture(sidebar, 'automatic-skill');
  await sidebar.locator('#bu-skills').click();
  const card = panel.locator('article').filter({hasText:'qa-writing'});
  sidebar.once('dialog', dialog => dialog.message().includes('qa-writing') ? dialog.accept() : dialog.dismiss());
  await card.getByRole('button',{name:'刪除'}).click();
  await card.waitFor({state:'detached'});
  assert.equal(await panel.locator('article').count(), 2);
  await sidebar.locator('#bu-skills').click();
  console.log('PASS explicit and automatic skills and deletion');
  // Large fixed-width blank field crosses the estimator threshold without costly generation.
  const {compact} = await send('Reply briefly. Ignore this padded field: [' + ' '.repeat(22500) + '] End.', 6);
  assert.ok(compact && compact.before > 6000 && compact.prompt < compact.before && compact.limit === 8000);
  const stats = await status.innerText();
  assert.match(stats, /已壓縮/);
  assert.ok(stats.includes(String(compact.before)) && stats.includes('8,000') && !stats.includes('qa-writing'));
  await capture(sidebar, 'compaction');
  console.log('PASS compaction, usage and reset of skill status');
}
