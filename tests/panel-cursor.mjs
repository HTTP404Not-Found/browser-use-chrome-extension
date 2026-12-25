// Real unpacked MV3, local llama_cpp.server documentation and live inference.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const src=fileURLToPath(new URL('../src/',import.meta.url));
const out=await mkdtemp(fileURLToPath(new URL('./evidence/panel-',import.meta.url)));
const profile=await mkdtemp(join(tmpdir(),'bu-panel-'));
const base='http://127.0.0.1:18639';
const browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,
  viewport:{width:320,height:720},args:['--disable-extensions-except='+src,'--load-extension='+src,
    ...(process.env.BU_NO_PIP?['--disable-blink-features=DocumentPictureInPictureAPI']:[])]});
console.log(out);
try{
  browser.setDefaultTimeout(9000);
  const errors=[];
  browser.on('weberror',event=>{errors.push(event.error().message);console.log(event.error().message);});
  const worker=browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const web=await browser.newPage();
  await web.setViewportSize({width:1000,height:720});
  await web.goto(base+'/docs',{timeout:30000});
  const op=web.locator('.opblock').filter({has: web.locator('[data-path="/extras/tokenize"]')}).first();
  const control=op.locator('button.opblock-summary-control');
  await control.waitFor();
  const id=await worker.evaluate(async url=>(await chrome.tabs.query({url}))[0].id,base+'/docs');
  const send=payload=>worker.evaluate(({id,payload})=>chrome.tabs.sendMessage(id,payload,{frameId:0}),{id,payload});
  async function ref(locator){
    assert.ok((await send({type:'snapshot'})).ok);
    const value=Number(await locator.getAttribute('data-bu-ref'));
    assert.ok(value>0);
    return value;
  }
  async function cursor(name,action,target){
    const marker=web.locator('bu-agent-cursor');
    assert.equal(await marker.count(),1);
    assert.equal(await marker.getAttribute('data-action'),action);
    const point=await marker.evaluate(el=>{
      const box=el.getBoundingClientRect();
      return [box.x,box.y,getComputedStyle(el).pointerEvents,el.getAttribute('aria-hidden')];
    });
    assert.deepEqual(point.slice(2),['none','true']);
    if(target){
      const expected=Array.isArray(target)?target:await target.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return [(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2,(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2];
      });
      assert.ok(Math.abs(expected[0]-point[0])<2 && Math.abs(expected[1]-point[1])<2,JSON.stringify([expected,point]));
    }
    await web.screenshot({path:join(out,name+'.png')});
  }
  assert.ok((await send({type:'click',ref:await ref(control),showCursor:true})).ok);
  await cursor('click','click');
  const tryIt=op.getByRole('button',{name:'Try it out'});
  await tryIt.waitFor();
  assert.ok((await send({type:'clickByText',text:'Try it out',exact:true,showCursor:true})).ok);
  await cursor('click-text','click');
  const editor=op.locator('textarea').first();
  await editor.waitFor();
  const text='{"text":"Browser Use"}';
  assert.ok((await send({type:'type',ref:await ref(editor),text,showCursor:true})).ok);
  assert.equal(await editor.inputValue(),text);
  await cursor('input','type',editor);
  await send({type:'agentCursor',hide:true});
  assert.equal(await web.locator('bu-agent-cursor').count(),0);
  await send({type:'type',ref:await ref(editor),text,showCursor:false});
  assert.equal(await web.locator('bu-agent-cursor').count(),0);
  await send({type:'agentCursor',x:400,y:230});
  await cursor('point','click',[400,230]);
  await send({type:'scroll',direction:'up',amount:120,showCursor:true});
  await cursor('scroll','scroll');
  await web.locator('bu-agent-cursor').waitFor({state:'detached',timeout:4000});
  console.log('PASS active content handlers: click, click by text, typing, scroll, coordinate indicator, opt-out, cleanup');
  const page=await browser.newPage();
  await page.goto(new URL('sidepanel/index.html',worker.url()).href);
  await page.locator('#bu-skills').waitFor();
  await page.evaluate(async base=>{
    const p=await import('../lib/providers.js');
    await p.setLlmConfig({baseUrl:base+'/v1',model:'qwen-local',contextWindowTokens:8000,maxSteps:1});
  },base);
  const shot=async (p,n)=>p.screenshot({path:join(out,n+'.png')});
  await page.locator('[data-tab=agent]').click();
  await page.locator('#bu-cursor').click();
  await page.locator('#bu-cursor[aria-pressed=false]').waitFor();
  await page.reload();
  await page.locator('[data-tab=agent]').click();
  await page.locator('#bu-cursor[aria-pressed=false]').waitFor();
  await page.locator('#bu-cursor').click();
  await page.locator('#bu-cursor[aria-pressed=true]').waitFor();
  await page.locator('#input').fill('Keep this draft');
  await shot(page,'agent-320');
  const float=async()=>{
    const opened=browser.waitForEvent('page');
    await page.locator('#btn-float-panel').click();
    const child=await opened;
    await child.locator('#bu-panel.is-floating').waitFor();
    assert.equal(await child.locator('#bu-panel').evaluate(el=>getComputedStyle(el).display),'flex');
    assert.equal(await child.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    console.log(await page.locator('#panel-float-status').textContent());
    return child;
  };
  let win=await float();
  assert.equal(await win.locator('#input').inputValue(),'Keep this draft');
  await shot(win,'floating-agent');
  await win.locator('#include-page').uncheck();
  await win.locator('#input').fill('Only write a plain text description of a lake. Do not use any tools.');
  await win.locator('#send').click();
  await win.locator('#btn-abort').waitFor();
  await win.locator('#btn-abort').click();
  await win.locator('#btn-abort').waitFor({state:'hidden'});
  assert.ok(await win.locator('#agent-log .log-entry').count()>0);
  await shot(win,'floating-agent-stopped');
  console.log('PASS start and stop existing Agent in floating mode');
  await win.locator('[data-tab=chat]').click();
  await win.locator('#bu-skills').waitFor();
  for(const name of ['history','memory','skills','resume']){
    await win.locator('#bu-'+name).click();
    await win.locator('#workspace-panel').waitFor();
    await win.waitForFunction(()=>document.querySelector('#workspace-panel').innerText.length>0);
    await shot(win,'floating-'+name);
    await win.locator('#bu-'+name).click();
  }
  await win.locator('#include-page').uncheck();
  await win.locator('#input').fill('Reply with only one word: hello');
  await win.locator('#send').click();
  await win.locator('.msg.assistant .body').filter({hasText:/\S/}).waitFor({timeout:60000});
  await win.locator('#bu-stop').waitFor({state:'hidden',timeout:60000});
  await shot(win,'floating-chat');
  await win.locator('#input').fill('請審查 README.md，列出 3 個改善建議，不要修改原檔。');
  await win.locator('#refine').click();
  await win.locator('#refine-dialog[open]').waitFor();
  assert.equal(await win.locator('#refine-float').isVisible(),false);
  await win.locator('#refine-retry').filter({hasText:'重新改寫'}).waitFor({timeout:90000});
  await shot(win,'floating-rewrite');
  const rewritten=await win.locator('#refine-output').inputValue();
  await page.locator('#btn-dock-panel').click();
  await page.locator('#bu-panel').waitFor();
  await page.locator('#refine-dialog[open]').waitFor();
  assert.equal(await page.locator('#refine-output').inputValue(),rewritten);
  await page.locator('#refine-close').click();
  assert.match(await page.locator('#input').inputValue(),/README/);
  assert.equal(await page.locator('.msg.assistant').count(),1);
  win=await float();
  await win.locator('#btn-float-panel').click();
  await page.locator('#bu-panel').waitFor();
  win=await float();
  await win.locator('#input').fill('After window close');
  await win.close();
  await page.locator('#bu-panel').waitFor();
  assert.equal(await page.locator('#input').inputValue(),'After window close');
  assert.deepEqual(errors,[]);
  console.log('PASS cursor preference and full floating panel with chat, agent, memory, skills, history, resume, rewrite, dock, close');
} finally {await browser.close();}
