/* Offline MVC. Sources, review history and reference versions stay independent of room events. */
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory(require('./analysis.js'),require('./storage.js'));
  else root.HFMVCBatch=factory(root.HFAnalysis,root.LabStorage);
})(globalThis,function(A,S){
  'use strict';
  const METHOD='maximum_of_3_selected_hold_500ms_processed_means', ID='mvc045/';
  const versions=Object.freeze({application_version:'0.4.6.1',schema_version:'hf-lab-research-1',sop_version:'hf-lab-sop-01',
    signal_method_version:'flexvolt-processed-hold500-1',analysis_version:'hf-lab-cycle-2',statistical_version:'hf-lab-r-1'});
  const limit={maxEntries:512,maxEntryBytes:32*1024**2,maxBytes:256*1024**2,verifyStored:true};
  const subjects=Array.from({length:6},(_,i)=>'P'+(i+1));
  const muscles=['AD','UT'];
  const text=data=>JSON.stringify(A.clean(data));
  const nameOf=path=>String(path).split(/[\\/]/).at(-1);
  const iso=()=>new Date().toISOString();
  const match=(path)=>nameOf(path).match(/^(P[1-6])_MVC_(AD|UT)_0([1-3])_A(0[1-9]|[1-9]\d)\.(txt|csv)$/i);
  const required=(condition,message)=>{if(!condition)throw Error(message);};
  const digest=blob=>S.sha256(blob);
  const groupId=(scope,subject,muscle)=>[scope.study_id,subject,scope.session,muscle].join('/');
  const slot=(scope,record)=>[groupId(scope,record.subject,record.muscle),record.round].join('/');
  function parseName(path){
    const m=match(path);
    return m?{subject:m[1].toUpperCase(),muscle:m[2].toUpperCase(),round:+m[3],attempt:+m[4]}:null;
  }
  function settings(signature){
    const p=JSON.parse(signature), filters=p.filters??[];
    return {frequency:p.frequency,rms:+filters.find(f=>f.type==='RMS')?.params?.windowSize?.value,
      offset:+(filters.find(f=>f.type==='Offset')?.params?.offset?.value??0),downsample:p.downSampleCount??1};
  }
  function profile(p){
    required(typeof p?.study_id==='string'&&/^[a-z\d_-]{1,48}$/i.test(p.study_id)&&subjects.includes(p.subject)&&A.sessionOK(p.session)&&
      p.side===A.arm(p.subject)&&['AD,UT','UT,AD'].includes(p.channels?.join(','))&&
      /^\d{4}-\d{2}-\d{2}$/.test(p.date)&&Number.isFinite(Date.parse(p.date))&&p.settings_id?.trim()&&p.operator?.trim(),
      '確認研究代號、貼片 session、日期、操作側、通道、品質版本及確認人');
    const limits=A.limits({...A.defaults,emgMaxGap:20,...p.limits});
    return {...p,limits};
  }
  async function source(path,blob,location={}){
    const id=parseName(path);
    required(id,'檔名須符合 P1_MVC_AD_01_A01.txt');
    required(blob.size<=limit.maxEntryBytes,'單份訊號檔超過 32 MiB，請核對是否匯入正確的 FlexVolt 原檔');
    const sha256=await digest(blob);
    let signal=null,diagnostic=null;
    try{
      const e=A.parseEMG(await blob.text()), {anomalies,...audit}=e.audit;
      signal={signature:e.signature,settings:settings(e.signature),audit,clipping:[1,2].map(ch=>A.mvcClipping(e,ch)),anomaly_counts:Object.fromEntries(
        ['gap','duplicate','reverse'].map(type=>[type,anomalies.filter(a=>a.type===type).length]))};
    }catch(error){diagnostic=error.message;}
    return {...id,id:ID+'source/'+sha256,source_id:'sha256:'+sha256,sha256,bytes:blob.size,signal,diagnostic,
      name:nameOf(path),locations:[{path,kind:location.kind??'file',last_modified_ms:location.lastModified??null}]};
  }
  function sourcesBySlot(rows,subject,muscle,round){
    return rows.filter(r=>r.subject===subject&&r.muscle===muscle&&r.round===round);
  }
  function mergeSource(existing,fresh,file){
    if(!existing)return {...fresh,files:[{name:fresh.name,data:file}]};
    const aliases=existing.aliases??[parseName(existing.name)];
    const duplicate=aliases.some(x=>text(x)===text(parseName(fresh.name)));
    return {...existing,aliases:duplicate?aliases:[...aliases,parseName(fresh.name)],
      locations:[...existing.locations,...fresh.locations.filter(x=>!existing.locations.some(y=>text(y)===text(x)))]};
  }
  function timingNotice(first,second){
    const a=first?.signal?.audit,b=second?.signal?.audit;
    if(a?.clock!=='epoch_ms'||b?.clock!=='epoch_ms')return {estimated_interval_ms:null,flag:'rest_unverifiable'};
    const gap=b.start-(a.end+1);
    return {estimated_interval_ms:gap,flag:gap<60000?'possible_rest_under_60s':'recording_interval_only'};
  }
  function evaluate(e,p,muscle,start,end,baseline,review,sha256){
    const ch=p.channels.indexOf(muscle)+1,s=settings(e.signature);
    required(ch>0&&s.frequency===1000&&s.rms===30&&s.offset===5&&s.downsample===1,'需核對同一研究的 1000 Hz／RMS 30 ms／Offset 5 µV');
    return A.mvcAssessment(e,p,ch,{start,end,review,baseline,sha256});
  }
  async function reviewed(record,e,p,{start,end,reason,operator,source_conflict=false,alias_verified=false,baseline,review,confirmedInvalid=false}){
    const context=profile(p);
    required(record.subject===p.subject&&!record.diagnostic&&operator?.trim(),'原始檔無效或缺少複核人');
    required(!record.aliases||record.aliases.length===1||alias_verified===true,'同一原件被命名為不同收縮，請先以原始來源證據解除身份衝突');
    required(reason?.trim(),'需記錄維持區間及 SOP／來源的人工判讀依據');
    const result=evaluate(e,context,record.muscle,start,end,baseline,review,record.sha256);
    return {...result,status:confirmedInvalid?'invalid':result.status,review_evidence:review,baseline_evidence:baseline?.evidence,
      operator,reason,reviewed_utc:iso(),source_conflict,alias_verified,source_id:record.source_id,original:record.name,
      subject:record.subject,muscle:record.muscle,trial:record.round,attempt:record.attempt,sha256:record.sha256,
      signature:e.signature,placement:JSON.stringify([p.session,p.side,p.channels,p.settings_id,context.limits]),group:groupId(p,p.subject,record.muscle),slot:slot(p,record)};
  }
  async function reference(scope,muscle,records,reason,operator,comparedOriginals=false){
    const p=profile(scope), group=groupId(p,p.subject,muscle);
    required(operator?.trim()&&reason?.trim(),'建立版本需記錄操作者及理由');
    required(records.length===3&&records.every((r,i)=>r?.trial===i+1&&r.group===group&&r.placement===JSON.stringify([p.session,p.side,p.channels,p.settings_id,p.limits])&&r.status==='pass'&&!r.severe)&&
      new Set(records.map(r=>r.sha256)).size===3&&new Set(records.map(r=>r.signature)).size===1,
      '資料不足：需三次不同且同貼片、同處理設定的有效收縮');
    const groupReview={compared_originals:comparedOriginals===true,source_hashes:records.map(r=>r.sha256),operator,reason,reviewed_utc:iso()};
    const verification=A.mvcGroupQuality(records,groupReview);
    required(verification.status==='pass','待複核：三次差異達 20%，請比對原始波形、貼片及量測紀錄並填理由。');
    const trials=records.map(r=>({...r.peak,trial:r.trial,source:r.original,original:r.original,
      sha256:r.sha256,source_id:r.source_id,operator:r.operator,reviewed_utc:r.reviewed_utc,
      review_evidence:r.review_evidence,baseline_evidence:r.baseline_evidence,
      mvc_round_id:group+'/'+r.trial,contraction_attempt_id:group+'/'+r.trial+'/A'+r.attempt}));
    const ref={...versions,version:'0.4.3',kind:'mvc_reference',measurement_mode:'mvc',...p,mvc_group_id:group,
      quality_version:p.settings_id,muscle,channel:p.channels.indexOf(muscle)+1,signature:records[0].signature,trials,
      value:Math.max(...trials.map(r=>r.value)),method:METHOD,valid:true,confirmed:true,operator,reason,created_utc:iso(),
      provenance:'previously_collected_offline',review_history:records,group_review:groupReview,mvc_quality_policy:A.mvcQualityPolicy.version,
      mvc_spread:A.mvcSpread(trials.map(t=>t.value)),sop_review:'three_valid_contractions_confirmed'};
    ref.reference_id='mvc-ref:'+await digest(new Blob([text(ref)]));
    return ref;
  }
  function referenceEvents(doc){
    if(doc?.kind!=='offline_mvc_archive'||!Array.isArray(doc.reference_events))return [];
    const known=new Map((doc.refs??[]).map(r=>[r.reference_id,r.mvc_group_id]));
    return doc.reference_events.filter(r=>known.has(r.ref)&&known.get(r.ref)===r.group&&r.operator&&Number.isFinite(Date.parse(r.at)));
  }
  function referenceHold(ref,events){
    const id=ref.mvc_group_id??groupId({...ref,study_id:ref.study_id??'hf-lab'},ref.subject,ref.muscle);
    const own=events.filter(r=>r.group===id).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    const selected=own.findLast(r=>r.action==='select');
    return own.some(r=>r.action==='revoke'&&r.ref===ref.reference_id)||selected&&selected.ref!==ref.reference_id?
      '參考版本已撤銷或更換。請匯入現行核定版本重新分析。':null;
  }
  function activeReference(refs,events,group){
    const decisions=events.filter(e=>e.group===group), revoked=new Set(decisions.filter(e=>e.action==='revoke').map(e=>e.ref));
    const selected=decisions.findLast(e=>e.action==='select');
    return selected&&!revoked.has(selected.ref)?refs.find(r=>r.reference_id===selected.ref):undefined;
  }
  async function* inputs(files,signal){
    for(const file of files){
      signal?.throwIfAborted();
      const path=file.webkitRelativePath||file.name;
      if(/\.zip$/i.test(file.name)){
        for(const item of await S.openZip(file,{...limit,signal})){
          signal?.throwIfAborted();
          if(/\.(txt|csv)$/i.test(item.name))yield {path:path+'/'+item.name,data:await item.read(),kind:'zip'};
        }
      }else if(/\.(txt|csv)$/i.test(file.name))yield {path,data:file,lastModified:file.lastModified,kind:'file'};
    }
  }
  function exportLayout(refs,sources,baselines=[]){
    const files=[];
    for(const r of refs){
      const root=['03_MVC',r.subject,r.session,r.muscle].join('/');
      files.push({name:root+'/'+r.subject+'_MVC_'+r.muscle+'_REF.json',data:JSON.stringify(r,null,2)});
      for(const t of r.trials){
        const s=sources.find(s=>s.sha256===t.sha256);
        required(s?.files?.[0]?.data,'缺少已核對的原件 '+t.source);
        files.push({name:root+'/MVIC'+t.trial+'/'+t.source,data:s.files[0].data});
        const b=t.baseline_evidence;
        if(b?.origin==='independent'){
          const file=baselines.find(x=>x.sha256===b.sha256)?.data, name=root+'/Baseline/'+b.sha256+'.txt';
          if(file&&!files.some(f=>f.name===name))files.push({name,data:file});
        }
      }
    }
    return files;
  }
  async function localReferences(p){
    const reg=(await S.get(ID+'project'))?.data;
    if(!reg)return [];
    const refs=muscles.map(m=>activeReference(reg.refs,reg.events,groupId({study_id:p.study_id??'hf-lab',session:p.session},p.subject,m)))
      .filter(r=>r&&r.side===p.side&&r.channels.join()===p.channels.join());
    const ids=[...new Set(refs.flatMap(r=>r.trials.map(t=>ID+'source/'+t.sha256)))];
    return exportLayout(refs,(await Promise.all(ids.map(id=>S.get(id)))).filter(Boolean),await localBaselines(refs));
  }
  async function localBaselines(refs){
    const ids=[...new Set(refs.flatMap(r=>r.trials.map(t=>t.baseline_evidence?.sha256).filter(Boolean)))];
    return Promise.all(ids.map(async sha256=>({sha256,data:(await S.get(ID+'baseline/'+sha256))?.files?.[0]?.data})));
  }
  return {localReferences,localBaselines,ID,versions,limit,subjects,muscles,parseName,digest,settings,profile,source,sourcesBySlot,mergeSource,
    timingNotice,evaluate,reviewed,reference,activeReference,referenceHold,referenceEvents,groupId,slot,inputs,exportLayout};
});
