'use strict';
const A=HFAnalysis,M=HFModes,by=id=>document.getElementById(id);
const quick=new URLSearchParams(location.search).get('quick')==='1';
if(quick){
  document.body.classList.add('quick-local');
  for(const link of by('localRoleLinks').querySelectorAll('a[href^="capture.html"]')){
    const url=new URL(link.href);url.searchParams.set('quick','1');link.href=url.href;
  }
}
const form=by('planForm'), sections=[...form.querySelectorAll('fieldset[data-step]')];
const draftKey='hf042:leader_draft', operatorLabels={AD:'前三角肌',UT:'上斜方肌'};
const parameterLabels={mae:'平均絕對角度誤差（°）',rmse:'均方根角度誤差（°）',max:'單角最大差（°）',sampleMs:'靜態取樣（毫秒）',
  stableSD:'角度標準差（°）',validPct:'有效影格（%）',coveragePct:'時間覆蓋（%）',maxGap:'最大影格間隔（毫秒）',
  fps:'最低推論張數／秒',emgPct:'EMG 樣本覆蓋（%）',emgMaxGap:'單段 EMG 容許缺失（毫秒）',syncMs:'獨立同步事件誤差（毫秒）',
  threshold:'關鍵點可信度',radius:'區域半徑（%）',dwell:'區域停留（毫秒）',gap:'追蹤中斷上限（毫秒）',
  timeout:'取放上限（秒）',minFps:'相機警示推論張數',dark:'亮度警示',blur:'模糊警示'};
const defaults={...A.defaults,emgMaxGap:20};
for(const [host,values] of [['limits',defaults],['capture',A.captureDefaults]]){
  for(const [id,v] of Object.entries(values)){
    const label=document.createElement('label'), input=document.createElement('input');
    label.textContent=parameterLabels[id];input.id=id;input.type='number';input.step='any';input.value=v;
    const tip=document.createElement('small');tip.textContent='預設 '+v+'。適用於本研究所選品質版本，由負責人確認。';
    label.append(input,tip);by(host).append(label);
  }
}
for(const [id,[label]] of Object.entries(M.pilot)) checkbox(by('pilotTasks'),'task_'+id,label);
for(const [id,label] of Object.entries(M.preflight)) checkbox(by('readiness'),'ready_'+id,label);
function checkbox(host,id,text){
  const label=document.createElement('label'), input=document.createElement('input');label.className='check';input.type='checkbox';input.id=id;
  label.append(input,document.createTextNode(text));host.append(label);
}
by('date').value=M.dateNow();
let stage=0,attempt=1,lastIdentity='',explicitSession=false,clearance=null;
const ids=()=>[...form.querySelectorAll('input[id],select[id],textarea[id]')].filter(e=>e.type!=='file');
function saveDraft(){
  const fields=Object.fromEntries(ids().map(e=>[e.id,e.type==='checkbox'?e.checked:e.value]));
  localStorage.setItem(draftKey,JSON.stringify({stage,fields,attempt,lastIdentity,explicitSession,clearance}));
}
function restoreDraft(){
  try{
    const d=JSON.parse(localStorage.getItem(draftKey));
    if(!d)return;
    for(const e of ids())if(Object.hasOwn(d.fields,e.id)){
      if(e.type==='checkbox')e.checked=d.fields[e.id];else e.value=d.fields[e.id];
    }
    stage=Math.max(0,Math.min(6,d.stage));attempt=d.attempt;lastIdentity=d.lastIdentity;explicitSession=d.explicitSession;clearance=d.clearance??null;
  }catch{}
}
restoreDraft();
if(quick&&!by('purpose').value)by('purpose').value='formal';
function tasks(){return Object.keys(M.pilot).filter(id=>by('task_'+id).checked);}
function refreshMode(){
  const mode=by('purpose').value;
  form.querySelectorAll('[data-modes]').forEach(e=>e.hidden=!e.dataset.modes.split(' ').includes(mode));
  by('sideDisplay').textContent=by('person').value?(A.arm(by('person').value)==='left'?'左手':'右手'):'先選受測者';
  const old=by('pilotTask').value;
  by('pilotTask').replaceChildren(new Option('請選本次優先工作',''),...tasks().map(k=>new Option(M.pilot[k][0],k)));
  if(tasks().includes(old)) by('pilotTask').value=old;
  else if(tasks().length===1) by('pilotTask').value=tasks()[0];
  by('conditionsBox').hidden=mode!=='formal'&&!(mode==='pilot'&&by('pilotTask').value==='condition');
  const c=A.conditions[by('condition').value];
  by('conditionInfo').textContent=c?c[0]+' · '+({A1:75.5,A2:86,A3:96.8})[c[0]]+' cm · '+c[1]+'°':'尚未選條件';
  by('attemptDisplay').textContent='A'+M.pad(attempt);
}
function session(force=false){
  const p=by('person').value,date=by('date').value;
  if(!p||!date)return;
  if(force||!by('session').value){
    const known=HFPlan.issued().map(x=>x.session);
    const same=[...HFPlan.issued()].reverse().find(x=>x.subject===p&&x.date===date);
    by('session').value=!force&&same?same.session:M.makeSession(p,date,known);
    explicitSession=false;
  }
}
function numeric(template){return Object.fromEntries(Object.keys(template).map(k=>[k,by(k).value===''?NaN:+by(k).value]));}
function makePlan(){
  const mode=by('purpose').value,subject=by('person').value;
  const p={kind:'hf_experiment_plan',version:'0.4.3',measurement_mode:mode,subject,side:A.arm(subject),
    sideConfirmed:by('sideConfirmed').checked,session:by('session').value.trim(),date:by('date').value,
    channels:by('channels').value.split(','),attempt,limits:numeric(defaults),capture:numeric(A.captureDefaults),
    settings_id:by('settingsId').value.trim(),equipment:by('equipment').value.trim(),updated_utc:new Date().toISOString()};
  if(mode==='formal'||(mode==='pilot'&&by('pilotTask').value==='condition')){
    p.condition=by('condition').value;[p.height,p.tilt]=A.conditions[p.condition]??[];
  }
  if(mode==='formal'){
    p.study_id='hf-lab';p.sop_version='hf-lab-sop-01';
    p.trial=+by('trial').value;if(clearance)p.clearance=clearance;
    p.order=by('order').value.trim().toUpperCase().split(/[\s,，、]+/);
    p.readiness=Object.fromEntries(Object.keys(M.preflight).map(k=>[k,by('ready_'+k).checked]));
  }
  if(mode==='pilot')Object.assign(p,{pilot_stage:2,tasks:tasks(),task:by('pilotTask').value});
  if(mode==='mvc')Object.assign(p,{mvc_grouping:'series',muscle:by('muscle').value,repetitions:3,phases:M.phases,phasesConfirmed:by('phasesConfirmed').checked,
    processing:{frequency:1000,rms:by('rms').value===''?NaN:+by('rms').value,offset:by('offset').value===''?NaN:+by('offset').value}});
  return p;
}
function guard(i){
  const mode=by('purpose').value;
  if(i===0&&!mode)return '請選本次量測目的。';
  if(i===1&&(!by('person').value||!by('date').value))return '請選受測者和量測日期。';
  if(i===2&&(!A.sessionOK(by('session').value.trim())||!by('sideConfirmed').checked))return '請確認貼片編號及操作側；重貼時使用新編號。';
  if(i===3&&mode==='pilot'&&(!tasks().length||!by('pilotTask').value))return '請勾選前測內容，並選本次優先工作。';
  if(i===3&&mode==='mvc'&&!by('muscle').value)return '請選本次做 MVC 的肌群。';
  if(i===4&&(!by('channels').value||(mode!=='practice'&&!by('equipment').value.trim())))return '請選 CH1、CH2 肌群，並填設備名稱或代號。';
  if(i===5){
    if(mode==='formal'){
      if(!by('condition').value)return '請選本次料盒條件，再核對高度與傾角。';
      const missing=Object.keys(M.preflight).filter(k=>!by('ready_'+k).checked);
      if(missing.length)return '請完成正式實驗前檢查：'+missing.map(k=>M.preflight[k]).join('、')+'。';
    }
    if(mode==='formal'&&!clearance?.passed)return '請匯入並核對實際放行證據，再繼續。';
    try{M.validate(makePlan());}catch(e){return e.message;}
  }
  return '';
}
function show(i){
  stage=quick?6:i;refreshMode();sections.forEach((e,n)=>e.hidden=quick?false:n!==i);
  by('leaderStep').textContent=quick?'選擇受測者與條件，確認設備及品質證據後，儲存設定並進入量測。':'步驟 '+(i+1)+'／7';
  by('leaderBack').hidden=quick;by('leaderBack').disabled=i===0;by('leaderNext').hidden=quick||i===6;
  by('planMessage').textContent=guard(i)?'⚠ '+guard(i):'';
  if(quick||i===6)preview();
  saveDraft();
}
function preview(){
  const p=makePlan();
  try{
    M.validate(p);
    by('preview').textContent=HFPlan.label(p)+' · '+p.date+' · CH1 '+operatorLabels[p.channels[0]]+'／CH2 '+operatorLabels[p.channels[1]]+
      ' · '+(p.condition?by('conditionInfo').textContent+' · ':'')+
      (p.muscle?'目標 '+operatorLabels[p.muscle]+' · 三次有效量測 · ':p.task?M.pilot[p.task][0]+' · ':'')+'品質準則 '+p.settings_id;
    HFNaming.render(by('names'),p,HFPlan.acquired(p));
  }catch(e){by('preview').textContent='⚠ '+e.message;by('names').replaceChildren();}
}
let saving=false;
let cloudUI={cloud:false,publishing:false};
function refreshPublish(){
  by("export").textContent=saving?(cloudUI.cloud?"等候 Firebase 確認…":"正在建立設定…"):
    cloudUI.cloud?"建立並發布至所有設備":quick?"保存本機設定並選擇設備":"建立並下載設定";
  by("export").disabled=saving||cloudUI.publishing;
  by("retry").hidden=cloudUI.cloud;
  by("retry").disabled=saving;
  by("publishHelp").textContent=quick?"此瀏覽器的工作頁會直接讀取已保存的設定。跨裝置可另下載 JSON。":cloudUI.cloud?"發布後，各角色會自動套用設定。請在即時實驗控制中心查看版本及準備進度。":"本機模式用 JSON 交接試次設定，各裝置仍個別保存量測資料。";
  by("localRoleLinks").hidden=cloudUI.cloud;
}
window.HFLeaderCloudUI=state=>{cloudUI=state;refreshPublish();};
async function savePlan(retake,{backup=false}={}){
  if(saving)return;
  const publish=backup?null:window.HFCloud?.ownerRoom();
  saving=true;refreshPublish();
  try{
    let p=makePlan();
    M.validate(p);
    if(!await HFEvidence.ready(p))throw Error('缺少本次設定的放行證據，或貼片、品質設定已改變。請重新核對證據。');
    if(quick&&!backup){
      const missing=sections.slice(0,6).map((_,i)=>guard(i)).find(Boolean);
      if(missing)throw Error(missing);
    }
    if(retake){HFPlan.record(p,'需重測','leader');p=M.nextAttempt(p,HFPlan.progress());attempt=p.attempt;}
    const profiles=JSON.parse(localStorage.getItem('hf042:protocols')||'{}');
    const k=p.measurement_mode+'/'+p.settings_id, former=profiles[k];
    if(former&&(A.limitKey(former.limits)!==A.limitKey(p.limits)||JSON.stringify(former.capture)!==JSON.stringify(p.capture)))
      throw Error('此品質版本已鎖定。調整數值後請另建版本。');
    profiles[k]={limits:p.limits,capture:p.capture,updated:p.updated_utc};
    localStorage.setItem('hf042:protocols',JSON.stringify(profiles));
    if(publish){
      const sent=await HFCloud.publish(p,publish);
      HFPlan.savePlan(p);
      by('planMessage').textContent='✓ Firebase 已發布第 '+sent.rev+' 版。請等各裝置確認版本及準備就緒。';
    }else{
      HFPlan.savePlan(p);
      if(!quick||backup)HFPlan.download(M.key(p)+'_PLAN.json',p);
      by('planMessage').textContent=quick&&!backup?'✓ 本機設定已保存。請開啟下方的攝影或 EMG 工作頁。':'✓ 已下載本機設定 JSON。';
      if(quick&&!backup)by('localRoleLinks').querySelector('a[href*="view=side"]').focus();
    }
    refreshMode();preview();saveDraft();progress();
  }catch(e){by('planMessage').textContent='⚠ '+(publish?'未完成雲端發布。':'')+e.message;}
  finally{saving=false;refreshPublish();}
}
function restore(p){
  clearance=p.clearance??null;by('purpose').value=p.measurement_mode;by('person').value=p.subject;by('date').value=p.date;by('session').value=p.session;explicitSession=true;
  by('sideConfirmed').checked=p.sideConfirmed;by('channels').value=p.channels.join(',');by('equipment').value=p.equipment??'';
  by('condition').value=p.condition??'';by('trial').value=p.trial??'1';by('order').value=(p.order??[]).join(' ');
  by('settingsId').value=p.settings_id;by('muscle').value=p.muscle??'';by('phasesConfirmed').checked=!!p.phasesConfirmed;
  by('rms').value=p.processing?.rms??30;by('offset').value=p.processing?.offset??5;attempt=p.attempt;
  for(const id of Object.keys(M.pilot))by('task_'+id).checked=!!p.tasks?.includes(id);
  for(const id of Object.keys(M.preflight))by('ready_'+id).checked=!!p.readiness?.[id];
  for(const [id,v] of Object.entries({...p.limits,...p.capture}))if(by(id))by(id).value=v;
  refreshMode();by('pilotTask').value=p.task??'';refreshMode();
  lastIdentity=identity(); show(6);
}
function identity(){return ['purpose','person','date','session','condition','trial','pilotTask','muscle'].map(id=>by(id).value).join('/');}
function progress(){
  const all=HFPlan.progress(),mode=by('progressMode').value;
  const rs=M.progress(all,mode),tbody=by('progress');
  tbody.replaceChildren();
  if(mode==='formal'){
    const selected=by('person').value||'P1';
    const order=[...new Set([...by('order').value.trim().toUpperCase().split(/[\s,，、]+/).filter(v=>A.conditions[v]),...Object.keys(A.conditions)])];
    const accepted=new Set(rs.filter(r=>r.state==='已完成').map(r=>[r.subject,r.condition,r.trial].join('/')));
    by('counter').textContent='正式試次 '+accepted.size+'／180 · 顯示 '+selected;
    for(const c of order)for(let trial=1;trial<=5;trial++){
      const entries=rs.filter(r=>r.subject===selected&&r.condition===c&&+r.trial===trial);
      const n=Math.max(1,...entries.map(x=>+x.attempt));
      const latest=entries.filter(e=>+e.attempt===n);
      const chosen=entries.find(x=>x.state==='已完成');
      const status=chosen?'已選合格':(['需重測','需複核','量測中','缺少資料','缺少其他設備資料'].find(k=>latest.some(x=>x.state===k))||'未量測');
      row([selected,c+' 第 '+trial+' 次','A'+M.pad(chosen?.attempt??n),status]);
    }
  }else if(mode==='mvc'){
    by('counter').textContent='MVC 進度依受測者及貼片分開顯示';
    const placements=new Map();
    HFPlan.issued().concat(rs).filter(x=>x.measurement_mode==='mvc').forEach(x=>placements.set(x.subject+'/'+x.session,x));
    for(const s of placements.values())for(const muscle of ['AD','UT']){
      const done=[1,2,3].map(i=>rs.some(r=>r.subject===s.subject&&r.session===s.session&&r.muscle===muscle&&r.view==='mvic'+i&&r.state==='已取得'));
      row([s.subject,s.session,operatorLabels[muscle],done.map((v,i)=>(i+1)+(v?' ✓':' 待測')).join('／')]);
    }
  }else{
    by('counter').textContent=M.labelMode(mode)+' · '+rs.length+' 筆進度';
    for(const r of rs)row([r.subject,r.task?M.pilot[r.task]?.[0]:r.view,r.session,r.state]);
  }
  function row(values){const tr=tbody.insertRow();for(const value of values)tr.insertCell().textContent=value??'';}
}
form.oninput=e=>{
  const id=e.target.id;
  if(['person','date'].includes(id)){by('session').value='';by('sideConfirmed').checked=false;Object.keys(M.preflight).forEach(k=>by('ready_'+k).checked=false);session();}
  if(id==='purpose'){
    const p=HFPlan.current(by('purpose').value);
    Object.keys(M.preflight).forEach(k=>by('ready_'+k).checked=false);
    by('settingsId').value=p?.settings_id??by('purpose').value+'-01';
    for(const [k,v] of Object.entries({...defaults,...A.captureDefaults,...p?.limits,...p?.capture}))if(by(k))by(k).value=v;
    if(by('purpose').value==='practice'&&!by('person').value){by('person').value='P3';by('equipment').value='模擬設備';session();}
  }
  if(['session','channels'].includes(id)){['electrode','signal','mvc','front','side','sync'].forEach(k=>by('ready_'+k).checked=false);}
  refreshMode();
  if(identity()!==lastIdentity){attempt=1;lastIdentity=identity();by('attemptDisplay').textContent='A01';}
  if(stage===6)preview();saveDraft();progress();
};
by('newSession').onclick=()=>{session(true);by('sideConfirmed').checked=false;form.oninput({target:{id:'session'}});};
by('verifyRelease').onclick=async()=>{
  try{
    const files=[...by('releaseFiles').files], p=makePlan();
    if(!files.length)throw Error('先選擇要核對的原始證據檔案。');
    const local=await HFMVCBatch.localReferences(p);
    if(local.length)files.push(new File([await LabStorage.zip(local)],'LOCAL_MVC_APPROVED.zip'));
    const inventory=await HFEvidence.loadFiles(files);clearance=await HFEvidence.verify(p,inventory);
    if(clearance.passed)await LabStorage.save({id:'release/'+clearance.scope,name:'正式放行證據',files:files.map(f=>({name:f.name,data:f})),meta:{config:p,clearance}});
    by('releaseStatus').textContent=clearance.passed?'✓ 已核對證據並保存在本機。':'⚠ 待補：'+clearance.missing.join('、')+'。'+clearance.notes.join('');
    saveDraft();
  }catch(e){by('releaseStatus').textContent='⚠ '+e.message;}
};
by('leaderNext').onclick=async()=>{if(stage===5&&by('purpose').value==='formal'&&clearance?.passed&&!await HFEvidence.ready(makePlan()))clearance=null;const error=guard(stage);if(error){by('planMessage').textContent='⚠ '+error;return;}show(stage+1);};
by('leaderBack').onclick=()=>show(stage-1);
by('export').onclick=()=>savePlan(false);by('retry').onclick=()=>savePlan(true);
by('exportLocalPlan').onclick=()=>savePlan(false,{backup:true});
refreshPublish();
by('settingsLog').onclick=()=>HFPlan.download('HF042_品質設定異動.json',JSON.parse(localStorage.getItem('hf042:protocols')||'{}'));
HFPlan.importer(by('import'),by('planMessage'),restore);
by('progressMode').onchange=progress;
by('exportProgress').onclick=()=>HFPlan.download('HF042_此裝置進度.json',{kind:'hf_progress',records:HFPlan.progress()});
by('importProgress').onchange=async()=>{
  try{const data=JSON.parse(await by('importProgress').files[0].text());if(data.kind!=='hf_progress')throw Error('請選進度 JSON');
    HFPlan.importProgress(data.records);progress();by('planMessage').textContent='✓ 已合併進度。';
  }catch(e){by('planMessage').textContent='⚠ '+e.message;}
};
show(stage);progress();

