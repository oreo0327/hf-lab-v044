'use strict';
(()=>{
  const U=HFStudy,F=HFLite,O=HFOps,S=LabStorage,C=U.config,$=s=>document.getElementById(s),form=$('metadataForm');
  let roster=[],plan={},pending;
  const say=s=>{$('reviewStatus').textContent=s;};
  const json=(name,v)=>({name,data:new Blob([JSON.stringify(v,null,2)],{type:'application/json'})});
  const storeKey=id=>'lite/review/'+id;
  function add(id,name,label,choices){
    const el=document.createElement('label'),control=document.createElement(Array.isArray(choices)?'select':'input');
    el.append(label,control);control.name=name;
    if(Array.isArray(choices))for(const [value,label] of [['','保留現值'],...choices])control.add(new Option(label,value));
    else control.type=choices??'text';
    if(control.type==='number')control.step='any';
    $(id).append(el);
  }
  const select=a=>a.map(x=>[x,x]);
  for(const [name,label,choices] of [
    ['subject','受測者',select(U.people)],['design_version','實驗版本',select(Object.keys(C.designs))],
    ['condition','配置',select(U.conditions(C.design_version).map(c=>c.id))],['height_cm','實測高度（cm）','number'],
    ['tilt_deg','實測傾角（°）','number'],['trial','試次','number'],['attempt','重測','number']])
    add('identityEdits',name,label,choices);
  for(const [name,label,type] of [['date','日期','date'],['session','貼片 session'],['setup_id','共用機位'],['williams_sequence','Williams 序列','number'],
      ['actual_order','實際操作順序'],['quality','量測前已核定的品質版本']])add('setupEdits',name,label,type);
  add('seatEdits','seating_mode','實際座椅方案',[['fixed','固定'],['adjustable','可調式'],['pending','尚未確認']]);
  for(const [k,l] of [['seat_height_cm','實際座高'],['elbow_height_cm','坐姿肘高'],['acromion_height_cm','坐姿肩峰高'],
    ['reach_distance_cm','共同取料距離']])add('seatEdits',k,l+'（cm）','number');
  add('seatEdits','footrest_used','腳踏板',[['yes','有'],['no','無']]);add('seatEdits','setup_notes','人體尺寸／工作站備註');
  for(const [k,l] of [['drops','掉落'],['regrips','重抓'],['missed_target','未放入']])add('observationEdits',k,l+'次數','number');
  for(const [k,l] of [['deviations','實際操作偏差（逗號分隔）'],['stop_reason','不適及停止原因'],['observation_notes','其他觀察']])add('observationEdits',k,l);
  add('observationEdits','protocol_deviation','違反研究設定',[['yes','有，保留排除紀錄']]);
  const pick=()=>[...$('reviewList').querySelectorAll('input:checked')].map(x=>roster[+x.value]);
  function model(r){return O.effective(r.meta,r.revisions);}
  function stateText(p){return ({pending_metadata:'待補登',pending_analysis:'可執行正式品質檢查',exploratory_only:'探索性／設定或品質規則待確認'}[p.analysis_eligibility])??'待分析';}
  function clear(){
    pending=null;$('commitRevision').disabled=true;$('reviewHelp').textContent='先勾選資料並預覽前後差異。';$('difference').textContent='';
  }
  async function refresh(){
    const ids=(await S.list()).filter(id=>id.startsWith('lite/'));
    roster=(await Promise.all(ids.map(id=>S.get(id)))).filter(r=>r?.meta?.kind==='hf_lite_capture');
    plan=(await S.get('study048/G02/plan'))?.plan??{};
    const table=document.createElement('table'),hr=table.createTHead().insertRow(),body=table.createTBody();
    for(const text of ['選取','原始檔案','有效識別','狀態／缺漏','修訂']){
      const th=document.createElement('th');th.textContent=text;hr.append(th);
    }
    for(const [i,r] of roster.entries()){
      const row=body.insertRow(),sel=document.createElement('input');sel.type='checkbox';sel.value=i;sel.setAttribute('aria-label','選取 '+r.name);
      row.insertCell().append(sel);
      try{
        const p=model(r);
        for(const value of [r.name,[p.subject,p.condition,p.trial,p.attempt,p.role].map(x=>x??'—').join(' / '),
          stateText(p)+' · '+O.explain(O.pendingSetup(p)).map(x=>x.message).join(' '),p.metadata_revision??0])
          row.insertCell().textContent=value;
      }catch(e){row.insertCell().textContent=r.name+' · '+e.message;sel.disabled=true;}
    }
    $('reviewList').replaceChildren(table);clear();say('本機 '+roster.length+' 筆。其他設備可先匯入原始 ZIP。');
  }
  const rawValue=(name)=>form.elements[name].value.trim();
  const read=(name,numeric=false)=>rawValue(name)===''?undefined:numeric?Number(rawValue(name)):rawValue(name);
  function makeEdits(p,multi){
    const edits={};
    for(const k of [...O.idFields,'height_cm','tilt_deg','williams_sequence','actual_order']){
      const v=read(k,['height_cm','tilt_deg','williams_sequence','trial','attempt'].includes(k));
      if(v!==undefined)edits[k]=v;
    }
    if(multi&&['subject','condition','design_version','attempt','trial','date','height_cm','tilt_deg','actual_order'].some(k=>Object.hasOwn(edits,k)))
      throw Error('多筆只可修訂共同設定，身分、實際因子與試次請逐筆核對。');
    let cfg={...p,...edits};
    if(edits.quality_policy_version)delete edits.quality_policy_version;
    const q=read('quality');
    if(q){
      const policy=plan.policies?.[q];
      if(!policy||!U.policy(policy)||Date.parse(policy.approved_at)>Date.parse(p.capture_timestamp??p.created_utc))
        throw Error('找不到量測前已鎖定的品質設定，請選擇當時實際適用的版本。');
      edits.quality_policy=policy;edits.quality_policy_version=q;
    }
    if(form.elements.prior_baseline.checked){
      const checked=plan.checks?.[O.baselineKey(cfg)];
      if(!checked||!U.preflight(checked,cfg))throw Error('未找到這個日期／貼片／配置／機位的有效基線和前置紀錄。');
      edits.preflight=checked;
    }
    if(form.elements.plan_seat.checked){
      const seat=plan.seats?.[cfg.subject];
      if(!seat)throw Error('研究設定未保存此受測者工作站。');
      edits.participant_setup=seat;
    }
    const measured={};
    for(const k of ['seating_mode','seat_height_cm','elbow_height_cm','acromion_height_cm','reach_distance_cm','footrest_used','setup_notes']){
      const value=read(k,k.endsWith('_cm'));
      if(value!==undefined)measured[k]=k==='footrest_used'?value==='yes':value;
    }
    if(Object.keys(measured).length||form.elements.seat_confirmed.checked){
      const mode=measured.seating_mode??p.participant_setup?.seating_mode??'pending';
      edits.participant_setup={...p.participant_setup,...edits.participant_setup,...measured,participant_id:cfg.subject,dominant_hand:U.people.includes(cfg.subject)?U.hand(cfg.subject):null,
        desk_height_cm:C.desk_height_cm,seating_mode:mode,seat_adjustable:mode==='pending'?null:mode==='adjustable',
        footrest_used:measured.footrest_used??edits.participant_setup?.footrest_used??p.participant_setup?.footrest_used??null,
        setup_timestamp:p.participant_setup?.setup_timestamp??'',
        seat_setup_confirmed:form.elements.seat_confirmed.checked};
      if(!edits.participant_setup.setup_timestamp)edits.participant_setup.setup_timestamp=new Date().toISOString();
    }
    const counts=Object.fromEntries(['drops','regrips','missed_target'].map(k=>[k,read(k,true)])),deviations=read('deviations'),stop=read('stop_reason');
    if(form.elements.observation_confirmed.checked||deviations||stop||read('observation_notes')){
      if(multi)throw Error('現場次數及偏差請逐筆登記。');
      const observed=form.elements.observation_confirmed.checked;
      if(observed&&!Object.values(counts).every(a=>Number.isInteger(a)&&a>=0&&a<=999))throw Error('請填寫三種實際失誤次數（含 0）。');
      edits.operator_observation={...p.operator_observation,...(observed?{...counts,status:'observed'}:{}),
        deviations:deviations?.split(/[,，、]/).map(x=>x.trim()).filter(Boolean)??p.operator_observation?.deviations??[],
        stop_reason:stop??p.operator_observation?.stop_reason,notes:read('observation_notes')??p.operator_observation?.notes};
    }
    if(read('protocol_deviation')==='yes')edits.protocol_deviation=true;
    cfg={...cfg,...edits};
    for(const [key,min,max] of [['trial',1,5],['attempt',1,99],['williams_sequence',1,6]]){
      if(Object.hasOwn(edits,key)&&(!Number.isInteger(edits[key])||edits[key]<min||edits[key]>max))throw Error(key+' 超出範圍。');
    }
    for(const [key,min,max] of [['height_cm',1,250],['tilt_deg',-90,90]])
      if(Object.hasOwn(edits,key)&&(!Number.isFinite(edits[key])||edits[key]<min||edits[key]>max))throw Error(key+' 超出範圍。');
    return edits;
  }
  $('previewRevision').onclick=()=>{
    try{
      const chosen=pick(),scope=new Set(chosen.map(r=>{const p=model(r);return [p.subject,p.design_version,p.condition,p.date,p.session,p.setup_id].join('/');}));
      if(!chosen.length||!form.elements.attested.checked)throw Error('請選取資料並勾選來源確認。');
      if(chosen.length>1&&(scope.size!==1||chosen.some(r=>!O.baselineScoped(model(r)))))
        throw Error('批次僅限同受測者、同配置、同日期、同貼片及同機位，請逐筆核對。');
      pending=chosen.map(r=>({r,revision:O.revise(r.meta,r.revisions,makeEdits(model(r),chosen.length>1),
        rawValue('reason'),new Date().toISOString())}));
      $('difference').textContent=JSON.stringify(pending.map(({r,revision})=>({file:r.name,before:revision.previous,after:revision.patch,
        status:stateText(O.effective(r.meta,[...r.revisions??[],revision]))})),null,2);
      $('commitRevision').disabled=false;$('reviewHelp').textContent='已預覽。保存後再按「前往重新分析」重跑技術品質與配對。';
    }catch(e){clear();$('reviewHelp').textContent=e.message;}
  };
  form.oninput=clear;$('reviewList').onchange=clear;
  form.onsubmit=async e=>{
    e.preventDefault();if(!pending)return;
    const selection=pending;$('commitRevision').disabled=true;say('正在保存修訂。原始檔維持原樣。');
    try{
      await S.updateMany(selection.map(x=>x.r.id),old=>selection.map(({r,revision})=>{
        const existing=old.get(r.id);
        if(!existing||existing.meta.run_id!==r.meta.run_id||!U.equal(existing.revisions??[],r.revisions??[]))
          throw Error('資料已在另一個工作頁更新，請重新預覽。');
        const revisions=[...existing.revisions??[],revision];
        return [r.id,{...existing,revisions,files:[...existing.files.filter(f=>f.name!=='metadata-revisions.json'),json('metadata-revisions.json',revisions)]}];
      }));
      O.observe({action:'revise_metadata',status:'ok'});await refresh();say('修訂已保存並重新判定設定狀態，請執行批次分析。');
    }catch(e){say(e.message+' 原件仍保留，可重新預覽與重試。');O.observe({action:'revise_metadata',status:'warning',error_code:'SAVE_FAILED'});}
  };
  const out=(name,data)=>{const a=document.createElement('a');a.download=name;a.href=URL.createObjectURL(data);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),90000);};
  $('bundleRevised').onclick=async()=>{
    const chosen=pick();
    if(!chosen.length){say('請先勾選要下載的量測。');return;}
    try{
      say('正在建立 ZIP，可稍後重試。');
      for(const r of chosen)out(r.name,await O.deadline(S.zip(r.files),180000));
      say('已提出下載請求，請開啟 ZIP 核對原件及修訂檔。');
    }catch(e){say('ZIP 建立失敗：'+e.message+' 可逐筆重試。');}
  };
  $('importCapture').onchange=async()=>{
    const input=$('importCapture'),file=input.files[0];if(!file)return;
    say('正在讀取錄製 ZIP。');
    try{
      const entries=await S.unzip(file,{maxEntries:30,maxBytes:350e6,maxEntryBytes:250e6,verifyStored:true,signal:AbortSignal.timeout(60000)});
      const raw=entries.find(x=>x.name==='meta.json'),audit=entries.find(x=>x.name==='metadata-revisions.json');
      if(!raw)throw Error('ZIP 缺少錄製中繼資料。');
      const meta=JSON.parse(await raw.data.text()),revisions=audit?JSON.parse(await audit.data.text()):[];
      const uuid=meta.recording_id??meta.run_id;
      if(meta.kind!=='hf_lite_capture'||!F.roles.includes(meta.role)||!uuid||!/^[a-zA-Z0-9-]{1,80}$/.test(uuid)||
         (meta.raw_name&&!entries.some(x=>x.name===meta.raw_name)))throw Error('錄製識別、角色或原件無法核對。');
      model({meta,revisions});
      const id=storeKey(uuid)+'/'+meta.role;
      if((await S.list()).some(key=>roster.some(r=>r.id===key&&(r.meta.recording_id??r.meta.run_id)===uuid)))throw Error('本機已有此錄製，請直接選擇。');
      await S.update(id,old=>{if(old)throw Error('本機已有此錄製，請直接選擇。');return {id,meta,revisions,name:file.name,files:entries};});
      await refresh();say('已匯入可補登的錄製，包含原件與修訂。');
    }catch(e){say('匯入失敗：'+e.message+' 原始 ZIP 未變更。');O.observe({action:'import_capture',status:'warning',error_code:'IMPORT_FAILED'});}
    finally{input.value='';}
  };
  $('openAnalyze').onclick=()=>location.href='lite-analysis.html';
  O.diagnosticLink($('operationLog'));refresh().catch(e=>say('本機資料無法讀取：'+e.message+'。可保留原始 ZIP 後重試。'));
})();
