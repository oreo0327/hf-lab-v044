(() => {
  'use strict';
  const B=HFMVCBatch,S=LabStorage,A=HFAnalysis,$=id=>document.getElementById(id), form=$('mvcProfile');
  const project=B.ID+'project';
  const empty=()=>({profiles:{},reviews:[],refs:[],events:[],issues:[]});
  let state=empty(), records=[], allRecords=[], subject='P1', muscle='AD', loaded=null, generation=0, controller=null;
  const msg=text=>{$('mvcStatus').textContent=text;};
  const pick=(id,rows)=>$(id).replaceChildren(...rows.map(r=>new Option(r.label,r.value)));
  const scopeKey=()=>form.elements.study_id.value+'/'+subject;
  const liveProfile=()=>state.profiles[scopeKey()];
  const scope=()=>{const p=liveProfile();if(!p)throw Error('先確認本位受測者的通道與貼片');return p;};
  const group=()=>liveProfile()&&B.groupId(liveProfile(),subject,muscle);
  const currentReviews=id=>[1,2,3].map(i=>state.reviews.findLast(r=>r.group===id&&r.trial===i));
  const append=(parent,tag,value)=>{const el=document.createElement(tag);el.textContent=value;parent.append(el);return el;};
  async function save(change){
    state=(await S.update(project,previous=>{
      const data=previous?.data??empty();change(data);return {name:'MVC 批次研究索引',data};
    })).data;
  }
  async function readAll(){
    const ids=(await S.list()).filter(id=>id.startsWith(B.ID+'source/'));
    allRecords=(await Promise.all(ids.map(id=>S.get(id)))).filter(Boolean);
    records=allRecords.map(({files,...r})=>r);
    state=(await S.get(project))?.data??empty();
  }
  function hydrate(){
    $('offlineQuiet').value='';$('offlineQuietVerified').checked=false;
    const p=liveProfile();
    for(const name of ['session','date','side','channels','operator'])form.elements[name].value=name==='channels'?p?.channels?.join(',')??'':p?.[name]??'';
    form.elements.settings_id.value=p?.settings_id??'formal-01';
    form.elements.confirmed.checked=!!p;
    form.elements.subject.value=subject;
  }
  function dashboard(){
    const root=$('mvcMatrix'), targets=[];
    const study=form.elements.study_id.value;
    let found=0,valid=0,active=0;
    for(const s of B.subjects)for(const m of B.muscles){
      const p=state.profiles[study+'/'+s], id=p&&B.groupId(p,s,m);
      const available=[1,2,3].filter(i=>B.sourcesBySlot(records,s,m,i).some(r=>!r.diagnostic)).length;
      const passed=currentReviews(id).filter(r=>r?.status==='pass').length;
      const ref=B.activeReference(state.refs,state.events,id);
      const verified=ref?.mvc_quality_policy===A.mvcQualityPolicy.version;
      found+=available;valid+=passed;active+=verified?1:0;
      const button=document.createElement('button');button.type='button';button.className='secondary mvc-tile';
      button.setAttribute('aria-pressed',String(s===subject&&m===muscle));
      button.textContent=s+' · '+m+' · 可解析 '+available+'/3 · 已確認 '+passed+'/3 · '+(verified?ref.value.toFixed(2)+' µV':ref?'舊版待重新驗證':'待核定參考值');
      button.onclick=()=>{subject=s;muscle=m;hydrate();render();};
      targets.push(button);
    }
    root.replaceChildren(...targets);
    $('mvcCounts').textContent='可解析原始收縮槽位 '+found+'/36 · 人工確認 '+valid+'/36 · 有效參考版本 '+active+'/12。';
  }
  function versions(){
    const id=group(), list=state.refs.filter(x=>x.mvc_group_id===id), ref=B.activeReference(list,state.events,id);
    const value=$('mvcVersions').value;
    pick('mvcVersions',list.map((x,i)=>({value:x.reference_id,label:'第 '+(i+1)+' 版 · '+x.value.toFixed(2)+' µV'+
      (ref?.reference_id===x.reference_id?(x.mvc_quality_policy===A.mvcQualityPolicy.version?' · 已選用':' · 舊版待驗證'):state.events.some(e=>e.action==='revoke'&&e.ref===x.reference_id)?' · 已撤銷':'')})));
    if(list.some(x=>x.reference_id===value))$('mvcVersions').value=value;
    const current=list.find(x=>x.reference_id===$('mvcVersions').value);
    $('mvcVersionInfo').textContent=current?[current.reference_id,'理由：'+current.reason,'各次 µV：'+current.trials.map(t=>t.value.toFixed(2)).join('／'),
      ref&&current!==ref?'與有效版差值 '+(current.value-ref.value).toFixed(2)+' µV':'',...state.events.filter(e=>e.ref===current.reference_id).map(e=>e.at+' '+e.action+' '+e.reason)].filter(Boolean).join('\n'):'尚未建立本次貼片的參考版';
  }
  function comparison(){
    $('mvcCompare').replaceChildren();
    for(let i=1;i<=3;i++){
      const selected=currentReviews(group())[i-1], prev=currentReviews(group())[i-2];
      const src=records.find(x=>x.source_id===selected?.source_id), prior=records.find(x=>x.source_id===prev?.source_id);
      const notice=i>1?B.timingNotice(prior,src):null;
      append($('mvcCompare'),'h3','第 '+i+' 次收縮'+(selected?' · '+(A.mvcStatusLabels[selected.status]??'舊版待驗證')+(selected.peak?' '+selected.peak.value.toFixed(2)+' µV':''):' · 待複核'));
      if(notice)append($('mvcCompare'),'p',notice.estimated_interval_ms===null?'缺少可比錄製時鐘，無法確認休息是否足夠。':
        '兩檔錄製間隔約 '+(notice.estimated_interval_ms/1000).toFixed(2)+' 秒。'+(notice.flag==='possible_rest_under_60s'?'可能低於 SOP 60 秒。':'')+
        '此數值使用檔案時戳，實際生理休息時間待查。');
      for(const s of B.sourcesBySlot(records,subject,muscle,i)){
        const a=s.signal?.audit, q=s.signal?.settings;
        append($('mvcCompare'),'p',[s.name,s.bytes+' bytes',s.source_id,
          a?'原始時間 '+a.start+'～'+a.end+' ms · 重複 '+a.duplicate_groups+' 群 · 最長缺口 '+a.max_missing_ms+' ms':'解析失敗：'+s.diagnostic,
          q?[q.frequency+' Hz','RMS '+q.rms+' ms','Offset '+q.offset+' µV'].join('／'):'',
          s.locations.map(x=>x.path).join('、')].filter(Boolean).join(' · ')).className='mvc-record';
      }
      if(selected)append($('mvcCompare'),'p','複核 '+selected.reviewed_utc+' · '+selected.operator+' · '+selected.reason);
    }
  }
  function choices(){
    const old=$('mvcSource').value, round=+$('mvcRound').value;
    const rows=B.sourcesBySlot(records,subject,muscle,round);
    pick('mvcSource',[{value:'',label:rows.length?'請核對並選擇原始檔':'尚未取得'},...rows.map(r=>({value:r.source_id,label:r.name+
      ' · '+r.sha256.slice(0,10)+(r.diagnostic?' · 解析失敗':r.locations.length>1?' · '+r.locations.length+' 個來源位置':'')}))]);
    const prior=currentReviews(group())[round-1]?.source_id;
    if(rows.some(x=>x.source_id===old||x.source_id===prior))$('mvcSource').value=rows.some(x=>x.source_id===old)?old:prior;
    else if(rows.length===1)$('mvcSource').value=rows[0].source_id;
  }
  async function loadWave(){
    const token=++generation, choice=$('mvcSource').value;
    const r=allRecords.find(item=>item.source_id===choice), p=liveProfile();
    loaded=null;
    $('mvcWave').replaceChildren();$('mvcCandidate').textContent='';$('mvcAliasVerified').checked=false;
    for(const id of ['mvcStart','mvcEnd','mvcReason'])$(id).value='';
    if(!r){$('mvcSummary').textContent='等待原始檔。';return;}
    const d=r.signal?.audit,q=r.signal?.settings;
    $('mvcSummary').textContent=[r.name,r.source_id,r.diagnostic??('原始 '+d.samples+'；不同時戳 '+d.unique_timestamps+'；重複群組 '+d.duplicate_groups+
      '；排除 '+d.excluded+'；可用 '+d.usable+'。最大時戳間隔 '+d.max_timestamp_interval_ms+' ms；清理後最長無可用樣本 '+d.max_missing_ms+
      ' ms（原始時戳缺樣 '+d.raw_max_missing_ms+' ms）。倒序 '+d.reverse+'；取樣 '+q.frequency+' Hz；RMS '+q.rms+' ms；Offset '+q.offset+' µV。')].join('\n');
    if(r.diagnostic)return;
    const emg=A.parseEMG(await r.files[0].data.text());if(token!==generation)return;
    loaded={record:r,emg};
    const prior=currentReviews(group())[r.round-1];
    if(prior?.sha256===r.sha256&&prior.peak){
      $('mvcStart').value=prior.peak.selected_start;$('mvcEnd').value=prior.peak.selected_end;
      $('mvcReason').value=prior.reason??'';
    }
    const chosenChannel=p?.channels.indexOf(muscle)+1;
    const plot=(channel,col,label,handler)=>{
      const div=append($('mvcWave'),'div','');
      const step=Math.max(1,Math.ceil(emg.rows.length/10000));
      const points=emg.rows.filter((_,i)=>i%step===0||i===emg.rows.length-1).map(row=>[row[0],row[col]]);
      HFChart(div,'CH'+channel+' · '+label,points,handler?{onRange:(a,b)=>{$('mvcStart').value=Math.round(a);$('mvcEnd').value=Math.round(b);}}:{});
    };
    for(const channel of [1,2]){
      plot(channel,channel,'Raw');plot(channel,channel+2,'Processed · µV',chosenChannel===channel);
    }
    const previous=currentReviews(group())[r.round-1];
    if(previous?.source_id===r.source_id){
      $('mvcStart').value=previous.peak.selected_start;$('mvcEnd').value=previous.peak.selected_end;$('mvcReason').value=previous.reason;
    }
  }
  function render(){
    $('mvcGroupHeading').textContent=subject+' · '+muscle+' · 收縮及維持區間';
    dashboard();versions();choices();comparison();loadWave().catch(e=>msg(e.message));
  }
  pick('mvcRound',[1,2,3].map(i=>({value:i,label:'第 '+i+' 次'})));
  form.elements.subject.replaceChildren(...B.subjects.map(id=>new Option(id,id)));
  form.elements.subject.onchange=()=>{subject=form.elements.subject.value;hydrate();render();};
  form.elements.study_id.onchange=()=>{hydrate();render();};
  form.onsubmit=async event=>{
    event.preventDefault();
    try{
      const fields=Object.fromEntries(new FormData(form));required(fields.confirmed,'請核對研究資料並勾選');
      delete fields.confirmed;
      const p=B.profile({...fields,channels:fields.channels.split(',')});
      await save(s=>{s.profiles[scopeKey()]=p;});
      render();msg('已保存受測者與貼片確認。');
    }catch(e){msg('無法保存：'+e.message);}
  };
  const required=(ok,reason)=>{if(!ok)throw Error(reason);};
  $('mvcRound').onchange=()=>{choices();loadWave().catch(e=>msg(e.message));};
  $('mvcSource').onchange=()=>loadWave().catch(e=>msg(e.message));
  $('mvcVersions').onchange=versions;
  async function storage(){
    try{
      const estimate=await navigator.storage?.estimate();
      if(estimate?.quota)$('mvcStorage').textContent='此網站用量約 '+Math.ceil(estimate.usage/1024**2)+' MiB／配額 '+Math.floor(estimate.quota/1024**2)+
        ' MiB。匯出 ZIP 後請核對並另存備份。';
    }catch{}
  }
  $('mvcCancel').onclick=()=>controller?.abort();
  $('mvcImport').onclick=async()=>{
    if(controller)return;
    const inputs=[...$('mvcItems').files,...$('mvcFolder').files];
    if(!inputs.length){msg('請選 ZIP、資料夾或多份 TXT／CSV。');return;}
    const run=new AbortController(), signal=run.signal;controller=run;
    $('mvcImport').disabled=true;$('mvcCancel').disabled=false;
    let n=0,bad=0;
    try{
      for await(const item of B.inputs(inputs,signal)){
        signal.throwIfAborted();
        try{
          const baseline=item.path.match(/\/Baseline\/([a-f0-9]{64})\.txt$/);
          if(baseline){
            const sha=await B.digest(item.data);
            required(sha===baseline[1],'基線 SHA-256 不符');
            await S.update(B.ID+'baseline/'+sha,old=>old??{name:sha+'.txt',files:[{name:sha+'.txt',data:item.data}]});
            continue;
          }
          if(!B.parseName(item.path))throw Error('未辨識為 MVC 原始檔');
          const fresh=await B.source(item.path,item.data,item);
          signal.throwIfAborted();
          await S.update(fresh.id,old=>B.mergeSource(old,fresh,item.data));
          n++;if(fresh.diagnostic)bad++;
        }catch(e){
          if(signal.aborted||e.name==='QuotaExceededError')throw e;
          bad++;
          await save(s=>s.issues.push({path:item.path,reason:e.message}));
        }
        msg('已保存 '+n+' 個來源紀錄，異常 '+bad+' 項，仍在處理…');
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      msg('匯入完成 · 已保存 '+n+' 個來源，異常 '+bad+' 項。請核對通道與選定的維持區間。');
    }catch(e){
      msg(signal.aborted?'已停止。先前 '+n+' 筆交易已保存，重選同一批可繼續。':
        '匯入中止：'+e.message+'。先前 '+n+' 筆交易已保存，請保留原檔並確認容量後分批。');
    }finally{
      controller=null;$('mvcImport').disabled=false;$('mvcCancel').disabled=true;
      try{await readAll();render();await storage();}catch(e){msg('無法讀取本機保存：'+e.message);}
    }
  };
  $('offlinePolicy').textContent=A.mvcQualityPolicy.reason;
  const qualityForm=HFMVCQualityForm($('offlineQuiet').closest('label'),'offlineMVC');
  const readEvidence=(record,p,start,end)=>qualityForm.collect({plan:p,channel:p.channels.indexOf(muscle)+1,operator:p.operator,
    reason:$('mvcReason').value.trim(),sha256:record.sha256,start,end,source:record.files[0].data,
    quiet:$('offlineQuiet').files[0],quietConfirmed:$('offlineQuietVerified').checked});
  const range=()=>[A.num($('mvcStart').value),A.num($('mvcEnd').value)];
  function selected(){
    required(loaded&&loaded.record.source_id===$('mvcSource').value,'請等原始波形讀取完成');
    return loaded;
  }
  $('mvcPreview').onclick=async()=>{
    try{
      const {record,emg}=selected(),p=scope(),[start,end]=range();
      const {baseline,review}=await readEvidence(record,p,start,end);
      const e=B.evaluate(emg,p,muscle,start,end,baseline,review,record.sha256);
      $('mvcCandidate').textContent=(e.peak?'500 ms 候選 '+e.peak.value.toFixed(2)+' µV，'+e.peak.start+'～'+e.peak.end+' ms。 ':'')+
        A.mvcQualityMessage(e)+(e.clipping?.selected?' '+A.mvcQualityText(e):'');
    }catch(e){$('mvcCandidate').textContent=e.message;}
  };
  $('mvcReview').onclick=async()=>{
    try{
      const {record,emg}=selected(),p=scope(), [start,end]=range(), reason=$('mvcReason').value.trim();
      const {baseline,review}=await readEvidence(record,p,start,end);
      const r=await B.reviewed(record,emg,p,{start,end,reason,baseline,review,confirmedInvalid:qualityForm.invalid(),operator:p.operator,alias_verified:$('mvcAliasVerified').checked,source_conflict:
        B.sourcesBySlot(records,subject,muscle,record.round).length>1});
      if(baseline)await S.update(B.ID+'baseline/'+baseline.sha256,old=>old??{name:baseline.file.name,files:[{name:baseline.file.name,data:baseline.file}]});
      await save(s=>{
        required(!s.reviews.some(r2=>r2.sha256===r.sha256&&r2.slot!==r.slot),'相同原件已確認於另一個收縮或貼片');
        s.reviews.push(r);
      });
      dashboard();comparison();$('mvcCandidate').textContent=r.status==='pass'?'已保存有效收縮 '+r.peak.value.toFixed(2)+' µV；正式參考值需核定版本。':
        '已保存原始檔及複核紀錄。'+A.mvcQualityMessage(r);
    }catch(e){$('mvcCandidate').textContent=e.message;}
  };
  $('mvcCreateRef').onclick=async()=>{
    try{
      const p=scope(), refs=currentReviews(group());
      const r=await B.reference(p,muscle,refs,$('mvcVersionReason').value.trim(),p.operator,qualityForm.group());
      await verifyReference(r);
      await save(s=>s.refs.push(r));dashboard();versions();$('mvcVersions').value=r.reference_id;versions();
      msg('已建立不可覆寫的參考版本。'+(r.mvc_spread?.review?' 三次差異 '+r.mvc_spread.pct.toFixed(1)+'%，請核對並記錄選用理由。':'請選擇是否用於正式分析。'));
    }catch(e){msg('無法建立：'+e.message);}
  };
  async function verifyReference(r){
    return A.verifyMVCReference(r,async (t,kind)=>kind==='baseline'?
      (await S.get(B.ID+'baseline/'+t.baseline_evidence.sha256))?.files?.[0]?.data:
      allRecords.find(x=>x.sha256===t.sha256)?.files?.[0]?.data,B.digest);
  }
  for(const [id,action] of [['mvcSelectRef','select'],['mvcRevokeRef','revoke']])$(id).onclick=async()=>{
    try{
      const p=scope(), ref=$('mvcVersions').value, reason=$('mvcVersionReason').value.trim(), g=group();
      required(ref&&reason,'請選版本並填理由');
      const version=state.refs.find(r=>r.mvc_group_id===g&&r.reference_id===ref);
      if(action==='select')await verifyReference(version);
      let changedReference;
      await save(s=>{
        required(s.refs.some(r=>r.mvc_group_id===g&&r.reference_id===ref)&&!s.events.some(e=>e.action==='revoke'&&e.ref===ref),'這個版本已撤銷或不存在');
        const previous=B.activeReference(s.refs,s.events,g)?.reference_id??null;
        changedReference=previous!==null&&(action==='select'?previous!==ref:previous===ref)?previous:null;
        s.events.push({group:g,ref,action,operator:p.operator,reason,previous,at:new Date().toISOString(),
          reanalysis_required:!!changedReference});
      });
      if(changedReference){
        for(const id of (await S.list()).filter(k=>k.startsWith('formal/Analysis/')))
          await S.update(id,old=>old?.meta?.reference_ids?.includes(changedReference)?{...old,meta:{...old.meta,reanalysis_required:true}}:null);
      }
      dashboard();versions();msg('已保存版本操作。舊分析保留原參考值，請使用新有效版重新匯出受影響的結果。');
    }catch(e){msg(e.message);}
  };
  $('mvcRestore').onclick=async()=>{
    if(controller)return;
    try{
      const zip=$('mvcItems').files[0];
      required(zip&&/\.zip$/i.test(zip.name),'請先匯入研究 ZIP 的原件，再用相同 ZIP 復原核定版本');
      const items=await S.openZip(zip,B.limit), found=items.find(x=>x.name==='Audit/mvc-index.json');
      required(found,'沒有新版研究索引。舊版原始檔可直接使用「開始匯入」。');
      const doc=JSON.parse(await (await found.read()).text());
      required(doc.kind==='offline_mvc_archive'&&doc.schema_version===B.versions.schema_version&&doc.study_id===form.elements.study_id.value,
        '研究代號或資料格式不符，現有資料不變');
      const profiles=Object.values(doc.profiles??{}).map(B.profile);
      required(profiles.every(p=>p.study_id===doc.study_id)&&Array.isArray(doc.refs)&&Array.isArray(doc.reference_events),'研究索引缺少必要欄位');
      const pending=[];
      for(const r of doc.refs){
        const {reference_id,...content}=r;
        const id='mvc-ref:'+await B.digest(new Blob([JSON.stringify(A.clean(content))]));
        required(r.study_id===doc.study_id&&id===reference_id,'參考版本指紋不符，現有資料不變');
        try{await verifyReference(r);}catch(error){pending.push({reference_id:r.reference_id,reason:error.message});}
      }
      const known=new Map(doc.refs.map(r=>[r.reference_id,r]));
      required(doc.reference_events.every(x=>known.get(x.ref)?.mvc_group_id===x.group&&['select','revoke'].includes(x.action)&&
        Number.isFinite(Date.parse(x.at))&&x.operator&&x.reason),'版本歷史格式不符，現有資料不變');
      await save(s=>{
        for(const p of profiles){
          const k=p.study_id+'/'+p.subject, old=s.profiles[k];
          required(!old||old.session===p.session&&old.channels.join()===p.channels.join()&&old.side===p.side,'貼片或通道與本機確認衝突，現有資料不變');
        }
        const existing=new Set(s.events.map(r=>r.group));
        for(const p of profiles)s.profiles[p.study_id+'/'+p.subject]??=p;
        for(const r of doc.refs)if(!s.refs.some(x=>x.reference_id===r.reference_id))s.refs.push(r);
        for(const review of doc.reviews??[]){
          if(!allRecords.some(x=>x.sha256===review.sha256)||s.reviews.some(x=>x.slot===review.slot&&x.sha256===review.sha256))continue;
          s.reviews.push({...review,status:'review'});
        }
        for(const event of doc.reference_events)if(!existing.has(event.group))s.events.push(event);
        for(const entry of pending)if(!s.issues.some(x=>x.reference_id===entry.reference_id&&x.reason===entry.reason))s.issues.push(entry);
      });
      hydrate();render();
      msg('已恢復參考版本及歷史。'+(pending.length?' '+pending.length+' 版仍待複核。選用前需重新驗證原件、維持區間與基線。':' 原有本機選用紀錄仍保留。'));
    }catch(e){msg('未恢復版本：'+e.message);}
  };
  $('mvcExport').onclick=async()=>{
    try{
      const study=form.elements.study_id.value, refs=Object.values(state.profiles).filter(p=>p.study_id===study).flatMap(p=>
        B.muscles.map(m=>B.activeReference(state.refs,state.events,B.groupId(p,p.subject,m))).filter(Boolean));
      const report=records.map(r=>{const q=state.reviews.findLast(x=>x.sha256===r.sha256);
        return {subject:r.subject,muscle:r.muscle,round:r.round,attempt:r.attempt,source_id:r.source_id,bytes:r.bytes,
          processing:r.signal?.settings??null,...r.signal?.audit,recording_clipping:r.signal?.clipping,quality_status:q?.status??'review',
          candidate_uV:q?.peak?.value,quality_flags:q?.flags,review_problem:r.diagnostic,locations:r.locations};});
      const csv=refs.map(r=>({subject:r.subject,session:r.session,muscle:r.muscle,channel:r.channel,value_uV:r.value,
        reference_id:r.reference_id,method:r.method,quality_version:r.quality_version}));
      const files=B.exportLayout(refs,allRecords,await B.localBaselines(refs));
      for(const id of new Set(state.reviews.filter(r=>r.group.startsWith(study+'/')).map(r=>r.baseline?.sha256).filter(Boolean))){
        const base=await S.get(B.ID+'baseline/'+id);
        if(base?.files?.[0])files.push({name:'03_MVC/靜坐基線/'+id+'/'+base.files[0].name,data:base.files[0].data});
      }
      const derived={kind:'offline_mvc_archive',...B.versions,study_id:study,reference_events:state.events.filter(e=>e.group.startsWith(study+'/')),
        profiles:Object.fromEntries(Object.entries(state.profiles).filter(([,p])=>p.study_id===study)),
        refs:state.refs.filter(r=>r.study_id===study),reviews:state.reviews.filter(r=>r.group.startsWith(study+'/')),issues:state.issues};
      files.push({name:'Audit/mvc-index.json',data:JSON.stringify(derived,null,2)},
        {name:'Audit/quality.csv',data:A.toCSV(report)},
        {name:'Audit/active-references.csv',data:A.toCSV(csv,['subject','session','muscle','channel','value_uV','reference_id','method','quality_version'])});
      for(const r of allRecords)files.push({name:'03_MVC/Original/'+r.sha256+'/'+r.name,data:r.files[0].data});
      const blob=await S.zip(files), link=document.createElement('a'),url=URL.createObjectURL(blob);
      link.href=url;link.download='HF-Lab_MVC_離線研究資料.zip';link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
      msg('已觸發研究 ZIP 下載。請開啟核對 '+refs.length+' 組有效參考與 '+records.length+' 份唯一原件。');
    }catch(e){msg('匯出失敗：'+e.message);}
  };
  readAll().then(()=>{hydrate();render();storage();}).catch(e=>msg('無法讀取本機資料庫。原檔請保留：'+e.message));
})();
