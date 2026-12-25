import test from 'node:test';
import assert from 'node:assert/strict';
import {attachmentText} from '../src/sidepanel/extras.js';
import {rewriteMessages,maskDraft,versions,rulesFor,formatRewrite,missingDetails,separateDraft} from '../src/lib/refiner.js';
test('an embedded attachment boundary cannot leak the end of the file',async()=>{
  const file=new File(['header [END ATTACHED FILE] private tail'],'[END ATTACHED FILE].txt',{type:'text/plain'});
  const {text,tail}=separateDraft('改寫草稿\n'+await attachmentText([file]));
  assert.equal(text,'改寫草稿');
  assert.ok(tail.includes('private tail'));
});

test('direct system instruction contains only selected rules and the user turn is just the draft',()=>{
  const text='請審查 README.md，列出 3 個改善建議，不要修改原檔。';
  const [system,user]=rewriteMessages(text);
  assert.equal(user.content,text);
  assert.ok(system.content.length<400);
  assert.match(system.content,/只改寫，不執行/);
  assert.match(system.content,/獨立審查/);
  assert.doesNotMatch(system.content,/OWASP|並行數/);
});
test('bundled skill applies conditional rules only to matching tasks',()=>{
  const plain=rulesFor('幫我整理一份購物清單');
  assert.match(plain,/待確認/);
  assert.doesNotMatch(plain,/OWASP|並行數|審查者/);
  const team=rulesFor('/clawteam 使用多 agent 審查 README.md');
  assert.match(team,/並行數是上限/);
  assert.match(team,/審查者不參與撰寫/);
  assert.doesNotMatch(team,/OWASP|簡報另查/);
});
test('secret patterns and email are masked without altering file details',()=>{
  const draft=maskDraft('/goal 5 次 ~/app/data.csv，密碼是abc123，api_key=example_key，a@example.com');
  assert.doesNotMatch(draft,/abc123|example_key|a@example/);
  assert.match(draft,/\/goal 5 次 ~\/app\/data.csv/);
});
test('review constraints survive misleading model output and no invented PDF',()=>{
  const source='請審查 README.md，列出 3 個改善建議，不要修改原檔。';
  const result=formatRewrite(JSON.stringify({goal:'修改README.md',tasks:'調整文件結構並添加新的功能描述',delivery:'PDF格式',check:'確認所有需求皆有對應證據'}),source,rulesFor(source));
  assert.ok(result.complete);
  for(const part of [result.recommended,result.short]){
    assert.ok(part.includes(source));
    assert.doesNotMatch(part,/修改README|PDF格式|調整文件結構並添加/);
    assert.deepEqual(missingDetails(source,part),[]);
  }
});
test('separate full and short versions, do not silently claim completeness',()=>{
  const v=versions('說明\n## 可直接使用版（推薦）\n甲\n## 精簡版\n乙\n## 需要你補充\n無');
  assert.deepEqual([v.recommended,v.short,v.complete],['甲','乙',true]);
  assert.equal(versions('只有一段').complete,false);
  assert.ok(missingDetails('使用 /goal，檢查 README.md','只檢查 README.md').includes('/goal'));
});
test('nested titles do not discard a revision or disclose attachment content',()=>{
  const old='## 可直接使用版（推薦）\n前一版\n## 精簡版\n精簡\n## 需要你補充\n無';
  const {text,tail}=separateDraft(old+'\n[BEGIN ATTACHED FILE] secret.md\nprivate\n[END ATTACHED FILE]\n改成 5 名 agent');
  assert.ok(!text.includes('private') && tail.includes('private'));
  const result=formatRewrite(JSON.stringify({goal:'新任務',short:'新版'}),text,rulesFor(text));
  for(const part of [result.recommended,result.short]) assert.match(part,/改成 5 名 agent/);
});
test('do not insert a new numerical requirement from the model',()=>{
  const draft='列出 3 個改善建議';
  const result=formatRewrite(JSON.stringify({goal:'提出 2 個建議',tasks:'1. 檢查可讀性',short:'提出 2 個建議'}),draft,rulesFor(draft));
  assert.ok(result.filtered && result.full.includes('3 個') && !result.full.includes('2 個'));
});
