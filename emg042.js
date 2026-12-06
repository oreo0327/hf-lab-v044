'use strict';
(function(){
  const M=HFModes, letEMG=new URLSearchParams(location.search).get('role')==='emg';
  document.querySelectorAll('main>section[data-role=emg],main>section[data-role=data]').forEach(s=>{s.hidden=s.dataset.role!==(letEMG?'emg':'data');});
  if(!letEMG)return;
  let plan=null, sets=[], attempts=[1,1,1], history=[], output=null, bundle=null, archiveRaw=null, ticking=null, busy=false;
  let timerTrace=null,applyRevision=0;
  const flag=(id,s)=>E(id).textContent=s;
  const idFor=(p,name)=>(p.cloud_room?'rooms/'+p.cloud_room+'/':'')+M.unique(p)+'/'+name;
  const put=(name,files,meta,zip)=>LabStorage.save({id:idFor(plan,name),name,files,zip,meta:{version:'0.4.2',measurement_mode:plan.measurement_mode,config:plan,...meta}});
  async function recover(p,name){
    const record=await LabStorage.get(idFor(p,name));
    if(record||!p.cloud_room)return record;
    const legacy=await LabStorage.get(M.unique(p)+'/'+name);
    if(legacy?.meta?.config?.cloud_room===p.cloud_room)return legacy;
  }
  const note=(slot,file,status)=>HFPlan.noteFile(plan,slot,file,status,{publish:false});
  async function persistMVC(){
    await put('MVC_state',history.map(x=>({name:x.canonical,data:x.file})),{sets,attempts,history,output});
  }
  function nameFor(i){return plan.version==='0.4.3'?A.mvcName(plan.subject,plan.muscle,i,attempts[i-1]):M.names(plan).mvc[i-1];}
  const stageNumber=()=>sets.findIndex(x=>!x)+1||4;
  const active=()=>plan;
  window.HFActiveEMG={plan:active,applyCloud:p=>apply(p,true),busy:()=>!!ticking||busy};

  async function recheckStored(r,p){
    try{
      if(!r?.file||await hash(r.file)!==r.sha256)return null;
      const e=A.parseEMG(await r.file.text()), d=r.baseline_evidence, b=r.baselineFile;
      const baseline=d&&b&&await hash(b)===d.sha256?{signal:A.parseEMG(await b.text()),sha256:d.sha256,evidence:d}:null;
      const q=A.mvcAssessment(e,p,p.channels.indexOf(p.muscle)+1,{start:r.selected_start,end:r.selected_end,sha256:r.sha256,review:r.review_evidence,baseline});
      return q.status==='pass'?{...r,quality:q,peak:q.peak,status:'pass'}:null;
    }catch{return null;}
  }
  async function verifyStoredReference(ref,rows){
    const byTrial=t=>rows.find(r=>r.trial===t.trial&&r.sha256===t.sha256);
    return A.verifyMVCReference(ref,(t,kind)=>kind==='baseline'?byTrial(t)?.baselineFile:byTrial(t)?.file,hash);
  }
  E('exportMVCRaw').onclick=async()=>{
    try{
      const rows=history.map((r,i)=>({name:'Original/'+(i+1)+'/'+r.original,data:r.file}));
      const selected=E('mvcFile'+stageNumber())?.files[0];
      if(selected)rows.push({name:'Selected/'+selected.name,data:selected});
      if(archiveRaw)rows.push({name:'原匯入備份.zip',data:archiveRaw});
      if(!rows.length)throw Error('目前沒有已保存或已選的原始檔。');
      rows.push({name:'quality-review.json',data:JSON.stringify(history.map(({file,baselineFile,...r})=>r),null,2)});
      const name=M.key(plan)+'_MVC_RAW.zip';
      await put('MVC_原件備份',rows,{review_required:true});
      save(name,await LabStorage.zip(rows),'application/zip');
    }catch(error){flag('mvcResult',error.message);}
  };
  function list(){
    HFNaming.render(E('emgNames'),plan,HFPlan.acquired(plan));
    if(plan.measurement_mode!=='mvc')return;
    const current=stageNumber();
    flag('mvcStepText',(plan.muscle==='AD'?'前三角肌':'上斜方肌')+' · 本次貼片 '+plan.session+' · '+
      (current===4?'✓ 3/3 次有效收縮已保存':(current-1)+'/3 次有效收縮已保存 · 第 '+current+'／3 次 · 嘗試 A'+M.pad(attempts[current-1])+' · '+nameFor(current)));
    E('mvcTimerStart').disabled=current===4||!!ticking;
    E('mvcTimerStop').disabled=!ticking;
    E('computeMVC').disabled=!bundle;
    E('repairMVC').disabled=!sets.some(Boolean);
    const has=state=>HFPlan.fileRecords(plan).some(r=>r.slot==='pack'&&r.file===M.names(plan).pack&&r.status===state);
    E('confirmMVCDownload').disabled=!bundle||!has('downloadStarted')&&!has('archiveImported');
    E('confirmMVCBackup').disabled=!bundle||!has('downloadConfirmed');
    for(let i=1;i<=3;i++){
      const parent=E('mvcFile'+i).closest('.trialcard');
      parent.hidden=i!==current;
      E('mvcFile'+i).disabled=i!==current||!!ticking;
    }
    flag('mvcStatus',sets.map((x,i)=>'第 '+(i+1)+' 次 '+(x?'✓ '+x.peak.value.toFixed(2)+' µV':'待確認')).join(' · '));
  }
  async function apply(p,fromCloud=false){
    if(!fromCloud&&window.HFCloud?.enabled())throw Error('房間已啟用。請接收雲端設定，或切換本機／JSON 備援再匯入。');
    if(ticking||busy)throw Error('請停止計時，並等待本次資料完成儲存後再換設定。');
    const revision=++applyRevision;
    if(p.measurement_mode==='formal'&&p.version==='0.4.3'&&!await HFEvidence.ready(p))throw Error('尚未完成正式設定的品質證據核對。');
    if(!fromCloud&&window.HFCloud?.enabled())throw Error('此工作頁已由房間提供設定。');
    if(p.measurement_mode==='practice')throw Error('練習資料請到練習工作台。');
    const mvc=p.measurement_mode==='mvc', saved=mvc?await recover(p,'MVC_state'):null;
    const archived=mvc?await recover(p,'MVC_整包'):null;
    if(saved?.meta?.config){
      const C=HFCloudState;
      const group=cfg=>{
        const {mvc_round,mvc_attempt,...common}=C.planPayload(cfg,M);
        return C.canonical(common);
      };
      if(group(saved.meta.config)!==group(p))
        throw Error('此貼片已有同肌群與嘗試編號的 MVC 資料。請核對原設定，或由負責人另外建立嘗試，以保留原始資料。');
    }
    const restoredSets=mvc?await Promise.all((saved?.meta?.sets??[null,null,null]).map(r=>recheckStored(r,p))):null;
    const restoredOutput=saved?.meta?.output??null;
    const trustedBundle=mvc&&archived?.zip instanceof Blob&&restoredSets.every(Boolean)&&
      JSON.stringify(A.clean(archived.meta?.reference))===JSON.stringify(A.clean(restoredOutput))&&
      await verifyStoredReference(restoredOutput,restoredSets).catch(()=>false)?archived:null;
    await HFPlan.hydrateFiles(p);
    if(revision!==applyRevision)return false;
    if(ticking||busy)throw Error('操作已開始，請先完成本次儲存。');
    const same=plan&&idFor(plan,'')===idFor(p,'');
    plan=p;
    E('who').value=p.subject;E('session').value=p.session;E('side').value=p.side;E('channels').value=p.channels.join(',');
    E('emgPlanState').textContent='✓ '+HFPlan.label(p);
    const files=M.names(p);
    E('taskSection').hidden=mvc||!files.emg;
    E('conditionBaselineSection').hidden=p.measurement_mode!=='formal';
    E('electrodeSection').hidden=mvc||p.measurement_mode==='pilot'&&!['electrode','baseline','contraction','sync','export'].includes(p.task);
    E('signalsSection').hidden=E('electrodeSection').hidden;
    E('mvcSection').hidden=!mvc;
    E('emgFilename').textContent=files.emg??'本次工作不需作業肌電。';
    if(!same){
      timerTrace=null;qualityForm.reset();E('mvcQuiet').value='';E('mvcQuietVerified').checked=false;flag('mvcQuality','');
      E('taskEmg').value='';E('emgConfirm').checked=false;flag('bindingState','');
      E('inspectFile').value='';E('inspectFile').dispatchEvent(new Event('change'));
      E('electrodes').querySelectorAll('input').forEach(x=>x.checked=false);E('electrodeNotes').value='';
      mvcFiles.clear();
      for(let i=1;i<=3;i++){
        E('mvcFile'+i).value='';E('mvcWave'+i).replaceChildren();E('mvcAudit'+i).textContent='';
        E('mvcStart'+i).value='';E('mvcEnd'+i).value='';
      }
    }
    if(mvc){
      E('mvcChannel').value=String(p.channels.indexOf(p.muscle)+1);
      E('mvcChannel').disabled=true;
      sets=restoredSets;attempts=saved?.meta?.attempts??[1,1,1];
      history=saved?.meta?.history??[];output=restoredOutput;
      archiveRaw=archived?.zip instanceof Blob?archived.zip:null;
      bundle=trustedBundle;
      if(!sets.every(Boolean))output=null;
      if(history.length&&!sets.every(Boolean))flag('mvcResult','資料不足 · 已保存原始檔，可重新複核既有錄製或下載。');
      indexSavedFiles();
      if(sets.some(Boolean))flag('mvcResult',sets.every(Boolean)&&!bundle?
        '已恢復 3/3 次有效收縮。請補建 MVC 整包並重新同步。':
        '已恢復 '+sets.filter(Boolean).length+'/3 次有效收縮。若雲端紀錄不完整，請使用重新同步。');
    }
    list();
    return true;
  }
  ['who','session','side','channels'].forEach(id=>E(id).disabled=true);
  for(const [id,strip] of [['copyEMG',false],['copyEMGStem',true]])E(id).onclick=async()=>{
    try{const n=M.names(plan).emg;if(!n)throw Error('本次沒有作業 EMG 檔。');await HFNaming.copy(strip?n.replace(/\.txt$/,''):n);flag('bindingState','✓ 已複製');}
    catch(e){flag('bindingState','⚠ '+e.message);}
  };
  E('bindEmg').onclick=async()=>{
    if(busy)return;busy=true;
    try{
      if(!plan)throw Error('先開啟本次設定。');
      const f=E('taskEmg').files[0], filename=M.names(plan).emg;
      if(!f||!filename)throw Error('請選本次 FlexVolt 原始檔。');
      const operator=E('bindOperator').value.trim();
      if(!E('emgConfirm').checked||!operator)throw Error('填確認人，並勾選此檔確實屬於本次設定。');
      if(f.name!==filename&&!E('renameConsent').checked)throw Error('原檔名稱與建議名稱不同。若確定是本次錄製，請勾選建立標準名稱副本。');
      const e=A.parseEMG(await f.text());
      if((e.meta.session??e.meta.session_id??plan.session)!==plan.session)throw Error('原始檔頭的貼片編號與本次設定不一致。');
      const sha256=await hash(f),record={...plan,kind:'emg_binding',view:'emg',filename,original_filename:f.name,
        sha256,original_sha256:sha256,signature:e.signature,confirmed:true,operator,created_utc:new Date().toISOString()};
      const root=M.path(plan,'EMG'), n=M.names(plan).binding;
      const data=[{name:root+'/'+filename,data:f},{name:root+'/'+n,data:JSON.stringify(record,null,2)}];
      if(f.name!==filename)data.push({name:root+'/原始檔名/'+f.name,data:f});
      const zip=await LabStorage.zip(data), zipName=M.key(plan)+'_EMG.zip';
      await put('EMG_'+sha256,data,{binding:record},zip);
      for(const [slot,file] of [['emg',filename],['binding',n],['emg_zip',zipName]]){
        HFPlan.noteFile(plan,slot,file,'localSaved');
        HFPlan.record(plan,'已取得',slot,file);
      }
      save(zipName,zip,'application/zip');
      HFPlan.noteFile(plan,'emg_zip',zipName,'downloadStarted');list();
      flag('bindingState','✓ 配對包已存入瀏覽器，並已發起下載。請確認下載檔後交給資料整理員。');
      if(plan.measurement_id&&!await window.HFCloud?.report('saved'))
        flag('bindingState','⚠ 配對包已存入瀏覽器。Firebase 尚未確認保存回報，請查看即時控制中心並重送。');
    }catch(e){flag('bindingState','⚠ '+e.message);}
    finally{busy=false;}
  };
  function stopTimer(text,completed=false){
    if(timerTrace){timerTrace.ended_utc=new Date().toISOString();timerTrace.completed=completed;}
    if(ticking)clearInterval(ticking);ticking=null;
    flag('mvcTimer',text);window.dispatchEvent(new CustomEvent('hf-mvc-phase',{detail:null}));list();
  }
  E('mvcTimerStart').onclick=async()=>{
    if(plan?.measurement_mode!=='mvc'||ticking)return;
    const index=stageNumber();if(index===4)return;
    if(plan.measurement_id){
      const cloud=window.HFCloud, series=plan.mvc_grouping==='series';
      try{
        if(!series&&(plan.mvc_round!==index||plan.mvc_attempt!==attempts[index-1]))
          throw Error('此舊版房間須發布相應收縮。若已有原檔，可轉離線批次處理。');
        if(!(series&&cloud?.seriesStarted?.(plan))){
          const reason=cloud?.gate();if(reason)throw Error(reason);
          if(!await cloud?.report('recording',undefined,{strict:true,beforeStart:true}))throw Error('Firebase 尚未接受錄製回報。');
        }
      }catch(e){flag('mvcTimer','⚠ '+e.message);return;}
    }
    const phases=plan.phases, stages=[['準備姿勢',phases.prepare],['逐漸施力',phases.ramp],['維持最大收縮',phases.hold],['逐漸放鬆',phases.relax],['休息',phases.rest]];
    timerTrace={trial:index,attempt:attempts[index-1],started_utc:new Date().toISOString(),planned_seconds:{...phases},completed:false};
    let phase=0,end=performance.now()+phases.prepare*1000;
    const update=()=>{
      if(document.hidden){stopTimer('⚠ 離開畫面，計時已停止。休息並確認姿勢後重試。');return;}
      const now=performance.now();
      while(now>=end){phase++;if(phase===stages.length){stopTimer('✓ 本次計時完成。匯入 TXT，拖曳最大維持區間後確認。',true);return;}
        end+=stages[phase][1]*1000;}
      flag('mvcTimer','第 '+index+' 次 · '+stages[phase][0]+' '+Math.ceil((end-now)/1000)+' 秒');
      window.dispatchEvent(new CustomEvent('hf-mvc-phase',{detail:{label:stages[phase][0],remaining:Math.ceil((end-now)/1000),duration:stages[phase][1],trial:index}}));
    };
    ticking=setInterval(update,100);list();update();
  };
  E('mvcTimerStop').onclick=()=>stopTimer('已停止。確認不適原因並休息。');
  for(const id of ['copyMVC','copyMVCStem'])E(id).onclick=async()=>{
    const i=stageNumber();
    if(!plan||plan.measurement_mode!=='mvc'||i>3)return;
    try{await HFNaming.copy(id==='copyMVCStem'?nameFor(i).replace(/\.txt$/,''):nameFor(i));flag('mvcResult','✓ 已複製。');}
    catch(e){flag('mvcResult','⚠ '+e.message);}
  };
  function processingMatches(e){
    const p=plan.processing, sig=JSON.parse(e.signature);
    const filters=sig.filters??[], rms=filters.find(f=>f.type==='RMS')?.params?.windowSize?.value;
    const offset=filters.find(f=>f.type==='Offset')?.params?.offset?.value??0;
    return sig.frequency===p.frequency&&+rms===p.rms&&+offset===p.offset;
  }
  E('conditionBaselineInspect').onclick=async()=>{
    try{
      const file=E('conditionBaselineFile').files[0];if(!file)throw Error('請選基線原檔');
      const signal=A.parseEMG(await file.text());
      flag('conditionBaselineResult','原檔時鐘 '+signal.audit.clock+' · '+signal.audit.start+' ～ '+(signal.audit.end+1)+' ms。請確認至少 10 秒靜坐區間。');
    }catch(e){flag('conditionBaselineResult',e.message);}
  };
  E('conditionBaselineSave').onclick=async()=>{
    if(busy)return;
    busy=true;
    try{
      const p=plan,file=E('conditionBaselineFile').files[0],operator=E('conditionBaselineOperator').value.trim(),
        reason=E('conditionBaselineReason').value.trim(),start=A.num(E('conditionBaselineStart').value),end=A.num(E('conditionBaselineEnd').value);
      if(p?.measurement_mode!=='formal'||!file||!operator||!reason)throw Error('需要正式條件設定、原檔、確認人及確認依據');
      const signal=A.parseEMG(await file.text()),sha256=await hash(file);
      if((signal.meta.session??signal.meta.session_id??p.session)!==p.session)throw Error('基線原檔貼片不同');
      const checked=A.conditionBaseline(signal,start,end,p.limits);
      const name=p.subject+'_'+p.condition+'_BASELINE',filename=name+'.txt';
      const doc={kind:'condition_baseline',version:p.version,measurement_mode:'formal',condition:p.condition,subject:p.subject,
        session:p.session,side:p.side,channels:p.channels,date:p.date,settings_id:p.settings_id,original:file.name,filename,
        sha256,start,end,operator,reason,checked,confirmed:true,reviewed_utc:new Date().toISOString()};
      const files=[{name:filename,data:file},{name:name+'.json',data:JSON.stringify(doc,null,2)}];
      const zip=await LabStorage.zip(files);
      await put('baseline/'+sha256,files,{baseline:doc},zip);
      save(name+'.zip',zip,'application/zip');
      flag('conditionBaselineResult','基線原檔和確認紀錄已保存在瀏覽器，並已觸發 ZIP 下載。');
    }catch(e){flag('conditionBaselineResult','未完成：'+e.message);}
    finally{busy=false;}
  };
  flag('mvcPolicy',A.mvcQualityPolicy.reason);
  const qualityForm=HFMVCQualityForm(E('mvcQuiet').closest('label'),'liveMVC');
  async function examineMVC(){
    const index=stageNumber(), x=mvcFiles.get(index);
    if(!x)throw Error('請先匯入當次原始檔。');
    const start=A.num(E('mvcStart'+index).value),end=A.num(E('mvcEnd'+index).value),channel=+E('mvcChannel').value;
    if(!processingMatches(x.emg)||sets.some(y=>y&&y.signature!==x.emg.signature))throw Error('FlexVolt 處理設定與本次或前一次不同。');
    const operator=E('mvcOperator').value.trim(), reason=E('mvcReason').value.trim();
    let evidence;
    try{evidence=await qualityForm.collect({plan,channel,operator,reason,sha256:x.sha256,start,end,source:x.file,
      quiet:E('mvcQuiet').files[0],quietConfirmed:E('mvcQuietVerified').checked,confirmedLive:E('mvcSameSession').checked});}
    catch(error){flag('mvcQuality','待複核 · '+error.message);throw error;}
    const quality=A.mvcAssessment(x.emg,plan,channel,{start,end,sha256:x.sha256,...evidence});
    const spread=A.mvcSpread([...sets.filter(Boolean).map(y=>y.peak.value),quality.peak?.value]);
    const text=quality.clipping?.selected?A.mvcQualityText(quality):'';
    flag('mvcQuality',A.mvcQualityMessage(quality)+' '+text+(spread?' 三次差異 '+spread.pct.toFixed(1)+'%。':''));
    return {quality,spread,...evidence};
  }
  E('mvcCheckQuality').onclick=async()=>{
    if(busy||ticking)return;
    try{await examineMVC();}catch(e){flag('mvcQuality',e.message);}
  };
  async function review(valid){
    if(busy||ticking)return;busy=true;
    try{
      if(plan?.measurement_mode!=='mvc')throw Error('請載入獨立 MVC 設定。');
      const i=stageNumber(), x=mvcFiles.get(i), operator=E('mvcOperator').value.trim(), reason=E('mvcReason').value.trim();
      if(i>3)throw Error('三次有效收縮已完成。需補測時由負責人另開嘗試。');
      if(plan.measurement_id&&plan.mvc_grouping!=='series'&&(plan.mvc_round!==i||plan.mvc_attempt!==attempts[i-1]))throw Error('請等待負責人發布對應的收縮次數及嘗試編號，再保存本次資料。');
      if(!x||!operator||valid&&!E('mvcSameSession').checked)throw Error('請匯入當次檔案及填確認人。要確認有效時，請核對同次貼片。');
      if(sets.some(r=>r?.sha256===x.sha256)||history.some(r=>r.sha256===x.sha256&&r.trial!==i))throw Error('同一原始檔不能重複算作新的一次收縮。');
      const start=A.num(E('mvcStart'+i).value),end=A.num(E('mvcEnd'+i).value),channel=+E('mvcChannel').value;
      if(!valid&&!reason)throw Error('請填不合格原因。');
      const result=valid?await examineMVC():await examineMVC().catch(()=>null),peak=result?.quality.peak??null;
      if(valid&&result.quality.status!=='pass')throw Error(A.mvcQualityMessage(result.quality)+'。可下載原始檔，或選「保存不合格嘗試」。');
      const entry={trial:i,attempt:attempts[i-1],file:x.file,original:x.file.name,canonical:nameFor(i),sha256:x.sha256,
        quality:result?.quality??null,spread:result?.spread??null,baselineFile:result?.baseline?.file??null,
        review_evidence:result?.review,baseline_evidence:result?.baseline?.evidence,status:valid?'pass':'invalid',
        measure:plan.measurement_id?{room:plan.cloud_room,id:plan.measurement_id,rev:plan.cloud_revision,hash:plan.cloud_hash}:null,
        timer_evidence:timerTrace?.trial===i&&timerTrace.attempt===attempts[i-1]?structuredClone(timerTrace):null,
        source_clock:{type:x.emg.audit.clock,start_ms:x.emg.audit.start,end_ms:x.emg.audit.end},
        signature:x.emg.signature,operator,reason,reviewed_utc:new Date().toISOString(),valid,selected_start:start,selected_end:end,peak,audit:x.emg.audit};
      const previous={history:[...history],sets:[...sets],attempts:[...attempts],output};
      try{
        history.push(entry);
        if(valid)sets[i-1]=entry;
        else attempts[i-1]=Math.min(99,attempts[i-1]+1);
        if(sets.every(Boolean))output=buildRef(channel);
        await persistMVC();
      }catch(e){({history,sets,attempts,output}=previous);throw e;}
      if(valid){note('mvc'+i,entry.canonical,'localSaved');HFPlan.record(plan,'已取得','mvic'+i,entry.canonical);}
      else HFPlan.record(plan,'需重測','mvic'+i+'_A'+entry.attempt);
      mvcFiles.delete(i);E('mvcFile'+i).value='';E('mvcWave'+i).replaceChildren();E('mvcAudit'+i).textContent='';
      E('mvcStart'+i).value='';E('mvcEnd'+i).value='';
      E('mvcSameSession').checked=false;E('mvcReason').value='';list();
      if(valid)await finishMVC();
      else flag('mvcResult','✓ 已保留未通過的原始檔。請用下一個嘗試編號。');
    }catch(e){flag('mvcResult','⚠ '+e.message);}
    finally{busy=false;}
  }
  function buildRef(channel){
    const group_review={compared_originals:qualityForm.group(),source_hashes:sets.map(r=>r.sha256),operator:E('mvcOperator').value.trim(),
      reason:E('mvcReason').value.trim(),reviewed_utc:new Date().toISOString()};
    if(A.mvcGroupQuality(sets.map(r=>({...r.quality,sha256:r.sha256})),group_review).status!=='pass')return null;
    const trials=sets.map(r=>({...r.peak,trial:r.trial,source:r.canonical,original:r.original,sha256:r.sha256,operator:r.operator,reviewed_utc:r.reviewed_utc,
      review_evidence:r.review_evidence,baseline_evidence:r.baseline_evidence}));
    return {...plan,channel,muscle:plan.muscle,signature:sets[0].signature,trials,value:Math.max(...trials.map(r=>r.value)),
      method:'maximum_of_3_selected_hold_500ms_processed_means',mvc_quality_policy:A.mvcQualityPolicy.version,group_review,confirmed:true,operator:sets[2].operator,created_utc:new Date().toISOString(),valid:true,
      review_history:history.map(({file,baselineFile,...r})=>r),mvc_spread:A.mvcSpread(trials.map(t=>t.value)),sop_review:'three_valid_contractions_confirmed',sop_evidence:{planned_seconds:plan.phases,intervals:sets.slice(1).map((r,i)=>{
        const a=sets[i].source_clock,b=r.source_clock;
        const estimate=a?.type==='epoch_ms'&&b?.type==='epoch_ms'?b.start_ms-a.end_ms-1:null;
        return {before:r.trial,recording_interval_estimate_ms:estimate,possible_shorter_than_sop:estimate===null?null:estimate<plan.phases.rest*1000,
          physiological_rest_verified:false};
      })}};
  }
  E('acceptMVIC').onclick=()=>review(true);
  E('rejectMVIC').onclick=()=>review(false);
  function indexSavedFiles(){
    for(const entry of sets.filter(Boolean))note('mvc'+entry.trial,entry.canonical,'localSaved');
    if(bundle){
      const names=M.names(plan);note('pack',names.pack,'zipReady');
      note('ref',names.ref,'localSaved');note('pack',names.pack,'localSaved');
    }
  }
  async function ensureBundle(){
    if(bundle||!sets.every(Boolean))return;
    output??=buildRef(+E('mvcChannel').value);
    if(!output)throw Error('待複核 · 三次差異達研究提示門檻。比對原始波形及量測紀錄，勾選確認並填依據後用「修復保存紀錄」。');
    await verifyStoredReference(output,sets);
    const names=M.names(plan), root=M.path(plan,'MVC_'+plan.muscle);
    const files=sets.map(r=>({name:root+'/MVIC'+r.trial+'/'+r.canonical,data:r.file}));
    files.push({name:root+'/'+names.ref,data:JSON.stringify(output,null,2)});
    for(const r of sets){
      if(r.baseline_evidence?.origin!=='independent')continue;
      const name=root+'/Baseline/'+r.baseline_evidence.sha256+'.txt';
      if(!files.some(f=>f.name===name))files.push({name,data:r.baselineFile});
    }
    for(const r of history.filter(x=>!x.valid))files.push({name:root+'/未合格/MVIC'+r.trial+'_A'+M.pad(r.attempt)+'/'+r.original,data:r.file});
    const zip=await LabStorage.zip(files);
    if(archiveRaw)await put('MVC_封存歷史/'+await hash(archiveRaw),[],{review_required:true},archiveRaw);
    await persistMVC();
    await put('MVC_整包',files,{reference:output},zip);
    bundle={id:idFor(plan,'MVC_整包'),zip};
    indexSavedFiles();
    HFPlan.record(plan,'已取得','mvc_reference',names.ref);
    HFPlan.record(plan,'已取得','mvc_pack',names.pack);
    list();
  }
  async function finishMVC(){
    const progress=sets.filter(Boolean).length+'/3 次有效收縮已保存在此瀏覽器。';
    flag('mvcResult',progress);
    try{
      await ensureBundle();
      const collection=bundle&&plan.measurement_id?{id:bundle.id,name:M.names(plan).pack,saved:true,cfg:{...plan,view:'emg'}}:null;
      if(collection)await window.HFCollect?.saved(collection,{defer:true});
      if(plan.measurement_id){
        if(!window.HFCloud?.syncMVC)throw Error('Firebase 尚未啟用，請開啟原房間。');
        await window.HFCloud.syncMVC(plan,sets,bundle);
      }
      const status=bundle?' 參考值與完整 ZIP 已保存在此瀏覽器。請下載、確認檔案及備份，負責人可繼續完成本次蒐集。':'';
      flag('mvcResult','✓ '+progress+status+(plan.measurement_id?' Firebase 已確認保存紀錄。':''));
      if(collection)window.HFCollect?.retry?.();
    }catch(e){flag('mvcResult','⚠ '+progress+' '+e.message+' 可用「修復保存紀錄／重新同步」，已保存的收縮無須重測。');}
    finally{list();}
  }
  async function importMVCArchive(file){
    if(plan?.measurement_mode!=='mvc')throw Error('請先開啟原本肌群的 MVC 設定。');
    if(plan.measurement_id&&plan.mvc_grouping!=='series'&&plan.mvc_round!==3)throw Error('請由負責人開啟原肌群的第三次量測，以核對整包及原有雲端紀錄。');
    const names=M.names(plan), root=M.path(plan,'MVC_'+plan.muscle);
    const files=await LabStorage.unzip(file), byPath=new Map(files.map(r=>[r.name,r.data]));
    if(byPath.size!==files.length)throw Error('ZIP 內有重複路徑，請選原始 MVC 整包。');
    const doc=byPath.get(root+'/'+names.ref);
    if(!doc)throw Error('ZIP 中找不到對應本次設定的 MVC 參考值。');
    const ref=JSON.parse(await doc.text());
    const C=HFCloudState;
    if(C.canonical(C.planPayload(ref,M))!==C.canonical(C.planPayload(plan,M))||
      ['cloud_room','measurement_id','cloud_revision','cloud_hash'].some(k=>(ref[k]??null)!==(plan[k]??null))||
      ref.method!=='maximum_of_3_selected_hold_500ms_processed_means'||ref.valid!==true||
      ref.confirmed!==true||!ref.operator||ref.trials?.length!==3||ref.channel!==plan.channels.indexOf(plan.muscle)+1)
      throw Error('ZIP 的肌群、貼片、通道、雲端設定版本或有效收縮確認不符。');
    archiveRaw=file;
    await put('MVC_匯入原封存/'+await hash(file),[],{reference:ref,review_required:true},file);
    await A.verifyMVCReference(ref,(t,kind)=>byPath.get(root+(kind==='baseline'?'/Baseline/'+t.baseline_evidence.sha256+'.txt':'/MVIC'+t.trial+'/'+t.source)),hash);
    const recovered=[], hashes=new Set();
    for(let i=1;i<=3;i++){
      const trial=ref.trials.find(t=>t.trial===i);
      const record=ref.review_history?.find(r=>r.trial===i&&r.valid===true&&r.canonical===trial?.source&&r.sha256===trial?.sha256);
      const source=byPath.get(root+'/MVIC'+i+'/'+trial?.source);
      if(!record||!Number.isInteger(record.attempt)||record.attempt<1||record.attempt>99||!record.operator)
        throw Error('ZIP 缺少第 '+i+' 次的有效收縮複核紀錄。');
      const canonical=plan.version==='0.4.3'?A.mvcName(plan.subject,plan.muscle,i,record.attempt):names.mvc[i-1];
      if(trial.source!==canonical||!source||hashes.has(trial.sha256)||await hash(source)!==trial.sha256||
        sets[i-1]&&sets[i-1].sha256!==trial.sha256)throw Error('第 '+i+' 次原檔缺件、重複或 SHA-256 不符。');
      const emg=A.parseEMG(await source.text()), peak=A.maximum500(emg,trial.selected_start,trial.selected_end,ref.channel);
      if(!processingMatches(emg)||emg.signature!==ref.signature||peak.start!==trial.start||peak.end!==trial.end||
        peak.value!==trial.value||A.emgTiming(emg,peak.start,peak.end,plan.limits).severe)
        throw Error('第 '+i+' 次的處理設定、500 ms 參考值或時戳不符。');
      hashes.add(trial.sha256);
      const b=trial.baseline_evidence;
      const baselineFile=b?.origin==='independent'?byPath.get(root+'/Baseline/'+b.sha256+'.txt'):source;
      const recoveredTrial=await recheckStored({...record,trial:i,canonical,signature:emg.signature,peak,baselineFile,review_evidence:trial.review_evidence,
        baseline_evidence:b,file:new File([source],record.original??canonical)},plan);
      if(!recoveredTrial)throw Error('第 '+i+' 次品質證據未能恢復。');
      recovered.push(recoveredTrial);
    }
    if(ref.value!==Math.max(...recovered.map(r=>r.peak.value)))throw Error('參考值與三次原始資料不符。');
    const zip=file.slice(0,file.size,'application/zip'), id=idFor(plan,'MVC_整包');
    const restoredHistory=ref.review_history.flatMap(r=>{
      if(r.valid===true)return recovered.filter(x=>x.trial===r.trial&&x.attempt===r.attempt);
      const original=byPath.get(root+'/未合格/MVIC'+r.trial+'_A'+M.pad(r.attempt)+'/'+r.original);
      if(!original)return [];
      return [{...r,file:new File([original],r.original)}];
    });
    await put('MVC_state',recovered.map(r=>({name:r.canonical,data:r.file})),
      {sets:recovered,attempts:recovered.map(r=>r.attempt),history:restoredHistory,output:ref});
    sets=recovered;attempts=recovered.map(r=>r.attempt);history=restoredHistory;output=ref;
    if(!bundle){await put('MVC_整包',files,{reference:ref},zip);bundle={id,zip};}
    indexSavedFiles();
    for(const [slot,name] of [['ref',names.ref],['pack',names.pack],...recovered.map(r=>['mvc'+r.trial,r.canonical])])
      note(slot,name,'archiveImported');
    await finishMVC();
  }
  E('restoreMVCZip').onchange=async()=>{
    const input=E('restoreMVCZip'), file=input.files[0];
    if(!file||busy||ticking){input.value='';return;}
    busy=true;
    try{await importMVCArchive(file);}
    catch(e){flag('mvcResult','⚠ 無法恢復 ZIP。'+e.message);}
    finally{input.value='';busy=false;list();}
  };
  E('repairMVC').onclick=async()=>{
    if(busy||!sets.some(Boolean))return;
    busy=true;
    try{indexSavedFiles();await finishMVC();}finally{busy=false;}
  };
  async function markDownload(stage){
    const names=M.names(plan);
    for(const [slot,file] of [['ref',names.ref],['pack',names.pack],...sets.map(r=>['mvc'+r.trial,r.canonical])])
      if(stage!=='downloadConfirmed'||HFPlan.fileRecords(plan).some(r=>r.slot===slot&&r.file===file&&['downloadStarted','archiveImported'].includes(r.status)))
        note(slot,file,stage);
    list();
    if(plan.measurement_id){
      try{await window.HFCloud.syncMVC(plan,sets,bundle);}
      catch(e){flag('mvcResult','⚠ 操作已記在此瀏覽器，Firebase 尚未確認。'+e.message+' 請重新同步。');}
    }
  }
  E('confirmMVCDownload').onclick=()=>{
    flag('mvcResult','✓ 已由操作者確認下載檔存在且可開啟。');
    return markDownload('downloadConfirmed');
  };
  E('confirmMVCBackup').onclick=()=>{
    flag('mvcResult','✓ 已由操作者確認另行備份。');
    return markDownload('manualBackup');
  };
  E('computeMVC').onclick=async()=>{
    if(busy)return;
    busy=true;
    try{
      if(!bundle)throw Error('還需要三次有效收縮並保存整包。');
      save(M.names(plan).pack,bundle.zip,'application/zip');
      flag('mvcResult','已觸發 ZIP 下載。開啟檔案，確認內含三次原始檔及參考值後再回報。');
      await markDownload('downloadStarted');
    }catch(e){flag('mvcResult','⚠ '+e.message);}
    finally{busy=false;}
  };
  HFPlan.importer(E('emgPlan'),E('emgPlanState'),apply);
  const roomRequested=HFCloudState.roomOK(new URLSearchParams(location.search).get("room"));
  const launch=roomRequested?null:HFPlan.current();
  if(launch&&launch.measurement_mode!=='practice') apply(launch).catch(e=>flag('emgPlanState','⚠ '+e.message));
})();

