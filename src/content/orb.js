// Only the top document owns a launcher. No chat content, credentials or
// extension state is rendered in page-owned HTML.
(()=>{
  if(window!==window.top || !(document.documentElement instanceof HTMLElement)) return;
  const host=document.createElement('bu-assistive-touch');
  host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;display:block!important;pointer-events:none!important;z-index:2147483646!important;overflow:visible!important';
  const shadow=host.attachShadow({mode:'closed'});
  const btn=document.createElement('button');
  btn.type='button';
  btn.style.cssText='all:initial;box-sizing:border-box;display:grid;place-items:center;position:absolute;width:48px;height:48px;pointer-events:auto;touch-action:none;user-select:none;cursor:grab;border-radius:16px;background:#171923e6;box-shadow:0 2px 10px #0003,inset 0 0 0 1px #ffffff30;opacity:.74;transition:opacity .15s,background .15s';
  const core=document.createElement('span');
  core.style.cssText='display:block;width:22px;height:22px;border-radius:50%;background:white;box-shadow:0 0 0 4px #ffffff66,0 0 0 8px #ffffff33;pointer-events:none';
  btn.append(core);
  shadow.append(btn);
  const gap=9,size=48;
  const clamp=(n,lo,hi)=>Math.min(Math.max(lo,n),Math.max(lo,hi));
  let side='right',ratio=.68,enabled=true,lang='zh-TW',open=false,drag=null,frame,nonce,pressed=false;
  let hideTimer;
  function labels(){
    const label=lang==='en'?(open?'Collapse Browser Use':'Open Browser Use · drag to move'):
      lang==='zh-CN'?(open?'收起 Browser Use':'打开 Browser Use · 可拖动'):
      (open?'收合 Browser Use':'開啟 Browser Use · 可拖曳');
    btn.title=label;
    btn.setAttribute('aria-label',label);
    btn.setAttribute('aria-expanded',String(open));
    btn.style.background=open?'#4f46ce':'#171923e6';
    btn.style.opacity=open?'1':'.74';
  }
  function layout(){
    const w=innerWidth,h=innerHeight;
    const x=side==='right'?Math.max(gap,w-gap-size):gap;
    const y=gap+Math.max(0,h-size-2*gap)*ratio;
    btn.style.left=x+'px';
    btn.style.top=y+'px';
    if(!frame) return;
    const narrow=w<410;
    const width=Math.max(1,Math.min(400,w-2*gap-(narrow?0:size+gap)));
    const height=Math.max(1,Math.min(660,h-2*gap-(narrow?size+gap:0)));
    const left=side==='right'?w-gap-width-(narrow?0:size+gap):gap+(narrow?0:size+gap);
    const top=narrow?(ratio<.5?h-gap-height:gap):clamp(y+size/2-height/2,gap,h-height-gap);
    Object.assign(frame.style,{width:width+'px',height:height+'px',left:left+'px',top:top+'px'});
    if(open && narrow) btn.style.top=(ratio<.5?gap:h-size-gap)+'px';
  }
  function toggle(value){
    open=value;
    if(open && !frame){
      nonce=crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(5))).join('-');
      frame=document.createElement('iframe');
      frame.title='Browser Use';
      frame.allow='clipboard-write';
      frame.referrerPolicy='no-referrer';
      frame.style.cssText='position:absolute;pointer-events:auto;border:none;border-radius:18px;background:white;box-shadow:0 10px 44px #15163338,0 0 0 1px #20223c24;';
      frame.src=chrome.runtime.getURL('sidepanel/index.html')+'#orb='+nonce;
      shadow.append(frame);
    }
    if(frame) frame.style.display=open?'block':'none';
    labels();layout();
    if(!open) btn.focus({preventScroll:true});
  }
  function apply(settings) {
    enabled=settings.enabled!==false;
    lang=settings.language || 'zh-TW';
    side=settings.position?.side==='left'?'left':'right';
    ratio=clamp(Number.isFinite(settings.position?.ratio)?settings.position.ratio:.68,0,1);
    if(!enabled){
      host.remove();
      frame=null;nonce=null;open=false;
      return;
    }
    if(!host.isConnected) document.documentElement.append(host);
    labels();layout();
  }
  btn.onpointerenter=()=>{btn.style.opacity='1';};
  btn.onpointerleave=()=>{if(!open && !drag) btn.style.opacity='.74';};
  btn.onfocus=()=>{btn.style.outline='2px solid #8581ff';};
  btn.onblur=()=>{btn.style.outline='none';};
  btn.onpointerdown=e=>{
    if(!e.isTrusted || !e.isPrimary || e.button!==0) return;
    e.stopPropagation();
    const rect=btn.getBoundingClientRect();
    pressed=false;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:rect.left,top:rect.top};
    btn.setPointerCapture(e.pointerId);
  };
  btn.onpointermove=e=>{
    if(!drag || e.pointerId!==drag.id) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!pressed && Math.hypot(dx,dy)<5) return;
    pressed=true;
    btn.style.cursor='grabbing';
    btn.style.left=clamp(drag.left+dx,gap,innerWidth-size-gap)+'px';
    btn.style.top=clamp(drag.top+dy,gap,innerHeight-size-gap)+'px';
  };
  btn.onpointerup=e=>{
    if(!drag || e.pointerId!==drag.id) return;
    drag=null;btn.style.cursor='grab';
    if(!pressed) return;
    side=parseFloat(btn.style.left)+size/2<innerWidth/2?'left':'right';
    ratio=clamp((parseFloat(btn.style.top)-gap)/Math.max(1,innerHeight-size-gap*2),0,1);
    layout();
    chrome.runtime.sendMessage({type:'orb:position',side,ratio}).catch(()=>{});
  };
  btn.onpointercancel=()=>{drag=null;pressed=false;btn.style.cursor='grab';layout();};
  btn.onclick=e=>{
    e.stopPropagation();
    if(!e.isTrusted || (pressed && e.detail)){pressed=false;return;}
    toggle(!open);
  };
  window.addEventListener('resize',layout);
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(msg.type==='orb:preferences'){apply(msg.settings);reply(true);}
    if(msg.type==='orb:check'){
      const valid=!!frame && enabled && !!nonce && msg.nonce===nonce;
      if(valid && msg.collapse) toggle(false);
      reply(valid);
    }
    if(msg.type==='orb:mask'){
      clearTimeout(hideTimer);
      if(msg.hide){
        host.style.setProperty('display','none','important');
        hideTimer=setTimeout(()=>host.style.setProperty('display','block','important'),5000);
        let replied=false;
        const ready=()=>{if(!replied){replied=true;reply(true);}};
        const timer=setTimeout(ready,100);
        requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(timer);ready();}));
        return true;
      }
      host.style.setProperty('display','block','important');
      reply(true);
    }
  });
  chrome.runtime.sendMessage({type:'orb:preferences'}).then(apply).catch(()=>{});
})();
