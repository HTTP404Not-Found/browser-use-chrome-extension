import { t } from '../lib/i18n.js';
import { showSkills } from './skills.js';
import { showMemories } from './memories.js';
import { installExtras, showHistory } from './extras.js';

function button(label, action, id) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (id) b.id = 'bu-' + id;
  b.addEventListener('click',action);
  return b;
}

export function mount(api) {
  const {getTab,getMode,port,els} = api;
  installExtras(api);
  const bar = document.querySelector('#workspace-tools');
  const panel = document.querySelector('#workspace-panel');
  const status = document.querySelector('#workspace-status');
  const live = new Set(), states = new Map();
  const preferenceKey = 'includePage';
  let touched = false;
  els.includePage.addEventListener('change',()=>{
    touched = true;
    chrome.storage.local.set({[preferenceKey]:els.includePage.checked}).catch(()=>{
      status.textContent=t('Could not save preference.', '無法儲存偏好。','无法保存偏好。');
    });
  });
  chrome.storage.local.get(preferenceKey).then(values=>{
    if (!touched && typeof values[preferenceKey]==='boolean') els.includePage.checked = values[preferenceKey];
  });
  let opened = null, page = null;
  const tabs = document.querySelector('.tabs');
  const openMode = mode => tabs.querySelector('.tab[data-tab="'+mode+'"]').click();
  const send = (type,extra={}) => port.postMessage({type,tabId:getTab(),...extra});
  function close() {
    opened?.setAttribute('aria-expanded','false');
    opened = page = null;
    panel.hidden = true;
    panel.replaceChildren();
  }
  function register(id,label,render) {
    const b = button(label,async () => {
      const again = opened === b;
      close();
      if (again) return;
      opened = b;
      b.setAttribute('aria-expanded','true');
      panel.hidden = false;
      const target = page = document.createElement('div');
      panel.append(target);
      panel.scrollTop = 0;
      try { await render(target); }
      catch { target.textContent = t('Unable to open. Check local storage.','無法開啟，請檢查本機儲存空間。','无法打开，请检查本地存储空间。'); }
    },id);
    b.setAttribute('aria-controls','workspace-panel');
    b.setAttribute('aria-expanded','false');
    bar.append(b);
  }
  register('history',t('History','歷史','历史'),root=>showHistory(root,row=>{
    close(); openMode('chat'); send('chat:restore',{row});
  }));
  register('memory',t('Memory','記憶','记忆'),showMemories);
  register('skills',t('Skills','技能','技能'),showSkills);
  register('resume',t('Resume','續作','继续'),()=>send('points:list'));
  const stop = button(t('Stop','停止','停止'),()=>send('chat:stop'),'stop');
  const regen = button(t('Retry','重答','重答'),()=>send('chat:regenerate'),'regenerate');
  bar.append(regen,stop);
  const skillButton=document.getElementById('bu-skills');
  const cursor=button(t('Cursor','游標','光标'),async()=>{
    const enabled=cursor.getAttribute('aria-pressed')!=='true';
    try {
      await chrome.storage.local.set({showAgentCursor:enabled});
      refreshCursor(enabled);
      if(!enabled && getTab()!=null) chrome.tabs.sendMessage(getTab(),{type:'agentCursor',hide:true}).catch(()=>{});
    } catch {
      status.textContent=t('Could not save cursor preference.','游標偏好儲存失敗。','光标偏好保存失败。');
    }
  },'cursor');
  function refreshCursor(enabled) {
    cursor.setAttribute('aria-pressed',String(enabled));
    cursor.title=enabled?t('Hide agent cursor','隱藏代理游標','隐藏代理光标'):t('Show agent cursor','顯示代理游標','显示代理光标');
    cursor.textContent=t('Cursor','游標','光标')+' · '+(enabled?t('On','開','开'):t('Off','關','关'));
  }
  refreshCursor(true);
  chrome.storage.local.get('showAgentCursor').then(r=>refreshCursor(r.showAgentCursor!==false));
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local' && changes.showAgentCursor) refreshCursor(changes.showAgentCursor.newValue!==false);
  });
  bar.append(cursor);
  function display() {
    const tab = getTab();
    const chat = getMode()==='chat';
    skillButton.hidden = !chat;
    cursor.hidden=chat;
    stop.hidden = !chat || !live.has(tab);
    regen.hidden = !chat || live.has(tab) || !els.messages.querySelector('.msg.user');
    const state = states.get(tab+':'+getMode());
    status.textContent = [state?.skills,state?.stats].filter(Boolean).join(' · ');
  }
  function renderPoints(points) {
    if (opened?.id!=='bu-resume') return;
    page.replaceChildren();
    const hint = document.createElement('p');
    hint.textContent = !points.length ? t('No interrupted tasks.','沒有中斷的任務。','没有中断的任务。') :
      t('Resume sends a summary to your active provider. Check the current tab first. Images are not saved.',
      '繼續時會將摘要傳給目前的供應商，請先核對分頁。圖片不會保留。',
      '继续时会将摘要发给当前供应商，请先核对标签页。图片不会保留。');
    page.append(hint);
    for (const p of points) {
      const title = document.createElement('p');
      title.style.overflowWrap='anywhere';
      title.textContent = new Date(p.updatedAt).toLocaleString(document.documentElement.lang)+' · '+
        t('Step ','步驟 ','步骤 ')+p.step+' · '+p.task.slice(0,180);
      const resume = button(t('Resume here','在此繼續','在此继续'),()=>{
        if (!confirm(t('Verify the page and previous actions before continuing. Resume?', '請核對目前頁面及先前操作。確定繼續？','请核对当前页面及先前操作。确定继续？'))) return;
        close(); openMode('agent'); send('point:restore',{id:p.id});
      });
      const remove = button(t('Delete','刪除','删除'),()=>{
        if (confirm(t('Delete this saved task?', '刪除此任務記錄？','删除此任务记录？'))) send('point:delete',{id:p.id});
      });
      page.append(title,resume,remove);
    }
  }
  port.onMessage.addListener(e=>{
    if (e.type==='points:data') return renderPoints(e.points);
    if (e.type==='storage:warning') { status.textContent=e.message; return; }
    if (e.type==='hello-ack') {
      live.clear();
      for (const tab of e.chats||[]) live.add(tab);
    }
    if (e.type==='tab:closed' || (e.type==='chat:updated' && e.reset)) {
      live.delete(e.tabId);
      states.delete(e.tabId+':chat');
      if (e.type==='tab:closed') states.delete(e.tabId+':agent');
    }
    if (e.type==='token' || e.type==='reasoning') return;
    const key = e.ownerTabId+':'+e.runKind;
    if (e.type==='run:start') {
      if (e.kind==='chat') live.add(e.ownerTabId);
      const names = (e.skills||[]).join(', ');
      states.set(key,{names,skills:names && names+' · '+t('Running','執行中','运行中')});
    }
    const state = states.get(key);
    if (e.type==='run:end') {
      if (e.kind==='chat') live.delete(e.ownerTabId);
      if (state?.names) state.skills = state.names+' · '+(e.error ?
        t('Stopped','已停止','已停止') : t('Applied to reply','已套用至回答','已应用到回答'));
    }
    if (e.type==='context:usage') {
      const total = e.prompt+e.completion;
      const used = (100*total/e.limit).toFixed(1);
      const info = (e.compacted?t('Compacted','已壓縮','已压缩')+' '+e.before+' → ':'')+
        (e.estimated?'≈':'')+total.toLocaleString()+' / '+e.limit.toLocaleString()+' tokens ('+used+'%)'+
        (e.runKind==='agent' && e.total.tokens!==total ? ' · '+t('Task','任務','任务')+' '+(e.total.estimated?'≈':'')+e.total.tokens.toLocaleString() : '')+
        (e.total.cost==null?'':' · ≈ US$'+e.total.cost.toFixed(6));
      states.set(key,{...state,stats:info});
    }
    display();
  });
  tabs.addEventListener('click',()=>{close(); display();});
  tabs.parentElement.addEventListener('keydown',e=>{if (e.key==='Escape' && !e.target.closest('dialog')) close();});
  new MutationObserver(display).observe(els.messages,{childList:true});
  display();
}
