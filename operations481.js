'use strict';
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./study-config.js'),require('./lite-core.js'));
  else root.HFOps=factory(root.HFStudy,root.HFLite);
})(globalThis,(U,F)=>{
  const good=x=>typeof x==='string'&&x.trim()!=='';
  const date=x=>Number.isFinite(Date.parse(x));
  const idFields=['subject','design_version','condition','trial','attempt','date','session','setup_id'];
  const patchFields=[...idFields,'height_cm','tilt_deg','participant_setup','quality_policy','quality_policy_version','preflight','williams_sequence',
    'operator_observation','actual_order','protocol_deviation'];
  const messages={
    CAMERA_REQUIRED:['相機尚未可用。','先開啟相機並允許權限；仍可用 EMG 頁或原生相機。'],
    CAMERA_API:['瀏覽器不支援此頁的錄影功能。','用支援 MediaRecorder 的 HTTPS 網頁，或使用原生相機保存原件。'],
    CAMERA_OPENING:['正在開啟相機。','完成後即可錄影，逾時請重試。'],
    BUSY:['正在錄製或保存目前資料。','可停止錄製，待保存完成後再切換。'],
    UNSAVED:['上一筆仍可能是唯一副本。','重試本機保存，或下載完整 ZIP 並確認另存。'],
    DUPLICATE:['本裝置已有此試次的原件。','原件安全，請選擇下一試次或建立重測。'],
    NO_RECORD:['目前沒有可用的錄製。','先量測、保存，或從歷史清單選擇。'],
    SYNC_ORDER:['請依前、中、後順序記錄。','漏記事件仍可停止保存，資料分析時會另行判定。'],
    NOT_SELECTED:['尚未選取資料或檔案。','先選擇檔案或歷史紀錄。'],
    ID_PENDING:['試次識別未填完整。','仍可暫存量測，稍後到資料補登中心確認識別。'],
    SEAT_PENDING:['座椅方案尚未確認，目前仍可進行量測，正式分析前請確認實際使用的座椅及座高。','在工作站設定選擇座椅方案，並保存實測資料。'],
    SEAT_INCOMPLETE:['人體尺寸、座高或工作站方案待確認。','仍可量測。請核對並補登實際工作站條件。'],
    SEAT_TOLERANCE:['實測肘高超出設定容許差。','仍可量測，請記錄偏差，正式分析依事前鎖定的規則。'],
    POLICY_PENDING:['正式品質規則、共同距離或補充前測尚未核定。','仍可量測。正式分析只採用量測前已核定且適用的規則。'],
    POLICY_AFTER_CAPTURE:['此品質規則在量測之後才核定。','保留探索性資料；請查找當時已鎖定且確實適用的版本。'],
    BASELINE_PENDING:['尚無可核對的本配置基線原檔。','仍可開始正式計時，稍後在 EMG 頁登記。'],
    PREFLIGHT_PENDING:['本配置前置檢查待確認。','仍可量測；具可信證據時可在補登中心補記。'],
    SEQUENCE_PENDING:['尚未分配 Williams 序列。','仍可量測；使用下一配置功能前先登記分配。'],
    ROI_MISSING:['未設定本配置的取料區或相機機位已改變。','仍可錄影片，自動分段須有原機位的有效操作區。'],
    MODEL_PENDING:['YOLO 目前未就緒。','原始錄影可繼續，量測後可用來源影片重新辨識。'],
    SAVE_FAILED:['資料未成功寫入網站儲存空間。','保持本頁開啟，重試保存或下載完整 ZIP 後開啟核對。'],
    ATTACH_FAILED:['FlexVolt 原件未能附加。','FlexVolt 原檔仍在來源位置，可核對試次或另存備援。'],
    TIMED_OUT:['操作逾時。','回到可用的功能重試。錄製、匯出與分析有各自的狀態。'],
    IMPORT_FAILED:['資料匯入未完成。','保留來源檔案，核對格式、版本及識別後重試。'],
    CANCELED:['操作已取消。','已保存原件仍可在歷史清單取得。']
  };
  const explain=(codes)=>codes.map(code=>({code,message:messages[code]?.[0]??code,resolution:messages[code]?.[1]??''}));
  const phrase=(codes)=>explain(codes).map(x=>x.message+' '+x.resolution).join(' ');
  function pendingSetup(p){
    const warnings=[];
    if(!F.valid(p))warnings.push('ID_PENDING');
    if(U.seatingMode(p)==='pending')warnings.push('SEAT_PENDING');
    else if(!U.seat(p.participant_setup,p.subject,p.quality_policy))warnings.push('SEAT_INCOMPLETE');
    if(U.elbowOutside(p))warnings.push('SEAT_TOLERANCE');
    if(!U.policy(p.quality_policy))warnings.push('POLICY_PENDING');
    else if(p.capture_timestamp&&Date.parse(p.quality_policy.approved_at)>Date.parse(p.capture_timestamp))warnings.push('POLICY_AFTER_CAPTURE');
    if(!good(p.preflight?.baseline_file)||p.preflight?.baseline_file_confirmed===false)warnings.push('BASELINE_PENDING');
    if(!U.preflight(p.preflight,p))warnings.push('PREFLIGHT_PENDING');
    if(!Number.isInteger(p.williams_sequence))warnings.push('SEQUENCE_PENDING');
    return warnings;
  }
  function assess(p,s){
    const common=[s.busy&&'BUSY',s.atRisk&&'UNSAVED',s.duplicate&&'DUPLICATE'].filter(Boolean);
    const camera=[...common,s.opening&&'CAMERA_OPENING',!s.mediaRecorder&&'CAMERA_API',!s.camera&&'CAMERA_REQUIRED'].filter(Boolean);
    const blockers=s.role==='emg'?common:camera;
    const warnings=pendingSetup(p);
    if(s.role==='side'&&!s.roi)warnings.push('ROI_MISSING');
    if(s.role!=='emg'&&!s.model)warnings.push('MODEL_PENDING');
    return {recording_allowed:!camera.length,emg_timer_allowed:!common.length,raw_save_allowed:true,preliminary_analysis_allowed:true,
      formal_analysis_eligible:F.valid(p)&&p.design_version===U.config.design_version&&U.admission(p),
      hard_blockers:blockers,setup_warnings:warnings,analysis_blockers:warnings.filter(x=>!['MODEL_PENDING','SEAT_TOLERANCE'].includes(x))};
  }
  const baselineKey=p=>[p.design_version,p.date,p.session,p.subject,p.condition,p.setup_id].join('/');
  const baselineScoped=p=>U.people.includes(p.subject)&&!!U.conditions(p.design_version).find(c=>c.id===p.condition)&&
    /^\d{4}-\d{2}-\d{2}$/.test(p.date??'')&&/^[\w-]{1,60}$/.test(p.session??'')&&/^[\w-]{1,40}$/.test(p.setup_id??'');
  function createBaseline(p,b){
    const actual=Number.isFinite(b.duration)&&b.duration>=0?b.duration:null;
    if(!good(b.filename)||actual===null)throw Error('請填寫原始基線檔名及已核對時長，或選擇 FlexVolt 原檔。');
    return {design_version:p.design_version||null,participant_id:p.subject||null,condition_id:p.condition||null,session_id:p.session||null,
      setup_id:p.setup_id||null,date:p.date||null,baseline_recording_id:b.id,baseline_filename:b.filename,baseline_file:b.filename,
      baseline_duration_s:actual,baseline_timer_completed:b.completed===true,baseline_file_confirmed:b.confirmed===true,
      baseline_timestamp:b.time,baseline_notes:b.notes??null,baseline_evidence:b.evidence,baseline_sha256:b.hash??null,
      checked:b.checked===true,checked_at:b.time};
  }
  function tempStem(now,uuid,role){
    return 'UNASSIGNED_'+now.replace(/[-:]/g,'').replace('T','_').slice(0,15)+'_'+uuid+'_'+role.toUpperCase();
  }
  function revise(meta,history,edits,reason,now){
    if(!good(reason)||!date(now))throw Error('需提供可追溯的補登理由。');
    const before=effective(meta,history),patch={};
    for(const k of patchFields)if(Object.hasOwn(edits,k)&&!U.equal(edits[k],before[k]))patch[k]=edits[k];
    if(!Object.keys(patch).length)throw Error('沒有需要保存的變更。');
    if(Object.hasOwn(patch,'quality_policy')&&before.quality_policy&&!U.equal(patch.quality_policy,before.quality_policy))
      throw Error('此筆已有量測當時的品質版本，無法改用其他門檻。');
    const after={...before,...patch};
    const condition=U.conditions(after.design_version).find(c=>c.id===after.condition);
    for(const k of ['height_cm','tilt_deg'])if(Number.isFinite(meta[k])&&Object.hasOwn(patch,k)&&!U.equal(meta[k],patch[k]))
      patch.protocol_deviation=true;
    if(condition&&(Number.isFinite(after.height_cm)&&after.height_cm!==condition.height||Number.isFinite(after.tilt_deg)&&after.tilt_deg!==condition.tilt))
      patch.protocol_deviation=true;
    if(before.protocol_deviation===true)patch.protocol_deviation=true;
    if(U.seatingMode(before)!=='pending'&&Object.hasOwn(patch,'participant_setup')&&
       ['seat_height_cm','seating_mode','reach_distance_cm'].some(k=>before.participant_setup?.[k]!=null&&
         !U.equal(before.participant_setup[k],patch.participant_setup?.[k])))patch.protocol_deviation=true;
    const oldObs=before.operator_observation;
    if(patch.operator_observation&&oldObs){
      patch.operator_observation={...patch.operator_observation,
        deviations:[...new Set([...(oldObs.deviations??[]),...(patch.operator_observation.deviations??[])])],
        stop_reason:oldObs.stop_reason||patch.operator_observation.stop_reason};
    }
    return {recording_id:meta.recording_id??meta.run_id,metadata_revision:(history?.length??0)+1,metadata_updated_at:now,
      metadata_update_reason:reason.trim(),patch,previous:Object.fromEntries(Object.keys(patch).map(k=>[k,before[k]??null]))};
  }
  function effective(meta,history=[]){
    let p={...meta};
    for(const [i,r] of history.entries()){
      if(r.recording_id!==(meta.recording_id??meta.run_id)||r.metadata_revision!==i+1||!good(r.metadata_update_reason)||!date(r.metadata_updated_at)||
          !r.patch||Object.keys(r.patch).some(k=>!patchFields.includes(k)))throw Error('修訂序號、來源或欄位不符；請保留原資料並核對。');
      if(Object.keys(r.patch).some(k=>!U.equal(r.previous?.[k]??null,p[k]??null)))throw Error('修訂前值與原始歷史不符。');
      if(r.patch.quality_policy&&p.quality_policy&&!U.equal(r.patch.quality_policy,p.quality_policy))throw Error('不可更換原量測的品質版本。');
      p={...p,...r.patch,metadata_revision:r.metadata_revision,metadata_updated_at:r.metadata_updated_at,metadata_update_reason:r.metadata_update_reason};
    }
    if(history.length){
      const extra=U.metadata(p,p.role,p.created_utc);
      // Confirmed physical dimensions stay independent from a selected condition label.
      p={...p,...extra,height_cm:p.height_cm??null,tilt_deg:p.tilt_deg??null,app_version:meta.app_version,schema_version:meta.schema_version,
        capture_timestamp:meta.capture_timestamp??meta.created_utc,operation_side:U.people.includes(p.subject)?U.hand(p.subject):null};
    }
    p.analysis_eligibility=F.valid(p)&&p.design_version===U.config.design_version&&U.admission(p)?'pending_analysis':
      F.valid(p)?'exploratory_only':'pending_metadata';
    return p;
  }
  function emgOffsetMatch(candidates,hints){
    if(hints.length!==3||!hints.every(Number.isFinite)||hints.some((t,i)=>i&&t-hints[i-1]<=1600)||candidates.length>60)return null;
    const result=[];
    for(const x of candidates){
      const offset=x.t-hints[0];
      if(Math.abs(offset)>30000)continue;
      const matches=hints.slice(1).map(t=>candidates.filter(y=>Math.abs(y.t-t-offset)<=350));
      for(const y of matches[0])for(const z of matches[1]){
        if(y.t-x.t<=1600||z.t-y.t<=1600)continue;
        const errors=[x,y,z].map((e,j)=>e.t-hints[j]);
        const estimate=errors.slice().sort((a,b)=>a-b)[1];
        if(Math.max(...errors)-Math.min(...errors)<=350)
          result.push({events:[x,y,z],hint_offset_estimate_ms:estimate,hint_residuals_ms:errors.map(x=>x-estimate),method:'unique_signal_triplet_common_offset'});
      }
    }
    return result.length===1?result[0]:null;
  }
  function observe(entry){
    if(typeof localStorage==='undefined')return;
    const safe={timestamp:new Date().toISOString(),app_version:U.config.app_version,page:location.pathname.split('/').at(-1),
      action:entry.action,status:entry.status,error_code:entry.error_code??null,
      ...Object.fromEntries(['recording_id','participant_id','condition_id','trial_id','attempt_id','device_role'].map(k=>
        [k,typeof entry[k]==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(entry[k])?entry[k]:null]))};
    [safe.message,safe.resolution]=messages[safe.error_code]??[null,null];
    try{
      const log=JSON.parse(localStorage.getItem('hf481:operations')??'[]');log.push(safe);
      localStorage.setItem('hf481:operations',JSON.stringify(log.slice(-250)));
    }catch{}
  }
  function diagnosticLink(button){
    if(!button)return;
    button.onclick=()=>{
      let log=[];
      try{log=JSON.parse(localStorage.getItem('hf481:operations')??'[]');}catch{}
      const a=document.createElement('a');a.download='operation_log.json';
      a.href=URL.createObjectURL(new Blob([JSON.stringify(log,null,2)],{type:'application/json'}));a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    };
  }
  function deadline(work,ms,discard){
    let timeout,expired=false;
    const bounded=Promise.race([Promise.resolve(work).then(value=>{if(expired)discard?.(value);return value;}),
      new Promise((_,reject)=>{timeout=setTimeout(()=>{expired=true;reject(Error(phrase(['TIMED_OUT'])));},ms);})]);
    return bounded.finally(()=>clearTimeout(timeout));
  }
  return {messages,explain,phrase,assess,pendingSetup,idFields,patchFields,baselineKey,baselineScoped,createBaseline,
    tempStem,revise,effective,emgOffsetMatch,observe,diagnosticLink,deadline};
});
