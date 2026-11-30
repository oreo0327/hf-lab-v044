/* Shared mode, identity, file and progress rules. */
(function(root,factory){
  if(typeof module!=='undefined') module.exports=factory(require('./analysis.js'));
  else root.HFModes=factory(root.HFAnalysis);
})(globalThis,function(A){
  'use strict';
  const modes={practice:'練習資料／非正式量測',pilot:'第二階段前測／非正式量測',mvc:'MVC 獨立量測',formal:'正式實驗'};
  const folders={practice:'01_Practice',pilot:'02_Pilot',mvc:'03_MVC',formal:'04_Formal',analysis:'05_Analysis'};
  const pilot={
    electrode:['電極貼片與訊號品質','EMG_CHECK'],baseline:['靜坐基線','BASELINE'],
    contraction:['指定肌群收縮','CONTRACTION'],cal_front:['正面三角度校驗','CAL_FRONT'],
    cal_side:['側面三角度校驗','CAL_SIDE'],sync:['三設備時間同步','SYNC'],
    zones:['自動取放辨識','ZONES'],condition:['不同料盒條件試跑','CONDITION'],
    export:['完整流程及匯出','EXPORT']
  };
  const preflight={pilot:'第二階段前測驗收完成',electrode:'電極定位確認',signal:'基線與指定收縮確認',
    mvc:'兩個肌群 MVC 均完成且與貼片紀錄一致',front:'正面角度校驗有效',side:'側面角度校驗有效',
    sync:'同步方法已透過獨立事件驗證',condition:'條件與設定一致',devices:'手機與 FlexVolt 已準備'};
  const phases={prepare:3,ramp:4,hold:3,relax:3,rest:60};
  const pad=n=>String(n).padStart(2,'0');
  const dateNow=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
  function labelMode(mode){return modes[mode]||'舊資料，類別待確認';}
  function requireValue(ok,message){if(!ok)throw Error(message);}
  function validate(p){
    requireValue(p?.kind==='hf_experiment_plan'&&A.accepts('plan',p.version)&&Object.hasOwn(modes,p.measurement_mode),
      '請使用 v0.4.2 設定檔，並選擇量測目的。');
    requireValue(/^P[1-6]$/.test(p.subject),'請從 P1～P6 選一位受測者。');
    requireValue(/^\d{4}-\d\d-\d\d$/.test(p.date)&&!isNaN(Date.parse(p.date))&&new Date(p.date).toISOString().slice(0,10)===p.date,'請選擇有效量測日期。');
    requireValue(A.sessionOK(p.session),'請使用自動產生的貼片編號，或填英數字、底線及減號。');
    requireValue(p.side===A.arm(p.subject)&&p.sideConfirmed===true,'請核對操作側並勾選確認。');
    requireValue(['AD,UT','UT,AD'].includes(p.channels?.join(',')),'請選 CH1、CH2 實際連接的肌群。');
    requireValue(!!p.settings_id?.trim(),'請選品質準則版本。');
    A.limits(p.limits);
    requireValue(typeof p.limits.emgMaxGap==='number'&&Number.isFinite(p.limits.emgMaxGap)&&p.limits.emgMaxGap>=1,'請設定容許的區間內 EMG 缺失毫秒數。');
    const bounds={threshold:[.1,1,.05],radius:[2,15,1],dwell:[60,500,20],gap:[200,2000,50],timeout:[3,60,1],minFps:[1,30,1],dark:[0,120,1],blur:[0,5000,1]};
    for(const [id,[min,max,step]] of Object.entries(bounds)){
      const value=p.capture?.[id], n=(value-min)/step;
      requireValue(typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max&&Math.abs(n-Math.round(n))<1e-7,'相機進階設定不符：'+id);
    }
    requireValue(p.capture.gap>p.capture.dwell,'追蹤中斷上限要大於區域停留時間。');
    requireValue(Number.isInteger(p.attempt)&&p.attempt>=1&&p.attempt<=99,'請使用 A01～A99 的量測嘗試。');
    if(p.measurement_mode==='formal'){
      A.context(p);
      requireValue(Array.isArray(p.order)&&p.order.length===6&&new Set(p.order).size===6&&p.order.every(c=>A.conditions[c]),'請依原訂順序填六個互異的 C 編號。');
      requireValue(Object.keys(preflight).every(k=>p.readiness?.[k]===true),'請先完成正式實驗前檢查，補齊未勾選的工作。');
    }
    if(p.measurement_mode==='pilot'){
      requireValue(p.pilot_stage===2&&Array.isArray(p.tasks)&&p.tasks.length&&p.tasks.every(k=>Object.hasOwn(pilot,k))&&p.tasks.includes(p.task),
        '請選至少一項第二階段前測及本次優先工作。');
      if(p.task==='condition') requireValue(A.conditions[p.condition]?.join()=== [p.height,p.tilt].join(),'請選實際試跑的料盒條件。');
    }
    if(p.measurement_mode==='mvc'){
      requireValue(['AD','UT'].includes(p.muscle)&&p.repetitions===3,'請選肌群，每肌群需要三次有效錄製。');
      requireValue(p.processing?.frequency===1000&&Number.isFinite(p.processing.rms)&&p.processing.rms>0&&Number.isFinite(p.processing.offset),
        '請確認 1000 Hz、RMS 視窗及 Offset。');
      requireValue(p.phasesConfirmed&&Object.keys(phases).every(k=>p.phases?.[k]===phases[k]),'請由負責人確認 MVC 計時。');
    }
    return p;
  }
  function key(p){
    if(p.measurement_mode==='formal'||!p.measurement_mode)return A.identity(p);
    const prefix=p.measurement_mode==='pilot'?'PILOT'+(p.pilot_stage||2):p.measurement_mode.toUpperCase();
    const extra=p.measurement_mode==='mvc'?p.muscle:p.measurement_mode==='pilot'?(pilot[p.task]?.[1]||'TEST'):null;
    return [prefix,p.subject,extra,p.condition,'A'+pad(p.attempt??1)].filter(Boolean).join('_');
  }
  function unique(p){return [p.measurement_mode||'legacy',p.date||'date-unknown',p.session||'session-unknown',key(p)].join('/');}
  function names(p){
    const id=key(p), mode=p.measurement_mode;
    if(mode==='mvc')return {mvc:[1,2,3].map(i=>p.version==='0.4.3'?A.mvcName(p.subject,p.muscle,i,i===p.mvc_round?p.mvc_attempt??1:1):p.subject+'_MVC_'+p.muscle+'_'+pad(i)+'.txt'),ref:p.subject+'_MVC_'+(p.version==='0.4.3'?p.muscle+'_':'')+'REF.json',
      pack:p.subject+'_MVC_'+p.muscle+'_A'+pad(p.attempt)+'.zip'};
    if(mode==='formal'||mode==='practice'){
      const out={side:id+'_SIDE.zip',front:id+'_FRONT.zip',emg:id+'_EMG.txt',binding:id+'_EMG_binding.json'};
      if(mode==='formal')Object.assign(out,{cal_side:p.subject+'_CAL_SIDE.json',cal_front:p.subject+'_CAL_FRONT.json',electrode:p.subject+'_ELECTRODE.json',quality:p.subject+'_EMG_CHECK.json'});
      return out;
    }
    const out={report:id+'_RESULT.json'};
    if(['cal_side','zones','sync','condition','export'].includes(p.task))out.side=id+'_SIDE.zip';
    if(['cal_front','sync','condition','export'].includes(p.task))out.front=id+'_FRONT.zip';
    if(['electrode','baseline','contraction','sync','condition','export'].includes(p.task)){
      out.emg=id+(out.side||out.front?'_EMG':'')+'.txt';out.binding=id+'_EMG_binding.json';
    }
    if(p.task==='cal_side')out.calibration=id+'_CAL.json';
    if(p.task==='cal_front')out.calibration=id+'_CAL.json';
    if(['electrode','baseline','contraction'].includes(p.task)){out.electrode=id+'_ELECTRODE.json';out.quality=id+'_QUALITY.json';}
    return out;
  }
  function path(p,role){
    const mode=p.measurement_mode;
    const id=mode==='formal'?['R'+pad(p.trial)+'_A'+pad(p.attempt)]:[key(p)];
    return [folders[mode]||'待確認',p.subject,p.session,p.date||'date-unknown',...(p.condition?[p.condition]:[]),...id,role].filter(Boolean).join('/');
  }
  function makeSession(subject,date,known=[]){
    const stem=date.replace(/-/g,'')+'-'+subject+'-';
    const used=new Set(known);
    let i=1;
    while(used.has(stem+pad(i)))i++;
    return stem+pad(i);
  }
  function nextAttempt(p,records=[]){
    const base=key({...p,attempt:1});
    const prior=records.filter(r=>r.measurement_mode===p.measurement_mode&&r.session===p.session&&(!r.date||r.date===p.date)&&
      (r.base_key??'')===base).map(r=>+r.attempt||0);
    const attempt=Math.max(p.attempt,...prior)+1;
    requireValue(attempt<=99,'重測編號已達 A99。請由負責人處理。');
    return {...p,attempt};
  }
  function classify(doc){
    if(['0.4.2','0.4.3'].includes(doc?.version)&&Object.hasOwn(modes,doc.measurement_mode))return doc.measurement_mode;
    if(['0.4.2','0.4.3'].includes(doc?.version)&&Object.hasOwn(modes,doc.config?.measurement_mode))return doc.config.measurement_mode;
    return 'legacy';
  }
  function progress(records,mode){return records.filter(r=>r.measurement_mode===mode);}
  return {modes,folders,pilot,preflight,phases,pad,dateNow,validate,key,unique,names,path,labelMode,makeSession,nextAttempt,classify,progress};
});

