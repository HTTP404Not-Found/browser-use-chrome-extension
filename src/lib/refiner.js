import {getLlmConfig, streamChat, estimateTokens} from './llm.js';
import {t} from './i18n.js';

export function separateDraft(value) {
  const files=[];
  const text=value.replace(/\[BEGIN ATTACHED FILE\][\s\S]*?(?:\[END ATTACHED FILE\]|$)/g,block=>{
    files.push(block);
    return '\n';
  }).trim();
  return {text,tail:files.length?'\n\n'+files.join('\n\n'):''};
}

// Minimize obvious secrets before sending the draft. This is not a DLP scanner.
export function maskDraft(text) {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,'【請填入】')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|AIza|xox[baprs]-)[\w.\-]{6,}/gi,'【請填入】')
    .replace(/\bBearer\s+[^\s,;，；]+/gi,'Bearer 【請填入】')
    .replace(/((?:api[ _-]?key|password|passwd|secret|access[_-]?token|\btoken|金鑰|密钥|密碼|密码|身分證|手机号|手機號碼)["']?\s*(?:[:=：]|is\b|是)\s*)(?:"[^"]*"|'[^']*'|[^\s,;，；。]+)/gi,'$1【請填入】')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'【請填入】')
    .replace(/\b09\d{2}[- ]?\d{3}[- ]?\d{3}\b/g,'【請填入】');
}

export function versions(answer) {
  const full = maskDraft(answer.trim()).replace(/\r\n?/g,'\n').replace(/^```(?:markdown|md)?\n([\s\S]*)\n```$/i,'$1');
  const heading = /^[ \t]*(?:#{1,4}[ \t]*)?(?:\*\*)?(可直接使用版|精簡版|精简版|需要你補充|需要你补充)(?:[（(]推[薦荐][)）])?(?:\*\*)?[：:]?[ \t]*$/gm;
  const parts = [...full.matchAll(heading)];
  const a = parts.find(x=>x[1]==='可直接使用版');
  const b = parts.find(x=>x.index>a?.index && x[1].startsWith('精'));
  const c = parts.find(x=>x.index>b?.index && x[1].startsWith('需要'));
  return {full, recommended:a && b ? full.slice(a.index+a[0].length,b.index).trim() : '',
    short:b && c ? full.slice(b.index+b[0].length,c.index).trim() : '',
    complete:!!(a && b && c && full.slice(0,a.index).trim() && full.slice(c.index+c[0].length).trim())};
}

export function missingDetails(draft,output) {
  const values=maskDraft(draft).match(/\/(?:goal|clawteam)\b|(?:~?\/|\.\.?\/)[^\s，。；、！？`"'<>]+|[\w.-]+\.[a-zA-Z]{1,8}\b|\d+(?:\.\d+)?%?/g) || [];
  return [...new Set(values)].filter(s=>!output.includes(s));
}

// The bundled SKILL.md is the reference, not a runtime dependency.
const CORE = 'Prompt Refiner：只改寫，不執行。用繁體中文整理粵語或中英草稿。合併修訂，以新指示優先；保留路徑、檔名、數字、角色、指令前綴、順序和限制。只改一般錯字。勿假稱查證；矛盾或缺必需資訊先標【請填入】。';
const FORMAT = '只回 JSON 字串欄位：goal 目標和順序、tasks 具體步驟與風險、delivery 交付、check 驗收、short 同義精簡版、missing 必要補充或無。簡潔，勿重複規則。';
const COMMON = '不刪除或移動現有檔案，調整結構先詢問。未知標待確認，不編造；機密與個資改用佔位符。';
const RULES = [
  [/程式|代码|開發|开发|修復|修复|資料庫|数据库|重構|重构|系統|系统|code|debug|software|database|app\b/i,'先列變更並取得確認，備份或用版本控制，不破壞功能，逐項實測；資料庫變更附遷移與回復方案。'],
  [/安全性|資安|安全檢查|安全检查|security|owasp/i,'依 OWASP 等公認規範，風險依高、中、低分類；未核對條文標需查證。'],
  [/多\s*(?:agent|代理)|agent team|multi[- ]?agent|\/clawteam|\/goal/i,'列出角色、輸入輸出與交接；並行數是上限，不湊數。按完整工作包分配，不自訂最小規模；同包失敗 3 次列待處理。禁止共寫，由主代理整合，遵守總量及費用限制。'],
  [/檢查|审查|審查|审核|審核|交叉驗證|簡報|简报|文件|文檔|报告|報告|review|audit|qa\b|slides?|ppt/i,'交付前獨立審查，審查者不參與撰寫；僅列報告及建議，不直接改檔。按嚴重、中等、輕微分級，退修後複審。'],
  [/簡報|简报|投影片|slides?|ppt/i,'簡報另查字體大小及文字重疊。'],
  [/研究|知識庫|知识库|文獻|文献|research|knowledge base/i,'逐句引用，無來源標待替換。依序蒐集、審查、補強、整合、統一格式與交叉驗證、品審，保留來源編號。'],
  [/簡報|简报|报告|報告|投影片|slides?|ppt|report/i,'逐章讀取來源，使用既有圖片及說明；保留頁數彈性。'],
  [/建環境|建环境|搭建|配置環境|部署|測試|测试|benchmark|testing|set up/i,'先規劃、審查、確認再執行；列出量測方式、重複次數與平均定義。'],
  [/重測|重测|retest/i,'保留原分組編號，逐條轉成可驗證要求。']
];

export function rulesFor(draft) {
  return [COMMON,...RULES.filter(([re])=>re.test(draft)).map(([,line])=>line)].map(line=>'- '+line).join('\n');
}

export function rewriteMessages(safe,rules=rulesFor(safe)) {
  return [{role:'system',content:[CORE,rules,FORMAT].join('\n')},{role:'user',content:safe}];
}

function valueOf(v) {
  if (Array.isArray(v)) return v.map(valueOf).filter(Boolean).join('；');
  if (v && typeof v==='object') return Object.values(v).map(valueOf).filter(Boolean).join('：');
  return typeof v==='string' ? v.trim() : '';
}

export function formatRewrite(raw,draft,rules) {
  let data;
  try {data=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));} catch {return versions(raw);}
  if(!data || typeof data!=='object') return versions(raw);
  const [goal,tasks,delivery,check,short,missing]=['goal','tasks','delivery','check','short','missing'].map(k=>valueOf(data[k]));
  const source=maskDraft(draft).replace(/^(?:幫我|帮我|請|请)?(?:改寫|改写|修改)提示[詞词][：:，,\s]*/,'').trim();
  const readOnly=/唯讀|只讀|只读|不(?:要|得|可)?(?:直接)?(?:修改|更改|改動|改动)|do not (?:modify|edit)|read.only/i.test(source);
  const numbers=text=>text.replace(/^\s*\d+[.)、]\s+/gm,'').match(/\d+(?:\.\d+)?%?/g)||[];
  const allowed=new Set(numbers(source));
  const valid=text=>{
    if(numbers(text).some(n=>!allowed.has(n))) return '';
    if(readOnly && /(?:修改|写入|寫入|更新|改动|改動|删除|刪除|移動|移动|添加|新增|調整|调整|覆寫|覆盖|改寫|更改|更動|变更|變更|edit |modify |write |update |delete |add )/i.test(text)) return '';
    if((text.match(/\b(?:pdf|docx?|xlsx?|pptx?|csv)\b/gi)||[]).some(ext=>!source.toLowerCase().includes(ext.toLowerCase()))) return '';
    return text;
  };
  if(![goal,tasks,short,delivery,check].some(Boolean)) return versions(raw);
  const review=/審查|審核|审核|审查|review|audit/i.test(source);
  const meaningful=text=>text.length>=8 && !/^[\w.\/-]+$/.test(text) ? valid(text) : '';
  const deliver=review && readOnly ? '只交付審查報告與改善建議清單；逐項列出位置、問題、影響及建議做法。' :
    meaningful(delivery)||'依照原始要求逐項交付結果，標明尚待確認的部分。';
  const verify=meaningful(check)||'逐項對照原始需求，列出已完成、未完成與證據。';
  const revision=/^## 可直接使用版/m.test(source) && /^## 需要你[補补]充/m.test(source);
  const original=revision ? '請合併以下需求，若有衝突，以最後追加的指示為準。前版僅作參考：\n'+source.replace(/^#/gm,'> #') :
    (readOnly?'只進行唯讀工作，不得更動原檔。\n':'')+source;
  const action=[valid(goal),meaningful(tasks)].filter(v=>v && v!==source).join('\n');
  const steps=review && readOnly ? '先閱讀指定資料，再逐項檢查一致性、缺漏及風險。僅提出建議，不套用任何變更。'+
    (action?'\n可額外評估的方向（僅供審查）：\n'+action:'') : action||'先確認輸入資料和限制，再按上述需求逐項處理。';
  const body=[original,'### 任務與執行順序',steps,'### 交付格式',deliver,'### 驗收',verify,'### 規則',rules].join('\n\n');
  const summary=valid(short)||valid(goal);
  const concise=(summary && !missingDetails(source,summary).length && !readOnly && !revision ? summary : original)+'\n交付：'+deliver+'\n驗收：'+verify+'\n'+rules.replace(/^- /gm,'').replaceAll('\n',' ');
  const intro='已依原始需求整理執行順序、交付內容與驗收方式。補充規則依據 Prompt Refiner，未查證外部檔案或連結。';
  const full=maskDraft([intro,'## 可直接使用版（推薦）',body,'## 精簡版',concise,'## 需要你補充',missing||'無'].join('\n\n'));
  return {full,recommended:maskDraft(body),short:maskDraft(concise),complete:true,
    filtered:[goal,tasks,delivery,check,short].some(v=>v && !valid(v))};
}

export async function refine(draft,signal,onDelta) {
  const cfg=await getLlmConfig();
  const safe=maskDraft(draft);
  const rules=rulesFor(safe);
  const messages=rewriteMessages(safe,rules);
  if(messages.reduce((n,m)=>n+estimateTokens(m),0)>cfg.contextWindowTokens-1200)
    throw new Error(t('Shorten the draft or increase the context window.','請縮短草稿或調高上下文視窗。','请缩短草稿或调高上下文窗口。'));
  const required=['goal','tasks','delivery','check','short','missing'];
  const responseFormat={type:'json_object'};
  // Local llama.cpp supports an additional schema for constrained decoding.
  if(cfg.baseUrl && ['localhost','127.0.0.1','[::1]'].includes(new URL(cfg.baseUrl).hostname)) {
    responseFormat.schema={type:'object',properties:Object.fromEntries(required.map(k=>[k,{type:'string'}])),required,additionalProperties:false};
  }
  const answer=await streamChat({cfg,messages,signal,onDelta,responseFormat});
  if(!answer.content?.trim() || answer.tool_calls?.length) throw new Error(t('No usable rewrite. Retry.','未收到可用的改寫結果，請重試。','未收到可用的改写结果，请重试。'));
  const result=formatRewrite(answer.content,safe,rules);
  if(!result.complete && /^\s*(?:\{|\[|<名稱>)/.test(result.full))
    throw new Error(t('Invalid model format. Try again or use a stronger model.','模型回傳格式無效，請重試或更換模型。','模型返回格式无效，请重试或更换模型。'));
  return result;
}
