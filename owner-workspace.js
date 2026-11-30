/* Keep the existing role pages mounted while the owner moves between them. */
window.HFOwnerWorkspace=(()=>{
  'use strict';
  const roles={side:'側面攝影',front:'正面攝影',emg:'EMG／MVC',data:'資料整理',helper:'現場實驗協助'};
  const root=document.getElementById('ownerWorkspaces');
  if(!root)return null;
  const frames=new Map();
  let selected=null, room=null;
  function busy(frame){
    try{
      const role=frame.contentWindow;
      return !!(role.HFCloud?.captureActive?.()||role.HFWizard?.captureBusy?.()||role.HFActiveEMG?.busy?.());
    }catch{return false;}
  }
  function refresh(){
    for(const [role,pane] of frames){
      const active=busy(pane.frame);
      pane.wrap.hidden=role!==selected&&!active;
      pane.label.textContent=roles[role]+(active?' · 量測或保存進行中':'');
    }
  }
  function assertCanSwitch(role){
    if(!matchMedia('(pointer: coarse)').matches&&!document.hidden)return;
    for(const [key,{frame}] of frames){
      if(['side','front'].includes(key)&&key!==role&&frame.contentWindow.HFWizard?.captureBusy?.())
        throw Error('手機攝影還在錄製或保存中。請先完成這次量測再切換工作區。');
    }
  }
  function hide(){
    selected=null;
    refresh();
  }
  function open(roomId,role,url){
    if(!Object.hasOwn(roles,role))return;
    if(room!==roomId){
      root.replaceChildren();
      frames.clear();
      room=roomId;
    }
    if(!frames.has(role)){
      const wrap=document.createElement('section');
      const label=document.createElement('h2');
      const iframe=document.createElement('iframe');
      iframe.title=roles[role]+'工作頁';
      iframe.name='hf-workspace-'+role;
      iframe.allow='camera; microphone; clipboard-write';
      iframe.src=url;
      iframe.onload=refresh;
      wrap.append(label,iframe);
      root.append(wrap);
      frames.set(role,{wrap,label,frame:iframe});
    }
    selected=role;
    refresh();
  }
  const hasActive=()=>[...frames.values()].some(({frame})=>busy(frame));
  function reset(){
    if(hasActive())throw Error('先完成並保存兼任角色的量測。');
    hide();
    room=null;
    frames.clear();
    root.replaceChildren();
  }
  window.addEventListener('beforeunload',event=>{
    if(hasActive()){
      event.preventDefault();
      event.returnValue='';
    }
  });
  window.addEventListener('message',event=>{
    if(event.origin===location.origin&&event.data?.type==='hf-role-activity'&&
      [...frames.values()].some(({frame})=>frame.contentWindow===event.source))refresh();
  });
  const owns=source=>[...frames.values()].some(({frame})=>frame.contentWindow===source);
  return {open,hide,reset,hasActive,owns,assertCanSwitch,selected:()=>selected};
})();

