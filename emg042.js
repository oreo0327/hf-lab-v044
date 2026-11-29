'use strict';
(function(){
  const M=HFModes, letEMG=new URLSearchParams(location.search).get('role')==='emg';
  document.querySelectorAll('main>section[data-role=emg],main>section[data-role=data]').forEach(s=>{s.hidden=s.dataset.role!==(letEMG?'emg':'data');});
  if(!letEMG)return;
  let plan=null, sets=[], attempts=[1,1,1], history=[], output=null, ticking=null, busy=false;
  const flag=(id,s)=>E(id).textContent=s;
  const put=(name,files,meta)=>LabStorage.save({id:M.unique(plan)+'/'+name,name,files,meta:{version:'0.4.2',measurement_mode:plan.measurement_mode,config:plan,...meta}});
  async function persistMVC(){
    await put('MVC_state',history.map(x=>({name:x.canonical,data:x.file})),{sets,attempts,history,output});
  }
  function nameFor(i){return plan.version==='0.4.3'?A.mvcName(plan.subject,plan.muscle,i,attempts[i-1]):M.names(plan).mvc[i-1];}
  const stageNumber=()=>sets.findIndex(x=>!x)+1||4;
  const active=()=>plan;
  window.HFActiveEMG={plan:active,applyCloud:p=>apply(p,true),busy:()=>!!ticking||busy};
  function list(){
    HFNaming.render(E('emgNames'),plan,HFPlan.acquired(plan));
    if(plan.measurement_mode!=='mvc')return;
    const current=stageNumber();
    flag('mvcStepText',(plan.muscle==='AD'?'前三角肌':'上斜方肌')+' · 本次貼片 '+plan.session+' · '+
      (current===4?'✓ 三次有效錄製已完成':'第 '+current+'／3 次 · 嘗試 A'+M.pad(attempts[current-1])+' · '+nameFor(current)));
    E('mvcTimerStart').disabled=current===4||!!ticking;
    E('mvcTimerStop').disabled=!ticking;
    E('computeMVC').disabled=!output;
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
    if(p.measurement_mode==='formal'&&p.version==='0.4.3'&&!await HFEvidence.ready(p))throw Error('尚未完成正式設定的品質證據核對。');
    if(!fromCloud&&window.HFCloud?.enabled())throw Error('此工作頁已由房間提供設定。');
    if(p.measurement_mode==='practice')throw Error('練習資料請到練習工作台。');
    const same=plan&&M.unique(plan)===M.unique(p);
    plan=p;
    E('who').value=p.subject;E('session').value=p.session;E('side').value=p.side;E('channels').value=p.channels.join(',');
    E('emgPlanState').textContent='✓ '+HFPlan.label(p);
    const files=M.names(p), mvc=p.measurement_mode==='mvc';
    E('taskSection').hidden=mvc||!files.emg;
    E('electrodeSection').hidden=mvc||p.measurement_mode==='pilot'&&!['electrode','baseline','contraction','sync','export'].includes(p.task);
    E('signalsSection').hidden=E('electrodeSection').hidden;
    E('mvcSection').hidden=!mvc;
    E('emgFilename').textContent=files.emg??'本次工作不需作業肌電。';
    if(!same){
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
      const saved=await LabStorage.get(M.unique(p)+'/MVC_state').catch(()=>null);
      sets=saved?.meta?.sets??[null,null,null];attempts=saved?.meta?.attempts??[1,1,1];
      history=saved?.meta?.history??[];output=saved?.meta?.output??null;
    }
    list();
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
      const earlier=await LabStorage.get(M.unique(plan)+'/EMG_'+sha256).catch(()=>null);
      if(!earlier)await put('EMG_'+sha256,data,{binding:record});
      save(M.key(plan)+'_EMG.zip',await LabStorage.zip(data),'application/zip');
      if(plan.measurement_id)window.HFCloud?.report('saved').catch(()=>{});HFPlan.record(plan,'已取得','emg',filename);HFPlan.record(plan,'已取得','binding',n);list();
      flag('bindingState','✓ 已下載配對包，內含標準檔名、原始檔與雜湊。交給資料整理員。');
    }catch(e){flag('bindingState','⚠ '+e.message);}
    finally{busy=false;}
  };
  function stopTimer(text){
    if(ticking)clearInterval(ticking);ticking=null;
    flag('mvcTimer',text);window.dispatchEvent(new CustomEvent('hf-mvc-phase',{detail:null}));list();
  }
  E('mvcTimerStart').onclick=()=>{
    if(plan?.measurement_mode!=='mvc'||ticking)return;
    const index=stageNumber();if(index===4)return;
    if(plan.measurement_id){const g=window.HFCloud?.gate();if(g){flag('mvcTimer','⚠ '+g);return;}if(plan.mvc_round!==index||plan.mvc_attempt!==attempts[index-1]){flag('mvcTimer','⚠ 等待負責人發布第 '+index+' 次與目前嘗試編號。');return;}window.HFCloud?.report('recording').catch(e=>flag('mvcTimer','⚠ '+e.message));}
    const stages=[['準備姿勢',3],['逐漸施力',4],['維持最大收縮',3],['逐漸放鬆',3],['休息',60]];
    let phase=0,end=performance.now()+3000;
    const update=()=>{
      if(document.hidden){stopTimer('⚠ 離開畫面，計時已停止。休息並確認姿勢後重試。');return;}
      const now=performance.now();
      while(now>=end){phase++;if(phase===stages.length){stopTimer('✓ 本次計時完成。匯入 TXT，拖曳最大維持區間後確認。');if(plan.measurement_id)window.HFCloud?.report('ended').catch(()=>{});return;}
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
  async function review(valid){
    if(busy||ticking)return;busy=true;
    try{
      if(plan?.measurement_mode!=='mvc')throw Error('請載入獨立 MVC 設定。');
      const i=stageNumber(), x=mvcFiles.get(i), operator=E('mvcOperator').value.trim(), reason=E('mvcReason').value.trim();
      if(i>3)throw Error('三次有效收縮已完成。需補測時由負責人另開嘗試。');
      if(!x||!operator||!E('mvcSameSession').checked)throw Error('請匯入當次檔案，填確認人，並核對同次貼片。');
      if(history.some(r=>r.sha256===x.sha256))throw Error('同一原始檔不能重複算作新的一次收縮。');
      const start=A.num(E('mvcStart'+i).value),end=A.num(E('mvcEnd'+i).value),channel=+E('mvcChannel').value;
      if(!valid&&!reason)throw Error('請填不合格原因。');
      let peak=null;
      if(valid){
        if(!processingMatches(x.emg)||sets.some(y=>y&&y.signature!==x.emg.signature))throw Error('原始檔 RMS、Offset 或其他處理設定與本次設定或前一次不同。');
        peak=A.maximum500(x.emg,start,end,channel);
        const q=A.emgTiming(x.emg,peak.start,peak.end,plan.limits);
        if(q.severe)throw Error('500 ms 區段的原始時間不可靠。另存不合格嘗試並補測。');
      }
      const entry={trial:i,attempt:attempts[i-1],file:x.file,original:x.file.name,canonical:nameFor(i),sha256:x.sha256,
        signature:x.emg.signature,operator,reason,reviewed_utc:new Date().toISOString(),valid,selected_start:start,selected_end:end,peak,audit:x.emg.audit};
      const previous={history:[...history],sets:[...sets],attempts:[...attempts],output};
      try{
        history.push(entry);
        if(valid)sets[i-1]=entry;
        else attempts[i-1]=Math.min(99,attempts[i-1]+1);
        if(sets.every(Boolean))output=buildRef(channel);
        await persistMVC();
      }catch(e){({history,sets,attempts,output}=previous);throw e;}
      if(valid){HFPlan.record(plan,'已取得','mvic'+i,entry.canonical);if(plan.measurement_id)window.HFCloud?.report('saved').catch(()=>{});}
      else HFPlan.record(plan,'需重測','mvic'+i+'_A'+entry.attempt);
      mvcFiles.delete(i);E('mvcFile'+i).value='';E('mvcWave'+i).replaceChildren();E('mvcAudit'+i).textContent='';
      E('mvcStart'+i).value='';E('mvcEnd'+i).value='';
      E('mvcSameSession').checked=false;E('mvcReason').value='';list();
      flag('mvcResult',output?'✓ 已建立三次中最高的參考值 '+output.value.toFixed(2)+' µV。請下載整包。':
        valid?'✓ 已保存此有效收縮。下一次使用畫面的檔名。':'✓ 已保留未通過的原始檔。請用下一個嘗試編號。');
    }catch(e){flag('mvcResult','⚠ '+e.message);}
    finally{busy=false;}
  }
  function buildRef(channel){
    const trials=sets.map(r=>({...r.peak,trial:r.trial,source:r.canonical,original:r.original,sha256:r.sha256,operator:r.operator,reviewed_utc:r.reviewed_utc}));
    return {...plan,channel,muscle:plan.muscle,signature:sets[0].signature,trials,value:Math.max(...trials.map(r=>r.value)),
      method:'maximum_of_3_selected_hold_500ms_processed_means',confirmed:true,operator:sets[2].operator,created_utc:new Date().toISOString(),valid:true,
      review_history:history.map(({file,...r})=>r)};
  }
  E('acceptMVIC').onclick=()=>review(true);
  E('rejectMVIC').onclick=()=>review(false);
  E('computeMVC').onclick=async()=>{
    try{
      if(!output)throw Error('還需要三次有效收縮。');
      const names=M.names(plan), root=M.path(plan,'MVC_'+plan.muscle);
      const files=sets.map(r=>({name:root+'/MVIC'+r.trial+'/'+r.canonical,data:r.file}));
      files.push({name:root+'/'+names.ref,data:JSON.stringify(output,null,2)});
      for(const r of history.filter(x=>!x.valid))files.push({name:root+'/未合格/MVIC'+r.trial+'_A'+M.pad(r.attempt)+'/'+r.original,data:r.file});
      await put('MVC_整包',files,{reference:output});
      save(names.pack,await LabStorage.zip(files),'application/zip');
      HFPlan.record(plan,'已取得','mvc_reference',names.ref);list();
      flag('mvcResult','✓ 已下載原始 MVC 與參考值。交給負責人與資料整理員。');
    }catch(e){flag('mvcResult','⚠ '+e.message);}
  };
  HFPlan.importer(E('emgPlan'),E('emgPlanState'),apply);
  const roomRequested=HFCloudState.roomOK(new URLSearchParams(location.search).get("room"));
  const launch=roomRequested?null:HFPlan.current();
  if(launch&&launch.measurement_mode!=='practice') apply(launch).catch(e=>flag('emgPlanState','⚠ '+e.message));
})();

