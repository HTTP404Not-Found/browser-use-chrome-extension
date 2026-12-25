import {refine,missingDetails,maskDraft,separateDraft} from '../lib/refiner.js';
import {t} from '../lib/i18n.js';
import {installFloating} from './floating.js';

export function installRefiner(input,getTab) {
  const by=id=>document.getElementById('refine'+(id?'-'+id:''));
  const dialog=by('dialog'),output=by('output'),select=by('version'),note=by('note'),warning=by('warning');
  const start=by(''),undo=by('undo'),retry=by('retry'),copy=by('copy'),apply=by('apply');
  const tabHint=by('tab');
  installFloating(dialog,by('float'),warning);
  const copyText=t('Copy','複製','复制');
  const notice=t('Only the draft goes to the selected model. Applying does not send it.',
    '只將草稿傳給目前的模型。套用後不會自動送出。','只将草稿发给当前模型。应用后不会自动发送。');
  start.textContent=by('title').textContent=t('Rewrite','改寫提示詞','改写提示词');
  start.title=notice;
  undo.textContent=t('Undo','復原','撤销');
  by('close').ariaLabel=t('Cancel and keep original','取消並保留原文','取消并保留原文');
  output.ariaLabel=t('Editable rewrite','可編輯的改寫結果','可编辑的改写结果');
  select.ariaLabel=t('Version','版本','版本');
  copy.textContent=copyText;
  apply.textContent=t('Apply','套用','应用');
  let controller,original,tab,previous=null,results,key,draft;
  function update() {
    start.disabled=!separateDraft(input.value).text;
    undo.hidden=!previous || input.value!==previous.after || previous.tab!==getTab();
  }
  input.addEventListener('input',()=>{previous=null;update();});
  // The window's global side panel survives tab changes. Keep the request,
  // active version and manual edits, but never apply to another tab.
  function refreshTab() {
    update();
    if(!dialog.open) return;
    const away=tab!==getTab();
    tabHint.hidden=!away;
    apply.disabled=away || !results || !output.value.trim() || original!==input.value;
  }
  tabHint.textContent=t('Return to the original tab to apply. You can still edit or copy.',
    '切回原分頁即可套用。你仍可在此編輯或複製。','切回原标签页即可应用。你仍可在此编辑或复制。');
  function replace(text) {
    input.value=text;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
    input.setSelectionRange(0,0);
    input.scrollTop=0;
  }
  undo.onclick=()=>{if(previous?.tab===getTab() && previous.after===input.value) replace(previous.before);};
  function check() {
    const lost=missingDetails(draft.text,output.value);
    const alerts=[];
    if(results.filtered) alerts.push(t('Some suggestions conflicted with your draft and were left out.','已排除可能與原文衝突的建議，請核對。','已排除可能与原文冲突的建议，请核对。'));
    if(!results.complete) alerts.push(t('Format incomplete. Check the response.','格式不完整，請檢查模型原文。','格式不完整，请检查模型原文。'));
    if(lost.length) alerts.push(t('Check missing details: ','請核對可能遺漏的內容：','请核对可能遗漏的内容：')+lost.slice(0,6).join('、'));
    if(maskDraft(draft.text)!==draft.text) alerts.push(t('Sensitive patterns masked.','已遮蔽疑似敏感資料。','已遮蔽疑似敏感信息。'));
    if(draft.tail) alerts.push(t('Attachments kept separately.','文字附件已保留，不參與改寫。','文字附件已保留，不参与改写。'));
    warning.textContent=alerts.join(' ');
    copy.textContent=copyText;
    copy.disabled=!output.value.trim();
    refreshTab();
  }
  function show() {
    key=select.value;
    output.value=results[key];
    output.scrollTop=0;
    check();
  }
  select.onchange=show;
  output.oninput=()=>{if(results){results[key]=output.value;check();}};
  async function run() {
    controller?.abort();
    const current=controller=new AbortController();
    const {signal}=current;
    results=null;
    select.hidden=true;
    output.value=warning.textContent='';
    output.readOnly=apply.disabled=copy.disabled=true;
    note.textContent=t('Rewriting…','改寫中…','改写中…')+' '+notice;
    retry.textContent=t('Stop','停止','停止');
    try {
      let partial='',lastPaint=0;
      const answer=await refine(draft.text,signal,delta=>{
        if(signal.aborted) return;
        partial+=delta;
        if(lastPaint && performance.now()-lastPaint<80) return;
        lastPaint=performance.now();
        // Show the first complete fields while the rest is still generating.
        const preview=[];
        for(const match of partial.matchAll(/"(?:goal|tasks|delivery|check)"\s*:\s*("(?:[^"\\]|\\.)*")/g)) {
          try { preview.push(JSON.parse(match[1])); } catch { /* still streaming */ }
        }
        output.value=preview.join('\n\n') || t('Generating rewrite… ','正在整理提示詞… ','正在整理提示词… ')+partial.length+t(' characters',' 字元',' 字符');
      });
      if(signal.aborted) return;
      results=answer;
      const choices=[
        ['full',t('Full response','完整結果','完整结果')],
        ['recommended',t('Recommended','可直接使用版（推薦）','可直接使用版（推荐）')],
        ['short',t('Compact','精簡版','精简版')]
      ];
      select.replaceChildren(...choices.filter(([id])=>answer[id]).map(([id,title])=>new Option(title,id)));
      select.hidden=select.length<2;
      select.value='full';
      output.readOnly=false;
      note.textContent=notice;
      show();
    } catch(error) {
      if(controller!==current) return;
      output.value='';
      note.textContent=signal.aborted?t('Stopped. Original kept.','已停止，保留原文。','已停止，保留原文。'):error.message;
    } finally {
      if(controller===current){controller=null;retry.textContent=t('Retry','重新改寫','重新改写');}
    }
  }
  start.onclick=()=>{
    if(!input.value.trim()||dialog.open) return;
    original=input.value;tab=getTab();draft=separateDraft(original);
    if(!draft.text) return;
    dialog.showModal();
    refreshTab();
    run();
  };
  retry.onclick=()=>controller?controller.abort():run();
  by('close').onclick=()=>dialog.close();
  dialog.onclose=()=>{controller?.abort();controller=null;results=draft=null;output.value='';original='';};
  copy.onclick=async()=>{
    try {await output.ownerDocument.defaultView.navigator.clipboard.writeText(output.value);copy.textContent=t('Copied','已複製','已复制');}
    catch {warning.textContent=t('Copy manually.','請手動複製。','请手动复制。');}
  };
  apply.onclick=()=>{
    if(!results||tab!==getTab()||original!==input.value) {
      warning.textContent=t('Draft changed. Reopen to try again.','草稿已變動，請關閉後重新改寫。','草稿已更改，请关闭后重新改写。');
      return;
    }
    const before=original,after=output.value+draft.tail;
    dialog.close();
    replace(after);
    previous={before,after,tab};
    update();
  };
  update();
  return refreshTab;
}
