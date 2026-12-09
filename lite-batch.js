'use strict';
(()=>{
  const F=HFLite,S=LabStorage,A=HFAnalysis,$=id=>document.getElementById(id), status=(id,s)=>$(id).textContent=s;
  const types=['front','side','emg'];
  let controller=null, roster=[], activeURLs=[];
  const fileName=p=>p.split('/').at(-1), dir=p=>p.slice(0,p.lastIndexOf('/')+1);
  const num=A.num;
  const digestCache=new WeakMap();
  async function digest(file){
    if(!digestCache.has(file))digestCache.set(file,S.sha256(file));
    return digestCache.get(file);
  }
  const csv=(name,rows,keys)=>({name,data:new Blob([A.toCSV(rows,keys)],{type:'text/csv;charset=utf-8'})});
  const json=(name,value)=>({name,data:new Blob([JSON.stringify(value,null,2)],{type:'application/json'})});
  const nameRole=x=>({front:'正面',side:'側面',emg:'EMG'})[x]??x;
  const labels=a=>a.map(x=>[x,x]);
  const fill=(id,values)=>$(id).replaceChildren(...values.map(([k,v])=>new Option(v,k)));
  fill('filterSubject',[['','全部'],...labels(F.people)]);
  fill('filterCondition',[['','全部'],...labels(F.conditions.map(c=>c.id))]);
  fill('filterTrial',[['','全部'],...Array.from({length:5},(_,i)=>[i+1,'R0'+(i+1)])]);
  function button(host,label,action){
    const el=document.createElement('button');el.type='button';el.className='secondary';el.textContent=label;el.onclick=action;host.append(el);return el;
  }
  function link(host,name,blob){
    const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.textContent=name;
    host.append(a);activeURLs.push(url);return a;
  }
  function grid(root,columns,rows,action){
    const t=document.createElement('table'),head=t.createTHead().insertRow();
    for(const name of [...columns.map(c=>c[0]),...(action?['下載']:[])]){
      const th=document.createElement('th');th.scope='col';th.textContent=name;head.append(th);
    }
    const tbody=t.createTBody();
    for(const item of rows){
      const tr=tbody.insertRow();for(const [,pick] of columns){tr.insertCell().textContent=pick(item)??'NA';}
      if(action)action(tr.insertCell(),item);
    }
    root.replaceChildren(t);
  }
  async function local(){
    const ids=(await S.list()).filter(x=>x.startsWith('lite/')||!x.startsWith('rooms/')&&/^\d{4}-\d\d-\d\dT/.test(x));
    roster=(await Promise.all(ids.map(id=>S.get(id)))).filter(r=>r?.files?.length&&(r.meta?.kind==='hf_lite_capture'||r.meta?.config?.view));
    status('historyStatus','已找到 '+roster.length+' 筆可讀取的本機量測。'); history();
  }
  function identity(meta){
    if(meta.kind==='hf_lite_capture'&&F.roles.includes(meta.role)&&F.valid(meta)){
      if(meta.operation_side!==F.hand(meta.subject))throw Error('操作側與受測者不符');
      return {role:meta.role,p:meta,legacy:false};
    }
    const c=meta.config??meta;
    if((meta.measurement_mode??c.measurement_mode)!=='formal'||!['side','front','emg'].includes(c.view??(meta.kind==='emg_binding'?'emg':'')))return null;
    const role=c.view??'emg', p={...c,trial:+c.trial,attempt:+c.attempt,setup_id:'legacy-unverified'};
    if(!F.valid(p)||!role)return null;
    if((c.side??c.hand)!==F.hand(c.subject))throw Error('舊版操作側與受測者不符');
    return {p,role,legacy:true};
  }
  function byFilter(record){
    let x;try{x=identity(record.meta);}catch{return false;}
    return x&&(! $('filterDate').value||x.p.date===$('filterDate').value)&&(!$('filterSubject').value||x.p.subject===$('filterSubject').value)&&
      (!$('filterCondition').value||x.p.condition===$('filterCondition').value)&&(!$('filterRole').value||x.role===$('filterRole').value)&&
      (!$('filterTrial').value||x.p.trial===+$('filterTrial').value);
  }
  function history(){
    const root=$('historyList');
    grid(root,[['檔名',r=>r.name],['日期',r=>identity(r.meta).p.date],['類型',r=>nameRole(identity(r.meta).role)],
      ['容量',r=>(r.files.reduce((sum,x)=>sum+(x.data?.size??new TextEncoder().encode(x.data??'').byteLength),0)/1e6).toFixed(1)+' MB'],
      ['秒數',r=>Number.isFinite(r.meta.duration_ms)?(r.meta.duration_ms/1000).toFixed(1):null],
      ['保存狀態',r=>r.meta.partial?'保存部分':r.meta.raw_emg_present===false&&r.meta.role==='emg'?'原檔待匯入':'本機有紀錄'],
      ['另存',r=>r.meta.external_copy_operator_confirmed_utc?'人工確認':'未確認']],roster.filter(byFilter),(el,r)=>{
        const b=button(el,'準備 ZIP',async()=>{b.disabled=true;
          try{link(el,r.name,await S.zip(r.files));b.remove();}catch(e){b.disabled=false;status('historyStatus',e.message);}
        });
      });
  }
  $('local').onclick=()=>local().catch(e=>status('historyStatus',e.message));
  for(const id of ['filterDate','filterSubject','filterCondition','filterRole','filterTrial'])$(id).onchange=history;
  const asBlob=f=>f.data instanceof Blob?f.data:new Blob([f.data]);
  $('backup').onclick=async()=>{
    try{
      if(!roster.length)await local();
      const records=roster.filter(byFilter);
      if(!records.length)throw Error('沒有符合篩選的本機紀錄。');
      const target=$('backups');target.replaceChildren();
      const batches=[];let current=[],bytes=0;
      for(const r of records){
        const x=identity(r.meta), prefix=F.scope(x.p)+'/'+x.role, s=r.files.reduce((n,f)=>n+asBlob(f).size,0);
        if(current.length&&bytes+s>72e6){batches.push(current);current=[];bytes=0;}
        current.push(...r.files.map(f=>({name:prefix+'/'+fileName(f.name),data:asBlob(f)})));bytes+=s;
      }
      if(current.length)batches.push(current);
      for(const [i,chunk] of batches.entries()){
        const b=button(target,'準備第 '+(i+1)+' 包',async()=>{
          b.disabled=true;
          try{link(target,'HF_Lab_備份_'+(i+1)+'.zip',await S.zip(chunk));b.remove();}
          catch(e){b.disabled=false;status('historyStatus',e.message);}
        });
      }
      status('historyStatus','共有 '+batches.length+' 包。請逐包準備和下載。');
    }catch(e){status('historyStatus',e.message);}
  };
  const rowFields=['t','angle_deg','angle_smoothed_deg','shoulder_x','shoulder_y','hip_x','hip_y','wrist_x','wrist_y','shrug_metric'];
  function poses(text,meta,legacy){
    if(!text?.trim())return [];
    return A.csv(text).map(r=>{
      const out={...r};
      for(const k of rowFields)out[k]=num(r[k]);
      if(legacy){
        out.t=num(r.relative_ms)??(Number.isFinite(meta.start_epoch_ms)?num(r.epoch_ms)-meta.start_epoch_ms:null);
        if(meta.height&&out.shoulder_y!==null&&out.hip_y!==null)out.shrug_metric=(out.hip_y-out.shoulder_y)/Math.min(meta.height,meta.width);
      }
      return out;
    }).filter(r=>Number.isFinite(r.t));
  }
  function events(text,legacy){
    if(!text?.trim())return [];
    const mapping={sync_start:'sync_pre',sync_validation_hint:'sync_check',sync_end:'sync_post'};
    return A.csv(text).map(r=>({...r,t:num(legacy?r.relative_ms:r.t),event:legacy?(mapping[r.event]??r.event):r.event})).filter(r=>Number.isFinite(r.t));
  }
  async function decodeRecord(meta,entries,prefix,label){
    const id=identity(meta);
    if(!id)return null;
    const {p,role,legacy}=id;
    let original=entries.get(prefix+meta.raw_name);
    if(!original&&legacy)original=[...entries].find(([k])=>k.startsWith(prefix)&&dir(k)===prefix&&
      (role==='emg'?/\.(txt|csv)$/i.test(k)&&/_EMG\./i.test(k):/\.(mp4|webm|mov)$/i.test(k)))?.[1];
    const frame=entries.get(prefix+'frames.csv'), marks=entries.get(prefix+'events.csv');
    const cfg=meta.config??meta;
    const normalized=legacy?{...meta,...p,role,width:num(meta.camera?.width),height:num(meta.camera?.height),zones:null,
      partial:meta.stop_reason&&meta.stop_reason!=='trial_stop'&&meta.stop_reason!=='auto_complete',setup_id:'legacy-unverified',
      duration_ms:Number.isFinite(meta.stop_epoch_ms)?meta.stop_epoch_ms-meta.start_epoch_ms:null,angle_validation_status:'not_validated'}:meta;
    if(legacy&&normalized.width&&normalized.height&&meta.zones)normalized.zones=Object.fromEntries(Object.entries(meta.zones).map(([k,z])=>
      [k,{x:z.x/normalized.width,y:z.y/normalized.height,r:z.r/Math.min(normalized.width,normalized.height)}]));
    const rawHash=original?await digest(original):null;
    if(legacy&&role==='emg'&&meta.sha256&&rawHash!==meta.sha256)throw Error('舊版 EMG 原件與配對雜湊不同');
    if(!legacy&&role==='emg'&&meta.emg_sha256&&rawHash!==meta.emg_sha256)throw Error('EMG 原件與保存雜湊不同');
    if(!legacy&&meta.raw_name){
      const n=F.parseName(meta.raw_name);
      if(n&&(F.key(n)!==F.key(p)||n.role!==role))throw Error('原件檔名和量測識別不同');
    }
    return {p,role,meta:normalized,rows:frame?poses(await frame.text(),normalized,legacy):[],
      events:marks?events(await marks.text(),legacy):[], raw:original,rawHash,label,cfg};
  }
  async function unpack(file,depth,out,loose,issues,signal,prefix=file.name){
    signal.throwIfAborted();
    if(!/\.zip$/i.test(file.name??prefix)){
      const parsed=F.parseName(fileName(prefix));
      if(parsed)loose.push({file,parsed,label:prefix});
      else issues.push({scope:'',flags:'raw_name_unrecognized',detail:prefix});
      return;
    }
    if(depth>2)throw Error('ZIP 巢狀層數超出上限');
    const entries=new Map();
    for(const e of await S.openZip(file,{maxEntries:4000,maxEntryBytes:180e6,maxBytes:360e6,signal})){
      signal.throwIfAborted();
      if(entries.has(e.name))throw Error('同一 ZIP 路徑重複');
      entries.set(e.name,await e.read());
    }
    const consumed=new Set();
    for(const [name,blob] of entries){
      if(/\.zip$/i.test(name)){await unpack(blob,depth+1,out,loose,issues,signal,prefix+'/'+name);continue;}
      if(!/(^|\/)(meta|binding)\.json$/i.test(name))continue;
      try{
        const pfx=dir(name), meta=JSON.parse(await blob.text()), record=await decodeRecord(meta,entries,pfx,prefix+'/'+name);
        if(record){
          out.push(record);
          for(const k of entries.keys())if(dir(k)===pfx)consumed.add(k);
        }
      }catch(e){issues.push({scope:'',flags:'package_invalid',detail:name+' · '+e.message});}
    }
    for(const [name,blob] of entries){
      if(consumed.has(name))continue;
      const parsed=F.parseName(fileName(name));
      if(parsed&&parsed.ext!=='zip')loose.push({file:blob,parsed,label:prefix+'/'+name});
    }
  }
  async function importToLocal(entry){
    if(!entry.raw||entry.role!=='emg')return;
    const id='lite/'+F.scope(entry.p)+'/emg';
    const stored=await S.get(id);
    if(stored?.meta.raw_emg_present&&stored.meta.emg_sha256!==entry.rawHash)throw Error('已有不同的 EMG 原件');
    if(stored?.meta.raw_emg_present)return;
    const name=F.stem(entry.p,'emg')+'.'+(entry.parsed?.ext==='csv'?'csv':'txt');
    const meta={...entry.p,kind:'hf_lite_capture',software_version:F.version,research_method:F.method,role:'emg',view:'emg',
      operation_side:F.hand(entry.p.subject),created_utc:new Date().toISOString(),run_id:crypto.randomUUID(),...stored?.meta,
      raw_name:name,raw_emg_present:true,original_filename:fileName(entry.label),emg_sha256:entry.rawHash};
    const record={id,meta,name:F.stem(entry.p,'emg')+'.zip',files:[{name,data:entry.raw},json('meta.json',meta),
      ...(stored?.files??[]).filter(f=>f.name!=='meta.json'&&f.name!==stored.meta.raw_name)]};
    await S.update(id,previous=>{
      if(previous?.meta.raw_emg_present&&previous.meta.emg_sha256!==entry.rawHash)throw Error('已由另一工作頁保存不同的 EMG 原件');
      if(previous?.meta.raw_emg_present)return null;
      if(previous&&previous.meta.run_id!==stored?.meta.run_id)throw Error('本機計時紀錄已更新，請重新掃描');
      return record;
    });
  }

  function groupRecords(out,issues){
    const groups=new Map(), reused=new Map(), isolated=[];
    for(const r of out){
      const id=F.scope(r.p), group=groups.get(id)??{p:r.p,id,inputs:{front:[],side:[],emg:[]}};
      group.inputs[r.role].push(r);groups.set(id,group);
      if(r.rawHash&&!r.independentOnly){
        const uses=reused.get(r.rawHash)??new Set();uses.add(id+'/'+r.role);reused.set(r.rawHash,uses);
      }
    }
    for(const g of groups.values())for(const role of types){
      const options=g.inputs[role].filter(r=>r.raw||role!=='emg'&&r.rows.length);
      if(!options.length)continue;
      const distinct=new Map();
      for(const r of options){
        const fingerprint=[r.meta.run_id??'',r.rawHash??r.label].join('/');
        if(!distinct.has(fingerprint))distinct.set(fingerprint,r);
      }
      const records=[...distinct.values()];
      const conflicting=records.length!==1||records.some(r=>r.rawHash&&reused.get(r.rawHash)?.size>1);
      if(conflicting||records[0].independentOnly){
        if(conflicting)issues.push({scope:g.id,flags:role+'_identity_conflict',detail:options.map(r=>r.label).join(' · ')});
        for(const r of records)isolated.push({p:r.p,id:g.id,[role]:r,independentOnly:true,eventConflict:conflicting});
        continue;
      }
      const [r]=records;
      if(role==='emg'&&!r.events.length){
        const timer=g.inputs.emg.filter(x=>!x.raw&&x.events.length);
        r.timers=timer;
      }
      g[role]=r;
    }
    return [...groups.values()].filter(g=>types.some(role=>g[role])).concat(isolated);
  }
  function eventConflict(records){
    const ids=records.map(x=>x.meta.recording_event_id??x.meta.measurement_id).filter(Boolean);
    if(new Set(ids).size>1)return true;
    const intervals=records.map(record=>{
      const m=record.meta;
      if(record.role==='emg'){
        const a=record.signal?.audit;
        return a?.clock==='epoch_ms'?[a.start,a.end]:null;
      }
      const from=m.start?.unix_time_ms??m.start_epoch_ms,to=m.stop?.unix_time_ms??m.stop_epoch_ms;
      return Number.isFinite(from)&&Number.isFinite(to)&&from>1e12&&to>=from?[from,to]:null;
    }).filter(Boolean);
    // Wall times may rule out a pairing. They never create or adjust a signal mapping.
    return intervals.length>1&&Math.max(...intervals.map(x=>x[0]))>Math.min(...intervals.map(x=>x[1]))+10000;
  }
  function sampleFields(rows){
    const cols=[...new Set(rows.flatMap(r=>Object.keys(r)))];
    return cols.length?cols:['t','video_time_ms','angle_deg','quality'];
  }
  const fitCandidate=r=>r.sync?.status==='candidate_pass'&&r.summary.cycles===2;
  const rank=r=>[r.summary.status==='auto_quality_pass'?1:0,fitCandidate(r)?1:0,
    r.cycles.filter(c=>c.interval_method==='yolo_wrist_roi'&&!c.flags).length,r.summary.cycles,
    r.independentPose.reduce((n,p)=>n+p.valid_frames,0),-r.summary.flags.split('|').filter(Boolean).length];
  const improves=(candidate,current)=>{
    const a=rank(candidate),b=rank(current);
    return a.findIndex((x,i)=>x!==b[i])>=0&&a[a.findIndex((x,i)=>x!==b[i])]>b[a.findIndex((x,i)=>x!==b[i])];
  };
  const needsReplay=(result,record,role)=>record?.raw&&(!record.rows.length||!result.sync||result.sync.status!=='candidate_pass'||
    result.summary.flags.includes(role+'_')||role==='side'&&result.summary.cycles!==2);
  async function evaluate(g,mvc,proof,zoneProfile,issues,signal,eng,replayed){
    if(g.emg&&!g.emg.signal){
      try{
        g.emg.signal=F.readEMG(await g.emg.raw.text());
        if(!g.emg.events.length&&g.emg.timers?.length===1&&!eventConflict([g.emg,...g.emg.timers]))g.emg.events=g.emg.timers[0].events;
      }catch(e){issues.push({scope:g.id,flags:'emg_format_unverified',detail:e.message});g.emg=null;}
    }
    if(g.side&&!g.side.meta.zones&&zoneProfile?.setup_id===g.side.meta.setup_id)
      g.side={...g.side,meta:{...g.side.meta,zones:zoneProfile.zones}};
    g.eventConflict ||= eventConflict(types.map(role=>g[role]).filter(Boolean));
    const available=types.filter(role=>g[role]);
    if(g.eventConflict&&available.length>1){
      issues.push({scope:g.id,flags:'recording_event_conflict',detail:'來源量測識別不同或來源時段相隔，分開列出獨立錄製。'});
      const independent=[];
      for(const role of available){
        const single={p:g.p,id:g.id,[role]:g[role],independentOnly:true,eventConflict:true};
        independent.push(...await evaluate(single,mvc,proof,zoneProfile,issues,signal,eng,replayed));
      }
      return independent;
    }
    let result=F.analyze(g,mvc,proof), candidates={...g};
    if(!$('replay').checked||!result.summary.needs_reanalysis)return [result];
    for(const role of ['side','front']){
      const input=g[role];
      if(!needsReplay(result,input,role))continue;
      signal.throwIfAborted();
      try{
        const engine=await eng(), rawMime=input.meta.mime||(/\.webm$/i.test(input.label)?'video/webm':'video/mp4');
        const clip=input.raw.slice(0,input.raw.size,rawMime);
        const out=await HFLitePose.replay(clip,role,g.p.subject,engine,{signal,progress:(frac,n)=>status('batchStatus',
          '重新辨識 '+F.key(g.p)+' '+nameRole(role)+' · '+Math.round(frac*100)+'% · '+n+' 幀')});
        const traceGroup=g.independentOnly?'/independent-'+input.rawHash.slice(0,12):'';
        const traces=csv(F.scope(g.p)+traceGroup+'/'+role+'/frames_reanalyzed.csv',out.rows,sampleFields(out.rows));
        const withReplay={...input,rows:out.rows,poseSource:'desktop_replay',meta:{...input.meta,width:out.width,height:out.height,duration_ms:out.duration,model_sha256:out.model_sha256}};
        candidates[role]=withReplay;replayed.push(traces);
      }catch(e){signal.throwIfAborted();issues.push({scope:g.id,flags:role+'_replay_failed',detail:e.message});}
    }
    if(candidates.side!==g.side||candidates.front!==g.front){
      const recalculated=F.analyze(candidates,mvc,proof);
      const chosen=improves(recalculated,result);
      issues.push({scope:g.id,flags:chosen?'replay_used':'replay_checked_original_retained',
        detail:'即時 '+result.summary.status+'／'+result.summary.flags+' → 重分析 '+recalculated.summary.status+'／'+recalculated.summary.flags});
      result=chosen?recalculated:result;
      result.summary.pose_source=chosen?'desktop_replay':'live_or_prior';
      for(const c of result.cycles)c.pose_source=result.summary.pose_source;
    }
    return [result];
  }
  const scopes={all:'全部可分析資料（保留品質標記）',validated:'通過品質驗證的資料',sensitivity:'品質敏感度分析'};
  const conditionFields=['participant_id','condition_id','height_cm','tilt_deg','n_trials','planned_trials','analysis_scope','exploratory_MVC','flags',
    ...F.conditionMetrics.flatMap(k=>[k,k+'_n_trials',k+'_attempt_ids'])];
  const headers=(required,rows)=>[...new Set([...required,...rows.flatMap(r=>Object.keys(r))])];
  function sensitivity(all,validated){
    const key=r=>r.participant_id+'/'+r.condition_id;
    const checked=new Map(validated.map(r=>[key(r),r]));
    return all.flatMap(r=>F.conditionMetrics.filter(k=>Number.isFinite(r[k])||Number.isFinite(checked.get(key(r))?.[k])).map(metric=>{
      const match=checked.get(key(r)),a=r[metric],v=match?.[metric]??null;
      return {participant_id:r.participant_id,condition_id:r.condition_id,metric,all_value:a,validated_value:v,
        validated_minus_all:Number.isFinite(a)&&Number.isFinite(v)?v-a:null,
        all_n_trials:r[metric+'_n_trials'],validated_n_trials:match?.[metric+'_n_trials']??0};
    }));
  }
  let exported;
  function renderExports(){
    if(!exported)return;
    const {files,all,validated,sensitive,trials,cycles,flagged,replayed}=exported, mode=$('analysisScope').value;
    const main=mode==='validated'?validated:all,extras=[csv('RStudio_subject_condition.csv',main,conditionFields),...files];
    const host=$('exports');host.replaceChildren();
    const create=button(host,'下載分析 ZIP',async()=>{
      create.disabled=true;
      try{
        const anchor=link(host,'HF_Lab_Lite_analysis.zip',await S.zip([...extras,...replayed]));
        anchor.click();
      }catch(e){status('batchStatus','封裝失敗，可個別下載：'+e.message);}
      finally{create.disabled=false;}
    });
    for(const f of extras)link(host,f.name,f.data);
    if(mode==='sensitivity'){
      const comparable=sensitive.filter(r=>Number.isFinite(r.validated_minus_all));
      grid($('results'),[['受測者',r=>r.participant_id],['條件',r=>r.condition_id],['指標',r=>r.metric],
        ['全部／試次數',r=>r.all_value===null?'NA':r.all_value.toFixed(2)+'／'+r.all_n_trials],
        ['驗證／試次數',r=>r.validated_value===null?'NA':r.validated_value.toFixed(2)+'／'+r.validated_n_trials],
        ['驗證減全部',r=>r.validated_minus_all?.toFixed(2)]],sensitive);
      status('resultsSummary',scopes[mode]+'。'+comparable.length+' 個受測者條件指標有成對數值可比較。'+flagged.length+' 筆清冊項目。');
      return create;
    }
    const view=mode==='validated'?trials.filter(t=>t.status==='auto_quality_pass'):trials;
    grid($('results'),[['試次',r=>r.trial_id],['貼片',r=>r.session],['影像候選',r=>r.cycles],['EMG 候選',r=>r.emg_candidate_intervals],
      ['品質',r=>r.status==='auto_quality_pass'?'✓ 通過':'⚠ 有品質標記']],view);
    status('resultsSummary',scopes[mode]+'。'+view.length+' 筆試次／獨立錄製，'+main.length+' 筆受測者條件摘要，'+
      cycles.length+' 筆候選區間。'+flagged.length+' 筆清冊項目。候選 %MVC 為探索性數值。');
    return create;
  }
  function exportFiles(results,issues,replayed,inventory){
    const cycles=results.flatMap(g=>g.cycles),trials=results.map(g=>g.summary);
    const emg=results.flatMap(g=>g.independentEMG),pose=results.flatMap(g=>g.independentPose),frames=results.flatMap(g=>g.poseFrames);
    const all=F.aggregate(trials,false,issues),validated=F.aggregate(trials,true),sensitive=sensitivity(all,validated);
    const flagged=[...issues,...trials.filter(r=>r.flags).map(r=>({scope:[r.date,r.session,r.trial_id].join('/'),flags:r.flags,
      detail:r.needs_reanalysis?'重分析／原檔請見配對清冊':'品質及來源請見各分析表'})),
      ...emg.filter(r=>r.flags).map(r=>({scope:[r.date,r.session,r.trial_id].join('/'),flags:r.flags,
        detail:[r.interval_method,r.start_ms,r.end_ms,r.source_file].join(' · ')}))];
    const files=[
      csv('all_cycles.csv',cycles,headers([...F.identifiers,'cycle','source_role','interval_method','time_basis','flags'],cycles)),
      csv('all_trials.csv',trials,headers([...F.identifiers,'analysis_unit','status','flags',...F.conditionMetrics],trials)),
      csv('independent_EMG.csv',emg,headers([...F.identifiers,'source_role','source_file','interval_method','time_basis','start_ms','end_ms',
        'AD_raw_mean_abs_uV','UT_raw_mean_abs_uV','AD_processed_mean_uV','UT_processed_mean_uV','AD_candidate_pctMVC','UT_candidate_pctMVC','flags'],emg)),
      csv('independent_pose.csv',pose,headers([...F.identifiers,'source_role','source_file','interval_method','time_basis','angle_type','mean_deg','max_deg','valid_pct','flags'],pose)),
      csv('independent_pose_frames.csv',frames,headers([...F.identifiers,'source_role','source_file','time_basis','t_ms','video_time_ms','frame_quality','angle_deg','angle_smoothed_deg'],frames)),
      csv('RStudio_subject_condition_all.csv',all,conditionFields),
      csv('RStudio_subject_condition_validated.csv',validated,conditionFields),
      csv('quality_sensitivity.csv',sensitive,['participant_id','condition_id','metric','all_value','validated_value','validated_minus_all','all_n_trials','validated_n_trials']),
      csv('quality_issues.csv',flagged,['scope','flags','detail']),
      csv('file_manifest.csv',inventory,['scope','role','source','sha256','has_raw']),
      json('sync_and_segments.json',results.map(r=>({trial_id:r.summary.trial_id,date:r.summary.date,session:r.summary.session,sync:r.sync,events:r.segment_events})))
    ];
    exported={files,all,validated,sensitive,trials,cycles,flagged,replayed};
    return renderExports();
  }
  $('analysisScope').onchange=renderExports;
  $('cancel').onclick=()=>controller?.abort();
  async function runAnalysis(download){
    if(controller)return;
    const run=new AbortController(),signal=run.signal;controller=run;
    $('analyze').disabled=true;$('preview').disabled=true;$('cancel').disabled=false;
    exported=null;
    status('batchStatus','掃描輸入資料中…');
    const first=$('exports');first.replaceChildren();const old=activeURLs;activeURLs=[];setTimeout(()=>old.forEach(URL.revokeObjectURL),180000);
    let replayEngine, engineError;
    const engine=()=>replayEngine?Promise.resolve(replayEngine):engineError?Promise.reject(engineError):HFLitePose.create().then(r=>replayEngine=r,e=>{engineError=e;throw e;});
    try{
      const input=[...$('batch').files],out=[],loose=[],issues=[],replayed=[];
      const readFile=async(id,flag)=>{
        const file=$(id).files[0];
        if(!file)return null;
        try{return JSON.parse(await file.text());}
        catch(e){issues.push({scope:'',flags:flag,detail:file.name+' · JSON 無法讀取：'+e.message});return null;}
      };
      const proof=await readFile('proof','protocol_not_validated'),zoneProfile=await readFile('zonesFile','zones_invalid');
      if(proof&&!F.assessedProof(proof))issues.push({scope:'',flags:'protocol_not_validated',detail:'前測證據格式或門檻未達'});
      const mvc=await fetch('mvc_reference.json?v=0472').then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json();})
        .catch(e=>{issues.push({scope:'',flags:'mvc_candidates_missing',detail:e.message});return null;});
      try{await local();}catch(e){issues.push({scope:'',flags:'local_storage_unavailable',detail:e.message});roster=[];}
      for(const r of roster){
        try{
          const map=new Map(r.files.map(f=>[fileName(f.name),asBlob(f)]));
          const data=await decodeRecord(r.meta,map,'','本機/'+r.name);
          if(data)out.push(data);
        }catch(e){issues.push({scope:'',flags:'stored_record_issue',detail:r.name+' · '+e.message});}
      }
      for(const f of input){
        try{await unpack(f,0,out,loose,issues,signal);}
        catch(e){signal.throwIfAborted();issues.push({scope:'',flags:'import_issue',detail:f.name+' · '+e.message});}
      }
      for(const r of loose){
        signal.throwIfAborted();
        const p={...r.parsed,date:$('looseDate').value||null,session:$('looseSession').value.trim()||null,setup_id:$('looseSetup').value.trim()||'unverified'};
        const independentOnly=!F.valid(p);
        if(independentOnly)issues.push({scope:F.key(p),flags:'loose_scope_missing',detail:r.label+' · 日期／貼片未核對，僅獨立分析。'});
        const rawHash=await digest(r.file);
        const previous=out.find(x=>F.scope(x.p)===F.scope(p)&&x.role===p.role&&x.rawHash===rawHash);
        if(previous)continue;
        const item={p,role:p.role,rows:[],events:[],raw:r.file,rawHash,label:r.label,parsed:r.parsed,independentOnly,
          meta:{...p,kind:'hf_lite_capture',operation_side:F.hand(p.subject),role:p.role,angle_validation_status:'not_validated'}};
        out.push(item);
      }
      const groups=groupRecords(out,issues),results=[];
      for(const [i,g] of groups.entries()){
        signal.throwIfAborted();status('batchStatus','核對試次 '+(i+1)+'／'+groups.length+' · '+F.key(g.p));
        if(g.emg?.parsed&&!g.independentOnly&&!g.eventConflict)try{await importToLocal(g.emg);}catch(e){issues.push({scope:g.id,flags:'emg_import_not_saved',detail:e.message});}
        try{results.push(...await evaluate(g,mvc,proof,zoneProfile,issues,signal,engine,replayed));}
        catch(e){signal.throwIfAborted();issues.push({scope:g.id,flags:'analysis_error',detail:e.message});}
      }
      const downloadButton=exportFiles(results,issues,replayed,out.map(r=>({scope:F.scope(r.p),role:r.role,source:r.label,sha256:r.rawHash,has_raw:!!r.raw})));
      status('batchStatus','完成。本次未變更相機或肌電原件。');
      if(download&&input.length+out.length)await downloadButton.onclick();
    }catch(e){status('batchStatus',signal.aborted?'已停止。原檔及已完成的本機匯入仍保留。':e.message);}
    finally{if(replayEngine)await replayEngine.close().catch(()=>{});controller=null;$('analyze').disabled=false;
      $('preview').disabled=false;$('cancel').disabled=true;}
  }
  $('analyze').onclick=()=>runAnalysis(true);
  $('preview').onclick=()=>runAnalysis(false);
  $('local').click();
})();
