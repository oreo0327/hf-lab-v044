(() => {
  'use strict';
  const root=document.getElementById('dashboard');
  const q=id=>document.getElementById(id);
  const board=q('dash-main'), team=q('dash-team');
  if(!root||!q('cloudCenter'))return;
  const config=q('planForm')?.closest('section');
  if(config){config.id='dash-plan';board.append(config);}
  board.insertBefore(q('cloudCenter'),config);
  board.insertBefore(q('ownerWorkspaces'),config);
  board.append(q('progress'));
  const dock=q('dash-roles');
  function dockCloud(){
    const teamState=q('cloudDevices'),roles=q('cloudRoleSwitch'),roleHint=q('cloudRoleHint');
    if(roles&&roleHint)dock.append(roles,roleHint);
    if(teamState)q('dash-team-content').append(teamState);
  }
  dockCloud();window.addEventListener('hf-cloud-loaded',dockCloud);
  const chart=q('dash-tasks');
  let phase;
  let teamUpdate=null;
  function task(name,value){
    const cell=document.createElement('div');
    const label=document.createElement('dt');label.textContent=name;
    const text=document.createElement('dd');text.textContent=value||'—';
    cell.append(label,text);
    return cell;
  }
  function render(info={}){
    const {room,plan,required=0,collectedNow=0,fileSaved=0,connected=false,warnings=[],roles:canManage}=info;
    phase=info.phase;
    q('dash-progress-value').textContent=room&&info.mode==='formal'?info.eligible+'／180':'—';
    q('dash-progress-description').textContent=room&&info.mode==='formal'?'已蒐集 '+info.collected+' · 待複核 '+info.review:'正式房間開啟後顯示';
    q('dash-device-value').textContent=room?(connected?info.online+'／'+info.assigned:'離線'):'—';
    q('dash-device-description').textContent=room?(connected?'必要設備 · 已準備 '+info.ready:'保留本機紀錄'):'尚未開啟房間';
    q('dash-files-value').textContent=plan&&required?collectedNow+'／'+required:'—';
    q('dash-files-description').textContent=plan&&required?'集中已驗證 · 本機已保存 '+fileSaved:'等待已發布的量測設定';
    q('dash-room').textContent=room?'房間 '+room:'尚未開啟房間';
    q('dash-plan-indicator').textContent=plan?'第 '+info.rev+' 版 · '+(HFCloudState.states[phase]??phase):'等待發布';
    chart.replaceChildren(task('受測者',plan?.subject),task('條件',plan?.condition??(plan?.measurement_mode&&HFModes.labelMode(plan.measurement_mode))),
      task('試次',plan?.trial?'R'+HFModes.pad(plan.trial):plan?.mvc_round?'第 '+plan.mvc_round+' 次':''),
      task('重測',plan?'A'+HFModes.pad(plan.mvc_attempt??plan.attempt):''),task('貼片',plan?.session),
      task('品質設定',plan?.settings_id));
    dock.hidden=!canManage;
    const list=q('dash-warnings');
    list.replaceChildren(...warnings.map(message=>{const item=document.createElement('li');item.textContent=message;return item;}));
    q('dash-warning-empty').hidden=!!warnings.length;
    q('dash-warning-empty').textContent=room?'目前無需介入的房間提醒。':'開啟房間後顯示設備與品質提醒。';
    const next=phase==='recording'?'focus':warnings.length?'wait':collectedNow&&collectedNow===required?'verified':'happy';
    if(next!==teamUpdate){
      teamUpdate=next;const img=q('dash-gohow');img.src='assets/gohow/'+next+'.png';img.dataset.scene=next;
    }
    root.dataset.running=String(phase==='recording');
    q('dash-team-hint').hidden=!!room;
  }
  window.addEventListener('hf-dashboard',({detail})=>render(detail));
  render(window.HFCloud?.dashboardView?.());
})();
