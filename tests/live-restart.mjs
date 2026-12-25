// Run only in an isolated profile with a real local llama_cpp.server installation.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const src=fileURLToPath(new URL('../src/',import.meta.url));
const profile=await mkdtemp(join(tmpdir(),'bu-restart-'));
const {BU_PYTHON,BU_GGUF}=process.env;
assert.ok(BU_PYTHON && BU_GGUF,'Set BU_PYTHON and BU_GGUF');
const baseUrl='http://127.0.0.1:18638/v1';
const apiKey=randomBytes(32).toString('hex');
const model='local-inference';
const server=spawn(BU_PYTHON,['-m','llama_cpp.server','--model',BU_GGUF,'--model_alias',model,
  '--host','127.0.0.1','--port','18638','--n_ctx','8192','--verbose','false'],
  {stdio:['ignore','ignore','pipe'],env:{...process.env,API_KEY:apiKey}});
const errors=[];
let browser;
async function launch(){
  browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,
    args:['--disable-extensions-except='+src,'--load-extension='+src]});
  browser.on('weberror',e=>errors.push(e.error().name));
  const worker=browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker');
  const tab=await browser.newPage();
  await tab.goto(new URL('sidepanel/index.html',worker.url()).href);
  await tab.locator('#bu-resume').waitFor();
  await tab.bringToFront();
  return tab;
}
try {
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Local model startup timed out')),60000);
    server.on('exit',()=>{clearTimeout(timer);reject(new Error('Model server exited'));});
    server.stderr.on('data',data=>{if(String(data).includes('Uvicorn running')){clearTimeout(timer);resolve();}});
  });
  assert.equal((await fetch(baseUrl+'/models')).status,401);
  let tab=await launch();
  const checks=await tab.evaluate(async ({baseUrl,model,apiKey})=>{
    const p=await import('../lib/providers.js');
    // Migrate a real working endpoint from the old persisted format.
    await chrome.storage.local.set({llmConfig:{apiKey,baseUrl,model,compactPercent:50,contextWindowTokens:8000,maxSteps:1}});
    const cfg=await p.getLlmConfig();
    const list=await p.discoverModels(cfg);
    const stored=(await chrome.storage.local.get('llmConfig')).llmConfig;
    let denied=false;
    try {await p.discoverModels({...cfg});} catch(e){denied=!e.message.includes(apiKey);}
    return [list.includes(model),stored.version===2,!!stored.providers[0].secret,
      !JSON.stringify([cfg,stored]).includes(apiKey),denied];
  },{baseUrl,model,apiKey});
  assert.deepEqual(checks,[true,true,true,true,true]);
  console.log('PASS authenticated model discovery, 401, migration, encrypted storage, no plaintext snapshot');
  const options=await browser.newPage();
  await options.goto(new URL('../options/options.html',tab.url()).href);
  await options.locator('#discovery.ok').waitFor();
  const field=options.locator('#api-key');
  assert.equal((await field.inputValue()).length,0);
  assert.ok((await field.getAttribute('placeholder')).includes('••'));
  await options.locator('#add-provider').click();
  await options.locator('#base-url').fill(baseUrl);
  await field.fill(apiKey);
  await field.blur();
  await options.locator('#discovery.ok').waitFor();
  await options.locator('#model-list').selectOption(model);
  await options.locator('#ctx-window').fill('8000');
  await options.locator('#compact-percent').fill('50');
  await options.locator('#max-steps').fill('1');
  for(let pass=0;pass<2;pass++) {
    await options.locator('#save').click();
    await options.locator('#status.ok').waitFor();
    await options.reload();
    await options.locator('#discovery.ok').waitFor();
    assert.equal((await field.inputValue()).length,0);
    assert.ok((await field.getAttribute('placeholder')).includes('••'));
  }
  await options.close();
  await tab.bringToFront();
  console.log('PASS settings UI: new key saved, masked, blank resave retains key and auth after reload');
  await tab.locator('#include-page').uncheck();
  await tab.locator('#input').fill('I prefer concise replies. Please answer briefly.');
  await tab.locator('#send').click();
  await tab.locator('.msg.assistant').waitFor();
  await tab.waitForFunction(()=>document.querySelector('#bu-stop').hidden);
  const projectText=await readFile(new URL('../README.md',import.meta.url),'utf8');
  await tab.locator('#input').fill('Summarize in one word.\n[BEGIN ATTACHED FILE]\n'+projectText.repeat(4));
  await tab.locator('#send').click();
  await tab.locator('#workspace-status').filter({hasText:/已壓縮|Compacted/}).waitFor();
  await tab.locator('#bu-stop').click();
  await tab.waitForFunction(()=>document.querySelector('#bu-stop').hidden);
  console.log('PASS actual oversized input triggered compaction and stop');
  const isolated=await browser.newPage();
  await isolated.goto(tab.url());
  await isolated.locator('#bu-memory').waitFor();
  await isolated.locator('#bu-memory').click();
  await isolated.locator('#workspace-panel').getByText(/I prefer concise replies/i).first().waitFor();
  assert.equal(await isolated.locator('.msg.user').count(),0);
  await isolated.close();
  await tab.bringToFront();
  await tab.locator('.msg.user').first().waitFor();
  console.log('PASS automatic memory capture and separate tab histories');
  await tab.locator('[data-tab=agent]').click();
  await tab.locator('#input').fill('Only reply in text. Do not use any tools. Describe a lake.');
  await tab.locator('#send').click();
  await tab.locator('#btn-abort').click();
  await tab.locator('#btn-abort').waitFor({state:'hidden'});
  await tab.waitForFunction(async()=>!!(await chrome.storage.local.get('agentCheckpointsV1')).agentCheckpointsV1?.length);
  await browser.close();
  tab=await launch();
  const persistent=await tab.evaluate(async ()=>{
    const p=await import('../lib/providers.js');
    const cfg=await p.getLlmConfig();
    const {memoryContext}=await import('../lib/memories.js');
    const rows=await (await import('../lib/history.js')).readHistory();
    return [(await p.discoverModels(cfg)).includes(cfg.model),rows.length>0,
      /concise/i.test(await memoryContext('How should you answer?',{extract:false}))];
  });
  assert.deepEqual(persistent,[true,true,true]);
  await tab.locator('#bu-resume').click();
  const restore=tab.locator('#workspace-panel').getByRole('button',{name:/在此繼續|Resume here/});
  await restore.waitFor();
  assert.equal(await restore.count(),1);
  tab.once('dialog',d=>d.accept());
  await restore.click();
  await tab.locator('#view-agent.active').waitFor();
  await tab.locator('#agent-log').getByText(/Describe a lake/).first().waitFor();
  await tab.locator('#btn-abort').waitFor({state:'hidden',timeout:90000});
  const completed=await tab.evaluate(async()=>!(await chrome.storage.local.get('agentCheckpointsV1')).agentCheckpointsV1.length);
  console.log('PASS restart: authenticated provider, archive, memory recall, explicit checkpoint restore; completed:',completed);
  assert.ok(completed,'The model must support the agent request and complete the run');
  assert.deepEqual(errors,[]);
} finally {
  if(browser) await browser.close();
  server.kill('SIGTERM');
}
