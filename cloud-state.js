/* Management state only. No measurement samples or hardware controls. */
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory();
  else root.HFCloudState=factory();
})(globalThis,function(){
  'use strict';
  const roles={side:'側面攝影',front:'正面攝影',emg:'EMG 操作',data:'資料整理',helper:'現場實驗協助',observer:'觀察人員'};
  const collaboration={solo:'單人操作',flex:'彈性協作',team:'完整團隊'};
  const operatingRoles=['side','front','emg','data'];
  const ownerActor=(role,device)=>operatingRoles.includes(role)&&roomOK(device)?'@'+role+'_'+device:null;
  const states={draft:'草稿',published:'已發布，等待設備確認',ready:'全部已回報準備',locked:'設定已鎖定',
    recording:'量測流程已宣布',saving:'等待各設備保存',review:'待品質複核',complete:'資料蒐集完成',
    redo:'需重測',cancelled:'已取消',paused:'已暫停',archived:'控制已封存，研究資料待核對'};
  const sequence={published:['ready','paused','cancelled'],ready:['locked','paused','cancelled'],
    locked:['recording','cancelled'],recording:['saving','redo','cancelled','archived'],saving:['review','redo','cancelled','archived'],
    review:['complete','redo','cancelled'],paused:['published','cancelled']};
  const terminal=['complete','redo','cancelled','archived'];
  const status={received:'已套用設定',ack:'已確認版本',ready:'準備完成',recording:'量測中',ended:'量測結束',mvic:'有效收縮已保存在瀏覽器',saved:'檔案已保存',
    backed:'檔案已另外備份',collected:'裝置回報集中收件與驗證',fault:'發生異常',review:'需要複核',passed:'正式分析合格',withdrawn:'正式分析資格已撤銷'};
  const reportOrder=['received','ack','ready','recording','ended','mvic','saved','collected','backed'];
  const activePhases=['locked','recording','saving','review'];
  const pilotRoles={cal_side:['side'],cal_front:['front'],zones:['side'],electrode:['emg'],baseline:['emg'],contraction:['emg'],sync:['side','front','emg'],condition:['side','front','emg'],export:['side','front','emg']};
  const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const roomOK=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
  const requirements=p=>p.measurement_mode==='mvc'?['emg']:p.measurement_mode==='pilot'?(pilotRoles[p.task]??[]):['side','front','emg'];
  function pick(obj,keys){return Object.fromEntries(keys.filter(k=>obj?.[k]!==undefined).map(k=>[k,obj[k]]));}
  const calibration=['mae','rmse','max','sampleMs','stableSD','validPct','coveragePct','maxGap','fps','emgPct','emgMaxGap','syncMs'];
  const capture=['threshold','radius','dwell','gap','timeout','minFps','dark','blur'];
  const scalar=['study_id','sop_version','mvc_grouping','kind','version','measurement_mode','subject','side','sideConfirmed','session','date','attempt','settings_id','condition','height','tilt','trial','pilot_stage','task','muscle','repetitions','phasesConfirmed','mvc_round','mvc_attempt'];
  function planPayload(source,M){
    const mode=source.measurement_mode;
    const p=pick(source,scalar);
    p.limits=pick(source.limits,calibration);
    p.capture=pick(source.capture,capture);
    p.channels=[...source.channels];
    if(mode==='formal'){
      p.order=[...source.order];p.readiness=pick(source.readiness,Object.keys(M.preflight));
      if(source.clearance?.fingerprint)p.clearance={fingerprint:source.clearance.fingerprint,scope:source.clearance.scope,passed:source.clearance.passed===true};
    }
    if(mode==='pilot')p.tasks=[...source.tasks];
    if(mode==='mvc'){
      p.processing=pick(source.processing,['frequency','rms','offset']);
      p.phases=pick(source.phases,['prepare','ramp','hold','relax','rest']);
      p.mvc_round=source.mvc_round??1;p.mvc_attempt=source.mvc_attempt??1;
    }
    M.validate(p);
    return p;
  }
  const canonical=x=>Array.isArray(x)?'['+x.map(canonical).join(',')+']':x&&typeof x==='object'?
    '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
  async function digest(x){
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(x)))),b=>b.toString(16).padStart(2,'0')).join('');
  }
  function change(control,phase,reason,at){
    if(!sequence[control?.phase]?.includes(phase))throw Error('目前不能進入「'+states[phase]+'」。請重新讀取房間狀態。');
    if(['redo','cancelled','archived'].includes(phase)&&!reason)throw Error('請填取消或重測原因。');
    return {...control,phase,step:control.step+1,reason:reason||'none',at};
  }
  function same(control,snapshot){return control?.id===snapshot?.id&&control?.rev===snapshot?.rev&&control?.hash===snapshot?.hash;}
  function advancePlan(p,redo=false){
    if(redo){
      if(p.measurement_mode==='mvc'){
        if((p.mvc_attempt??1)>=99)throw Error('MVC 嘗試已達 A99。');
        return {...p,mvc_attempt:(p.mvc_attempt??1)+1};
      }
      if(p.attempt>=99)throw Error('嘗試已達 A99。');
      return {...p,attempt:p.attempt+1};
    }
    if(p.measurement_mode==='mvc'){
      if((p.mvc_round??1)===3)throw Error('本肌群已到第三次，請建立另一肌群設定。');
      return {...p,mvc_round:(p.mvc_round??1)+1,mvc_attempt:1};
    }
    if(p.measurement_mode!=='formal')throw Error('請在設定頁選下一個前測或練習項目。');
    if(p.trial<5)return {...p,trial:p.trial+1,attempt:1};
    const next=p.order.indexOf(p.condition)+1;
    if(next<=0||next>=p.order.length)throw Error('此受測者的原訂條件已走完。請由負責人選下一位。');
    const condition=p.order[next];
    return {...p,trial:1,condition,height:'A'+Math.ceil(+condition[1]/2),tilt:+condition[1]%2?0:30,attempt:1};
  }
  function formalProgress(plans,results,controls={}){
    const result={collected:new Set(),review:new Set(),eligible:new Set()};
    for(const [id,entry] of Object.entries(plans??{})){
      const p=entry.config;
      if(p?.measurement_mode!=='formal')continue;
      const key=[p.subject,p.condition,p.trial].join('/');
      if(controls?.[id]?.review||controls?.[id]?.complete)result.collected.add(key);
      if(controls?.[id]?.review&&!controls?.[id]?.complete)result.review.add(key);
      if(Object.values(results?.[id]??{}).some(r=>r.passed&&!r.withdrawn)&&!controls?.[id]?.redo&&!controls?.[id]?.cancelled)result.eligible.add(key);
    }
    result.review=new Set([...result.collected].filter(k=>!result.eligible.has(k)));
    return Object.fromEntries(Object.entries(result).map(([k,v])=>[k,v.size]));
  }
  function diagnoseMVC(room){
    const c=room?.control, actor=room?.primary?.emg, plan=room?.plans?.[c?.id], p=plan?.config;
    const reports=room?.reports?.[c?.id]?.[actor]??{};
    return {room_mode:room?.meta?.mode,phase:c?.phase,subject:p?.subject,muscle:p?.muscle,round:p?.mvc_round,session:p?.session,
      revision:c?.rev,version_matches:!!plan&&plan.rev===c?.rev&&plan.hash===c?.hash,primary_emg_defined:!!actor,
      recording:!!reports.recording,ended:!!reports.ended,mvic:!!reports.mvic,
      missing_recording:p?.measurement_mode==='mvc'&&['recording','saving'].includes(c?.phase)&&!reports.recording};
  }
  function modeProgress(current,plans,history){
    const mode=current.measurement_mode;
    const completed=new Set();
    for(const [id,{config:p}] of Object.entries(plans??{})){
      if(p.measurement_mode!==mode||p.subject!==current.subject||p.session!==current.session||!history?.[id]?.complete)continue;
      if(mode==='pilot'&&current.tasks.includes(p.task))completed.add(p.task);
      if(mode==='mvc'&&p.muscle===current.muscle)completed.add(p.mvc_round);
    }
    return completed.size;
  }
  return {roles,collaboration,operatingRoles,ownerActor,states,sequence,status,reportOrder,activePhases,terminal,requirements,pilotRoles,random,roomOK,canonical,digest,planPayload,change,same,advancePlan,formalProgress,modeProgress,diagnoseMVC};
});

