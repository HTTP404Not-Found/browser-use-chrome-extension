import assert from 'node:assert/strict';
import test from 'node:test';
import {measure,trackUsage} from '../src/lib/usage.js';
import {toolsFor} from '../src/lib/tools.js';
import {AGENT_SYSTEM_PROMPT} from '../src/lib/prompts.js';

test('reported usage takes precedence, no cost without explicit rates',()=>{
  assert.deepEqual(measure({},80,3),{prompt:80,completion:3,cost:null,estimated:true});
  const u=measure({inputPrice:2,outputPrice:6},80,3,{prompt_tokens:100,completion_tokens:20});
  assert.equal(u.estimated,false);
  assert.equal(u.cost,0.00032);
});
test('multi-step agent totals include all calls, schema and system stay in budget',()=>{
  const cfg={contextWindowTokens:8000,compactPercent:50,inputPrice:2,outputPrice:4};
  const history=[{role:'system',content:AGENT_SYSTEM_PROMPT},{role:'user',content:'Inspect the page.'}];
  const run={abort:new AbortController(),messages:history.slice()};
  const events=[];
  for(let i=0;i<2;i++){
    const q=trackUsage(run,cfg,history,toolsFor(cfg),(_,evt)=>events.push(evt));
    assert.equal(q.messages[0].content,AGENT_SYSTEM_PROMPT);
    assert.ok(events.at(-1).prompt<8000);
    q.onUsage({prompt_tokens:7000,completion_tokens:10});
    q.onDone({role:'assistant',content:'Done.'});
  }
  assert.equal(events.at(-1).total.tokens,14020);
  assert.equal(events.at(-1).total.cost,0.02808);
  assert.equal(events.at(-1).total.estimated,false);
});
test('never report a partially transmitted skill as applied',()=>{
  const run={abort:new AbortController(),messages:[]};
  const user=content=>({role:'user',content});
  const history=[{role:'system',content:'Answer.'},user('Original task'),user('[optional skills]\n'+'x'.repeat(42000)),user('latest')];
  assert.throws(()=>trackUsage(run,{contextWindowTokens:8000},history,null,()=>{}),/技能|Skills/);
});
