import {t} from '../lib/i18n.js';

// The UI always has one port and one event tree. Keep its owning extension
// document alive; move only the panel, never recreate the agent or composer.
export function installPanelFloat(sync) {
  const root=document.getElementById('bu-panel');
  const trigger=document.getElementById('btn-float-panel');
  const hint=document.getElementById('panel-docked-hint');
  const message=document.getElementById('panel-float-status');
  const back=document.getElementById('btn-dock-panel');
  const rewrite=document.getElementById('refine-dialog');
  const openLabel=t('Float entire panel','懸浮整個側欄','悬浮整个侧栏');
  const closeLabel=t('Return to sidebar','收回側欄','收回侧栏');
  let child=null;
  back.textContent=closeLabel;
  function state(floating) {
    trigger.title=floating?closeLabel:openLabel;
    trigger.setAttribute('aria-label',trigger.title);
    trigger.setAttribute('aria-pressed',String(floating));
    root.classList.toggle('is-floating',floating);
    hint.hidden=!floating;
  }
  function move(parent,before=null) {
    const active=root.ownerDocument.activeElement;
    const scrolling=Array.from(root.querySelectorAll('.messages,.agent-log,#workspace-panel,textarea'),el=>[el,el.scrollTop]);
    const modal=rewrite.open;
    if(modal) rewrite.removeAttribute('open');
    parent.insertBefore(root,before);
    if(modal) rewrite.showModal();
    if(active && root.contains(active)) active.focus({preventScroll:true});
    for(const [el,top] of scrolling) el.scrollTop=top;
  }
  function dock() {
    const win=child;
    if(!win) return;
    child=null;
    win.removeEventListener('pagehide',dock);
    win.removeEventListener('focus',sync);
    if(root.ownerDocument!==document) move(document.body,hint);
    state(false);
    if(!win.closed) win.close();
    sync();
  }
  state(false);
  back.onclick=dock;
  trigger.onclick=async()=>{
    if(child) return dock();
    trigger.disabled=true;
    try {
      let win;
      try {win=await window.documentPictureInPicture?.requestWindow({width:430,height:700});} catch {}
      const pinned=!!win;
      win ||= window.open('about:blank','_blank','popup,width=430,height=700');
      if(!win || win.closed) throw new Error();
      child=win;
      win.addEventListener('pagehide',dock,{once:true});
      win.addEventListener('focus',sync);
      const doc=win.document;
      doc.title='Browser Use';
      doc.documentElement.lang=document.documentElement.lang;
      for(const source of document.head.querySelectorAll('link[rel="stylesheet"]')) {
        const sheet=doc.createElement('link');
        sheet.rel='stylesheet';
        sheet.href=source.href;
        doc.head.append(sheet);
      }
      message.textContent=pinned?t('The panel is floating. Keep this sidebar open.','整個介面已懸浮，請保持此側欄開啟。','整个界面已悬浮，请保持此侧栏打开。'):
        t('Separate window, not pinned. Keep the sidebar open.','已開啟一般視窗，未置頂。請保持側欄開啟。','已打开普通窗口，未置顶。请保持侧栏打开。');
      state(true);
      move(doc.body);
      win.focus();
    } catch {
      dock();
      document.getElementById('workspace-status').textContent=t('Cannot open a window. Allow pop-ups and try again.',
        '無法開啟視窗，請允許彈出式視窗再試。','无法打开窗口，请允许弹窗后重试。');
    } finally {trigger.disabled=false;}
  };
  window.addEventListener('pagehide',dock);
}

// Move the actual controls, not a copy. The original panel owns the request,
// draft and listeners. Closing the auxiliary window only docks the controls.
export function installFloating(dialog,button,warning) {
  const label=t('Float','懸浮','悬浮');
  const dockLabel=t('Dock','收回','收回');
  const title=t('Browser Use · Rewrite','Browser Use · 改寫提示詞','Browser Use · 改写提示词');
  button.textContent=label;
  let child=null,host=null;
  function dock() {
    if(!child) return;
    const win=child;
    child=null;
    if(host) {
      dialog.replaceChildren(...host.childNodes);
      dialog.classList.remove('detached');
      host=null;
    }
    button.textContent=label;
    if(!win.closed) win.close();
    if(dialog.open) button.focus();
  }
  button.onclick=async()=>{
    if(child) return dock();
    button.disabled=true;
    try {
      let win;
      try {
        win=await window.documentPictureInPicture?.requestWindow({width:410,height:540});
      } catch { /* Some extension hosts do not expose document PiP. */ }
      const pinned=!!win;
      win ||= window.open('about:blank','_blank','popup,width=410,height=540');
      if(!win || win.closed) throw new Error();
      if(!dialog.open){win.close();return;}
      child=win;
      const doc=win.document;
      doc.title=title;
      doc.documentElement.lang=document.documentElement.lang;
      const sheet=doc.createElement('link');
      sheet.rel='stylesheet';
      sheet.href=chrome.runtime.getURL('sidepanel/sidepanel.css');
      doc.head.append(sheet);
      const box=doc.createElement('section');
      box.id='refine-dialog';
      box.className='floating';
      box.setAttribute('aria-label',title);
      doc.body.append(box);
      win.addEventListener('pagehide',dock,{once:true});
      doc.addEventListener('keydown',e=>{if(e.key==='Escape') dock();});
      box.append(...dialog.childNodes);
      host=box;
      button.textContent=dockLabel;
      const message=document.createElement('strong');
      message.textContent=pinned ? t('Rewrite is floating','改寫視窗已懸浮','改写窗口已悬浮') :
        t('Separate window · not pinned','已開啟獨立視窗，未置頂','已打开独立窗口，未置顶');
      const back=document.createElement('button');
      back.id='refine-dock';
      back.textContent=t('Return to sidebar','收回側欄','收回侧栏');
      back.onclick=dock;
      dialog.classList.add('detached');
      dialog.append(message,back);
      back.focus();
      win.focus();
    } catch {
      dock();
      warning.textContent=t('Cannot open a floating window. Allow pop-ups or stay in the sidebar.',
        '無法開啟懸浮視窗，請允許彈出式視窗或在側欄繼續。','无法打开悬浮窗口，请允许弹窗或在侧栏继续。');
    } finally {button.disabled=false;}
  };
  dialog.addEventListener('cancel',e=>{if(child){e.preventDefault();dock();}});
  dialog.addEventListener('close',dock);
  window.addEventListener('pagehide',dock);
}
