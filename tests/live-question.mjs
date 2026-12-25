// Real forced-function inference -> production checkpoint -> two browser restarts.
// Both servers must be local. No simulated tool output or browser storage adapters.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { streamChat } from '../src/lib/llm.js';
import { toolsFor } from '../src/lib/tools.js';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const profile=await mkdtemp(join(tmpdir(),'bu-question-'));
const src=fileURLToPath(new URL('../src/',import.meta.url));
const provider={baseUrl:'http://127.0.0.1:18640/v1',model:'qwen-tools'};
const responder={baseUrl:'http://127.0.0.1:18637/v1',model:'smol-local',contextWindowTokens:8000,maxSteps:2};
const name='browser_ask_user';
const task='Ask me which color I prefer. After my reply, acknowledge in plain text without tools.';
const messages=[{role:'user',content:task}];
const reply=await streamChat({cfg:provider,messages,tools:toolsFor(provider).filter(t=>t.function.name===name),
  toolChoice:{type:'function',function:{name}},signal:AbortSignal.timeout(45000)});
assert.equal(reply.tool_calls.length,1);
assert.equal(reply.tool_calls[0].function.name,name);
const {question}=JSON.parse(reply.tool_calls[0].function.arguments);
assert.ok(question?.trim());
console.log('PASS real streamed browser_ask_user function and JSON question');
let browser;
async function open(){
  browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,
    viewport:{width:360,height:800},args:['--disable-extensions-except='+src,'--load-extension='+src]});
  const worker=browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const tab=await browser.newPage();
  await tab.goto(new URL('sidepanel/index.html',worker.url()).href);
  await tab.locator('#bu-resume').waitFor();
  await tab.bringToFront();
  return tab;
}
try {
  let tab=await open();
  await tab.evaluate(async ({responder,messages,reply,question,task})=>{
    const p=await import('../lib/providers.js');
    await p.setLlmConfig(responder);
    const {savePoint}=await import('../lib/context.js');
    await savePoint({task,step:1,awaitingQuestion:question,messages:[...messages,reply]});
  },{responder,messages,reply,question,task});
  for(let i=0;i<2;i++){
    await browser.close();
    tab=await open();
    await tab.locator('#bu-resume').click();
    tab.once('dialog',d=>d.accept());
    await tab.locator('#workspace-panel').getByRole('button',{name:/在此繼續|Resume here/}).click();
    await tab.locator('#ask-user-row').waitFor();
    assert.equal(await tab.locator('#ask-q').textContent(),question);
    assert.equal(await tab.locator('.log-entry.tool').count(),0);
    assert.equal(await tab.locator('#workspace-status').textContent(),'');
  }
  console.log('PASS waiting question survives two real browser relaunches without auto-answering');
  const out=await mkdtemp(fileURLToPath(new URL('./evidence/wait-',import.meta.url)));
  await tab.screenshot({path:join(out,'waiting.png')});
  console.log('Evidence:',out);
  // Removing the active provider makes a fresh request impossible; the running
  // task must still be able to use its original response provider.
  await tab.evaluate(async()=>{
    const p=await import('../lib/providers.js');
    await p.removeProvider((await p.getLlmConfig()).providerId);
  });
  await tab.locator('#ask-input').fill('Blue.');
  await tab.locator('#ask-send').click();
  await tab.locator('#ask-user-row').waitFor({state:'hidden'});
  await tab.locator('#btn-abort').waitFor({state:'hidden',timeout:90000});
  await tab.screenshot({path:join(out,'answered.png')});
  assert.equal(await tab.locator('.log-entry.error').count(),0);
  assert.equal(await tab.locator('.log-entry.streaming').count(),0);
  assert.doesNotMatch(await tab.locator('.log-entry.final').last().innerText(),/<tool_call>|functions\.browser_/);
  assert.equal(await tab.evaluate(async()=>(await (await import('../lib/context.js')).listPoints()).length),0);
  console.log('PASS answered using pinned configuration; successful task removes checkpoint');
} finally { if(browser) await browser.close(); }
