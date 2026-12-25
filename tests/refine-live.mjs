import {createRequire} from 'node:module';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const src=fileURLToPath(new URL('../src/',import.meta.url));
const out=await mkdtemp(fileURLToPath(new URL('./evidence/refine-',import.meta.url)));
console.log(out);
const context=await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(),'bu-refine-')),
  {channel:'chromium',headless:true,viewport:{width:320,height:720},
    args:['--disable-extensions-except='+src,'--load-extension='+src,
      ...(process.env.BU_NO_PIP?['--disable-blink-features=DocumentPictureInPictureAPI']:[])]});
try {
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  const calls=[];
  let skillReads=0;
  page.on('request',r=>{
    if(r.url().endsWith('/prompt-refiner/SKILL.md')) skillReads++;
    if(r.url().endsWith('/chat/completions')) calls.push(r.postDataJSON());
  });
  await page.goto(new URL('sidepanel/index.html',worker.url()).href);
  const $=s=>page.locator('#'+s);
  await $('bu-memory').waitFor();
  assert.ok(await $('refine').isDisabled());
  const attachment='\n\n[BEGIN ATTACHED FILE] note.txt\nATTACHMENT_PRIVATE\n[END ATTACHED FILE]';
  const draft='幫我改寫提示詞：請審查 README.md，列出 3 個改善建議，不要修改原檔。'+attachment;
  await $('input').fill(draft);
  await $('refine').click();
  await page.waitForFunction(()=>document.querySelector('#refine-retry').textContent==='重新改寫');
  assert.ok(await $('refine-apply').isDisabled());
  await page.keyboard.press('Escape');
  assert.equal(await $('input').inputValue(),draft);
  await page.evaluate(async()=>{
    const {setLlmConfig}=await import('../lib/providers.js');
    await setLlmConfig({baseUrl:'http://127.0.0.1:18639/v1',model:'qwen-local',contextWindowTokens:8000});
  });
  for(const [lang,title] of [['en','Rewrite'],['zh-CN','改写提示词'],['zh-TW','改寫提示詞']]){
    await Promise.all([page.waitForEvent('load'),$('language').selectOption(lang)]);
    await $('bu-memory').waitFor();
    assert.equal(await $('refine').textContent(),title);
    await $('input').fill(draft);
    await page.screenshot({path:join(out,lang+'.png')});
  }
  const started=Date.now();
  await $('refine').click();
  if(process.env.BU_FLOAT){
    const float=async()=>{
      const opened=context.waitForEvent('page',{timeout:8000});
      await $('refine-float').click();
      const child=await opened;
      await child.locator('#refine-output').waitFor({timeout:5000});
      console.log('Floating mode:',await $('refine-dialog').innerText());
      assert.equal(await child.locator('#refine-dialog').evaluate(el=>getComputedStyle(el).display),'flex');
      return child;
    };
    const child=await float();
    await child.locator('#refine-retry').filter({hasText:'重新改寫'}).waitFor({timeout:90000});
    const duringFloat=await context.newPage();
    await duringFloat.bringToFront();
    await child.locator('#refine-tab').waitFor({timeout:5000});
    assert.ok(await child.locator('#refine-apply').isDisabled());
    await child.screenshot({path:join(out,'floating-away.png')});
    await page.bringToFront();
    await child.locator('#refine-tab').waitFor({state:'hidden',timeout:5000});
    await duringFloat.close();
    assert.ok(await child.locator('#refine-apply').isEnabled());
    await child.screenshot({path:join(out,'floating.png')});
    const content=await child.locator('#refine-output').inputValue();
    assert.ok(content.includes('README.md'));
    const edits=content+'\n我的編輯';
    await child.locator('#refine-output').fill(edits);
    await child.locator('#refine-float').click();
    await $('refine-output').waitFor();
    assert.equal(await $('refine-output').inputValue(),edits);
    const second=await float();
    await second.close();
    await $('refine-output').waitFor({timeout:6000});
    assert.equal(await $('refine-output').inputValue(),edits);
    console.log('PASS float during generation, dock, preserve edited draft on window close');
  }
  if(process.env.BU_SWITCH_TABS){
    const other=await context.newPage();
    await other.bringToFront();
    await $('refine-tab').waitFor({state:'visible',timeout:5000});
    assert.ok(await $('refine-dialog').isVisible());
    await page.waitForFunction(()=>document.querySelector('#refine-retry').textContent==='重新改寫',null,{timeout:150000,polling:100});
    assert.ok(await $('refine-apply').isDisabled());
    await page.screenshot({path:join(out,'away.png')});
    await page.bringToFront();
    await $('refine-apply').waitFor();
    await $('refine-tab').waitFor({state:'hidden'});
    const edits=(await $('refine-output').inputValue())+'\n保留我的編輯';
    await $('refine-output').fill(edits);
    await other.bringToFront();
    await $('refine-tab').waitFor();
    await page.bringToFront();
    await $('refine-tab').waitFor({state:'hidden'});
    assert.equal(await $('refine-output').inputValue(),edits);
    await other.close();
    console.log('PASS switch in-flight and after editing, retained dialog and edits, apply locked away from original');
  }
  await page.waitForFunction(()=>document.querySelector('#refine-retry').textContent==='重新改寫',null,{timeout:150000});
  console.log('Rewrite metrics',{elapsedMs:Date.now()-started,characters:calls[0].messages.map(m=>m.content.length),skillReads});
  console.log('Result',await $('refine-note').textContent(),await $('refine-warning').textContent(),
    (await $('refine-output').inputValue()).slice(0,350));
  assert.ok(await $('refine-apply').isEnabled());
  assert.equal(await $('input').inputValue(),draft);
  assert.equal(calls.length,1);
  assert.equal(skillReads,0);
  assert.equal(calls[0].messages[1].content,draft.slice(0,-attachment.length));
  assert.ok(!calls[0].tools && calls[0].messages.length===2 && calls[0].messages[0].content.includes('Prompt Refiner'));
  assert.ok(!calls[0].messages[1].content.includes('[page-context]'));
  assert.ok(!JSON.stringify(calls[0]).includes('ATTACHMENT_PRIVATE'));
  await page.screenshot({path:join(out,'results.png')});
  assert.equal(await $('refine-version').locator('option').count(),3);
  if(await $('refine-version').isVisible()) {
    console.log('Available versions:',await $('refine-version').innerText());
    await $('refine-version').selectOption('recommended');
  }
  const after=await $('refine-output').inputValue();
  assert.ok(after.includes('README.md') && after.includes('3') && after.includes('不要修改原檔'));
  assert.ok(after && after!==draft);
  await $('refine-copy').click();
  if(process.env.BU_FLOAT){
    const open=context.waitForEvent('page',{timeout:6000});
    await $('refine-float').click();
    const child=await open;
    await child.locator('#refine-apply').click();
    await $('refine-dialog').waitFor({state:'hidden'});
    console.log('PASS cross-tab lock and apply directly from floating window');
  } else await $('refine-apply').click();
  assert.equal(await $('input').inputValue(),after+attachment);
  assert.equal(calls.length,1);
  await $('refine-undo').click();
  assert.equal(await $('input').inputValue(),draft);
  await page.locator('[data-tab=agent]').click();
  await $('refine').click();
  await $('refine-retry').click();
  await page.waitForFunction(()=>document.querySelector('#refine-note').textContent.includes('已停止'));
  await $('refine-close').click();
  assert.equal(await $('input').inputValue(),draft);
  assert.equal(await page.locator('.msg.user, .log-entry').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS live rewrite, isolated payload, 3 languages, undo, stop and no task dispatch');
} finally {await context.close();}
