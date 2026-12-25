import { estimateTokens } from './llm.js';
import { estimate, compact } from './context.js';
import { t } from './i18n.js';

export function measure(cfg, input, output, usage) {
  const prompt = usage?.prompt_tokens ?? input;
  const completion = usage?.completion_tokens ?? output;
  const priced = [cfg.inputPrice,cfg.outputPrice].every(n=>Number.isFinite(n) && n>=0) &&
    (cfg.inputPrice > 0 || cfg.outputPrice > 0);
  return {prompt,completion,estimated:!usage,
    cost:priced ? (prompt*cfg.inputPrice+completion*cfg.outputPrice)/1e6 : null};
}

// Keep usage session-scoped. Exact provider counts supersede live estimates.
export function trackUsage(run,cfg,history,tools,emit) {
  const limit = Number(cfg.contextWindowTokens) || 128000;
  const schema = tools?.length ? estimateTokens(JSON.stringify(tools)) : 0;
  const available = limit - schema;
  const messagesBudget = available - Math.min(1024,Math.ceil(limit*.1));
  if (messagesBudget < estimate(history.filter(m=>m.role==='system')) + 128)
    throw new Error(t('Increase the context window for this mode.','此模式需要更大的上下文視窗。','此模式需要更大的上下文窗口。'));
  const result = compact(history,{...cfg,contextWindowTokens:messagesBudget,
    compactPercent:Math.min(100,Math.max(1,((cfg.compactPercent || 75)*limit-100*schema)/messagesBudget))});
  const selected = history.find(m=>m.role==='user' && typeof m.content==='string' && m.content.startsWith('[optional skills]\n'));
  if (selected && !result.messages.some(m=>m.role==='user' && m.content===selected.content))
    throw new Error(t('Skills exceed the available context. Use fewer or shorter skills.', '技能超出可用上下文，請減少技能或縮短內容。','技能超出可用上下文，请减少技能或缩短内容。'));
  if (!result.messages.some(m=>m.role==='user') || result.after>messagesBudget)
    throw new Error(t('Insufficient space. Shorten the input.','空間不足，請縮短輸入。','空间不足，请缩短输入。'));
  const input = result.after + schema;
  let output = 0, usage, last = 0;
  const update = (final=false) => {
    const now = Date.now();
    if (!final && now-last < 160) return;
    last = now;
    const current = measure(cfg,input,Math.ceil(output),usage);
    const previous = run.usage || {tokens:0,cost:0,estimated:false};
    const total = {tokens:previous.tokens+current.prompt+current.completion,
      cost:current.cost==null || previous.cost==null ? null : previous.cost+current.cost,
      estimated:previous.estimated || current.estimated};
    if (final) run.usage = total;
    emit(run,{type:'context:usage',...current,limit,compacted:result.compacted && result.after<result.before,before:result.before+schema,total});
  };
  update();
  function count(text) {
    for(const c of text) output += c.codePointAt(0)>0x2e7f ? 1 : 1/3.5;
    update();
  }
  return {
    cfg,messages:result.messages,tools,signal:run.abort.signal,
    onUsage:actual=>{usage=actual;},
    onDelta:content=>{count(content);emit(run,{type:'token',content});},
    onReasoningDelta:count,
    onDone:final=>{
      output = estimateTokens(final);
      update(true);
      run.messages.push(final);
    }
  };
}
