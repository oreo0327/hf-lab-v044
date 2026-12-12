'use strict';
(()=>{
  const O=HFOps,U=HFStudy,X=HFFormal,E=HFFormalExport,F=HFLite,S=LabStorage,A=HFAnalysis,$=id=>document.getElementById(id), status=(id,s)=>$(id).textContent=s;
  const types=['side','emg','front'],C=U.config;
  let controller=null, roster=[], activeURLs=[];
  const fileName=p=>p.split('/').at(-1), dir=p=>p.slice(0,p.lastIndexOf('/')+1);
  const num=A.num;
  const digestCache=new WeakMap();
  async function digest(file){
    if(!digestCache.has(file))digestCache.set(file,S.sha256(file));
    return digestCache.get(file);
  }
  const csv=(name,rows,keys)=>({name,data:new Blob([A.toCSV(rows,keys)+'\r\n'],{type:'text/csv;charset=utf-8'})});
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
  function captureVersion(meta,p,role){
    if(meta.schema_version===C.schema_version){
      if(U.identityOK(meta,role))return p;
      return {...p,design_version:'unconfirmed',height_cm:num(meta.height_cm),tilt_deg:num(meta.tilt_deg),identity_unconfirmed:true};
    }
    const old=U.conditions('pilot-v1').find(c=>c.id===p.condition);
    const height=num(meta.height_cm??meta.config?.height_cm),tilt=num(meta.tilt_deg??meta.config?.tilt_deg??meta.config?.tilt);
    const known=/^v?0\.4\.7(?:\.[123])?(?: Lite)?$/.test(meta.software_version??'');
    const knownOld=old&&((height===old.height&&tilt===old.tilt)||known&&(height===null||height===old.height)&&(tilt===null||tilt===old.tilt));
    return {...p,design_version:knownOld?'pilot-v1':'unconfirmed',height_cm:height??(knownOld?old.height:null),tilt_deg:tilt??(knownOld?old.tilt:null)};
  }
  function identity(meta){
    if(meta.kind==='hf_lite_capture'&&F.roles.includes(meta.role)){
      const identified=F.valid(meta)&&meta.operation_side===F.hand(meta.subject)&&(!meta.unbound_original||meta.metadata_revision>0);
      const p=identified?captureVersion(meta,meta,meta.role):{...meta,identity_unconfirmed:true};
      return {role:meta.role,p,legacy:false};
    }
    const c=meta.config??meta;
    if((meta.measurement_mode??c.measurement_mode)!=='formal'||!['side','front','emg'].includes(c.view??(meta.kind==='emg_binding'?'emg':'')))return null;
    const role=c.view??'emg', p={...c,trial:+c.trial,attempt:+c.attempt,setup_id:'legacy-unverified'};
    if(!F.valid(p)||!role)return null;
    if((c.side??c.hand)!==F.hand(c.subject))throw Error('舊版操作側與受測者不符');
    return {p:captureVersion(meta,p,role),role,legacy:true};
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
    const sourceMeta=meta,history=entries.get(prefix+'metadata-revisions.json');
    let revisionIssue=null;
    if(history){try{meta=O.effective(meta,JSON.parse(await history.text()));}catch(e){revisionIssue=e.message;}}
    const id=identity(meta);
    if(!id)return null;
    const {p,role,legacy}=id;
    if(revisionIssue)p.identity_unconfirmed=true;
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
      if(n&&(F.key(n)!==F.key(sourceMeta)||n.role!==role))p.identity_unconfirmed=true;
    }
    return {p,role,meta:normalized,sourceMeta,revisionIssue,independentOnly:!!p.identity_unconfirmed,rows:frame&&(!sourceMeta.operation_side||sourceMeta.operation_side===meta.operation_side)?poses(await frame.text(),normalized,legacy):[],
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
    for(const e of await S.openZip(file,{maxEntries:4000,maxEntryBytes:180e6,maxBytes:360e6,verifyStored:true,signal})){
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
      const id=r.independentOnly?'independent/'+(r.p.recording_id??r.rawHash??r.label):F.scope(r.p), group=groups.get(id)??{p:r.p,id,inputs:{front:[],side:[],emg:[]}};
      group.inputs[r.role].push(r);groups.set(id,group);
      if(r.rawHash&&!r.independentOnly){
        const uses=reused.get(r.rawHash)??new Set();uses.add(id+'/'+r.role);reused.set(r.rawHash,uses);
      }
    }
    for(const g of groups.values())for(const role of types){
      const options=g.inputs[role].filter(r=>r.raw||role!=='emg'&&r.rows.length);
      if(!options.length){
        const timer=g.inputs[role];
        if(timer.length===1){
          if(timer[0].independentOnly)isolated.push({p:timer[0].p,id:g.id,[role]:timer[0],independentOnly:true});
          else g[role]=timer[0];
        }
        continue;
      }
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
  function historical(group,mvc){
    const out=F.analyze(group,mvc,null),p=group.p;
    const version=p.design_version??'unconfirmed',stage=C.designs[version]?.experiment_stage??'unconfirmed';
    for(const r of [out.summary,...out.cycles,...out.independentEMG,...out.independentPose,...out.poseFrames])
      Object.assign(r,{design_version:version,experiment_stage:stage,session_id:p.session});
    if(version==='unconfirmed')out.summary.flags=F.joinFlags(out.summary.flags,'design_version_unconfirmed');
    return out;
  }
  const fitCandidate=r=>r.sync?.status==='candidate_pass'&&r.summary.cycles===2;
  const rank=r=>[Object.values(X.metricMap).filter(([,k])=>r.summary[k]).length,
    r.summary.side_emg_sync_pass?1:0,r.summary.front_emg_sync_pass?1:0,r.summary.side_segment_pass?1:0,
    r.summary.status==='auto_quality_pass'?1:0,fitCandidate(r)?1:0,
    r.cycles.filter(c=>c.interval_method==='yolo_wrist_roi'&&!c.flags).length,r.summary.cycles,
    r.independentPose.reduce((n,p)=>n+p.valid_frames,0),-r.summary.flags.split('|').filter(Boolean).length];
  const improves=(candidate,current)=>{
    const a=rank(candidate),b=rank(current);
    return a.findIndex((x,i)=>x!==b[i])>=0&&a[a.findIndex((x,i)=>x!==b[i])]>b[a.findIndex((x,i)=>x!==b[i])];
  };
  const needsReplay=(result,record,role)=>record?.raw&&(!record.rows.length||!result.sync||!(result.sync[role+'_emg_sync_pass']??(result.sync.status==='candidate_pass'))||
    result.summary.flags.includes(role+'_')||role==='side'&&result.summary.cycles!==2);
  async function evaluate(g,mvc,proof,zoneProfile,issues,signal,eng,replayed){
    if(g.emg?.raw&&!g.emg.signal){
      try{
        g.emg.signal=F.readEMG(await g.emg.raw.text());
        if(!g.emg.events.length&&g.emg.timers?.length===1&&!eventConflict([g.emg,...g.emg.timers]))g.emg.events=g.emg.timers[0].events;
      }catch(e){issues.push({scope:g.id,flags:'emg_format_unverified',detail:e.message});g.emg=null;}
    }
    if(g.side&&!g.side.meta.schema_version&&!g.side.meta.zones&&zoneProfile?.setup_id===g.side.meta.setup_id)
      g.side={...g.side,meta:{...g.side.meta,zones:zoneProfile.zones}};
    const potential=types.map(role=>g[role]).filter(Boolean);
    // Only identical physical configuration/date/session may share an already verified baseline.
    for(const dest of potential){
      if(F.valid(dest.p)&&!U.preflight(dest.meta.preflight,dest.p)){
        const sources=potential.filter(x=>O.baselineKey(x.p)===O.baselineKey(dest.p)&&U.preflight(x.meta.preflight,x.p)&&x.meta.preflight.baseline_file_confirmed!==false);
        const signatures=new Set(sources.map(x=>x.meta.preflight.baseline_sha256??x.meta.preflight.baseline_file));
        if(signatures.size===1){
          const preflight=sources[0].meta.preflight;
          dest.p={...dest.p,preflight};dest.meta={...dest.meta,preflight};
        }else if(signatures.size>1)issues.push({scope:g.id,flags:'baseline_conflict',detail:'基線原件檔名或校驗碼不一致，請查核同配置與貼片。'});
      }
      if(dest.revisionIssue)issues.push({scope:g.id,flags:'metadata_revision_conflict',detail:dest.revisionIssue});
    }
    g.p=g.side?.p??g.emg?.p??g.front?.p??g.p;
    const formal=g.p.design_version==='formal-v2';
    if(formal){
      const conflict=r=>{
        const a=g[r].meta,b=g.emg.meta,keys=['setup_id','height_cm','tilt_deg','quality_policy_version'];
        const mismatches=keys.filter(k=>a[k]!=null&&b[k]!=null&&!U.equal(a[k],b[k]));
        if(U.seatingMode(a)!=='pending'&&U.seatingMode(b)!=='pending'&&!U.sameSeat(a.participant_setup,b.participant_setup))mismatches.push('participant_setup');
        if(U.preflight(a.preflight,a)&&U.preflight(b.preflight,b)){
          const A=a.preflight,B=b.preflight;
          if(A.baseline_sha256&&B.baseline_sha256?A.baseline_sha256!==B.baseline_sha256:A.baseline_file!==B.baseline_file)
            mismatches.push('baseline_file');
        }
        if(mismatches.length)issues.push({scope:g.id,flags:r+'_device_metadata_conflict',detail:mismatches.join('、')+' 不一致；保留設備獨立資料。'});
        return a.setup_id!==b.setup_id||mismatches.length>0||eventConflict([g[r],g.emg]);
      };
      g.sideEmgConflict=!!g.side&&!!g.emg&&conflict('side');
      g.frontEmgConflict=!!g.front&&!!g.emg&&conflict('front');
    }else g.eventConflict ||= eventConflict(types.map(role=>g[role]).filter(Boolean));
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
    const analyze=x=>formal||!F.valid(x.p)||x.independentOnly?X.analyze(x,mvc):historical(x,mvc);
    let result=analyze(g), candidates={...g};
    if(!$('replay').checked||!result.summary.needs_reanalysis)return [result];
    for(const role of ['side','front']){
      const input=g[role];
      if(!U.people.includes(g.p.subject)||!needsReplay(result,input,role))continue;
      signal.throwIfAborted();
      try{
        const engine=await O.deadline(eng(),50000), rawMime=input.meta.mime||(/\.webm$/i.test(input.label)?'video/webm':'video/mp4');
        const clip=input.raw.slice(0,input.raw.size,rawMime);
        const out=await HFLitePose.replay(clip,role,g.p.subject,engine,{signal,progress:(frac,n)=>status('batchStatus',
          '重新辨識 '+F.key(g.p)+' '+nameRole(role)+' · '+Math.round(frac*100)+'% · '+n+' 幀')});
        const traceGroup=g.independentOnly?'/independent-'+input.rawHash.slice(0,12):'';
        const traces=csv(F.scope(g.p)+traceGroup+'/'+role+'/frames_reanalyzed.csv',out.rows,sampleFields(out.rows));
        const savedROI=input.meta.roi_snapshot;
        const zones=!savedROI||savedROI.width===out.width&&savedROI.height===out.height?input.meta.zones:null;
        const withReplay={...input,rows:out.rows,poseSource:'desktop_replay',meta:{...input.meta,zones,width:out.width,height:out.height,duration_ms:out.duration,model_sha256:out.model_sha256}};
        candidates={...candidates,[role]:withReplay};replayed.push(traces);
        const recalculated=analyze(candidates);
        if(improves(recalculated,result)){
          result=recalculated;result.summary.pose_source='desktop_replay';
          for(const c of result.cycles)c.pose_source='desktop_replay';
          issues.push({scope:g.id,flags:'replay_used',detail:role});
        }else{
          candidates={...candidates,[role]:input};
          issues.push({scope:g.id,flags:'replay_checked_original_retained',detail:role});
        }
      }catch(e){signal.throwIfAborted();issues.push({scope:g.id,flags:role+'_replay_failed',detail:e.message});}
    }
    return [result];
  }
  const headers=(required,rows)=>[...new Set([...required,...rows.flatMap(r=>Object.keys(r))])];
  const seriesHeader=A.toCSV([],E.seriesFields)+'\r\n';
  function timelineParts(result){
    const parts={emg:null,pose:null,both:null}, emg=[],pose=[];
    for(const row of X.series(result))(row.device_role==='emg'?emg:pose).push(row);
    const body=rows=>{
      if(!rows.length)return null;
      const value=A.toCSV(rows,E.seriesFields);
      return new Blob([value.slice(value.indexOf('\n')+1),'\r\n'],{type:'text/csv;charset=utf-8'});
    };
    parts.emg=body(emg);parts.pose=body(pose);
    return parts;
  }
  function discrepancy(all,qualified){
    const kept=new Map(qualified.summaries.map(r=>[r.ID+'/'+r.Condition,r]));
    return all.filter(r=>r.DesignVersion===C.design_version).map(r=>{
      const v=kept.get(r.ID+'/'+r.Condition), out={...r,formal_policy:v?.QualityPolicyVersion??null};
      for(const m of ['AD','UT']){
        out[m+'_formal_mean_uV']=v?.[m+'_mean_uV']??null;
        out[m+'_formal_minus_available_uV']=Number.isFinite(out[m+'_formal_mean_uV'])&&Number.isFinite(r[m+'_available_mean_uV'])?
          out[m+'_formal_mean_uV']-r[m+'_available_mean_uV']:null;
      }
      return out;
    });
  }
  let exported;
  function renderExports(){
    if(!exported)return;
    const {files,all,qualified,sensitive,trials,cycles,flagged,replayed}=exported, mode=$('analysisScope').value;
    const host=$('exports');host.replaceChildren();
    const create=button(host,'下載分析 ZIP',async()=>{
      create.disabled=true;
      try{
        const anchor=link(host,'HF_Lab_G02_analysis.zip',await O.deadline(S.zip([...files,...replayed]),180000));
        anchor.click();
      }catch(e){status('batchStatus','封裝失敗，可個別下載：'+e.message);}
      finally{create.disabled=false;}
    });
    for(const f of files)link(host,f.name,f.data);
    const pending=trials.filter(r=>r.data_state==='pending_metadata').length;
    const formalCount=new Set(qualified.formalTrials.filter(r=>r.formal_analysis_eligible).map(r=>[r.participant_id,r.condition_id,r.trial].join('/'))).size;
    status('analysisProgress','已分析 '+trials.length+' 筆嘗試或獨立錄製 · 待補登 '+pending+' 筆 · 有正式合格指標 '+formalCount+' 個預定試次。');
    if(mode==='sensitivity'){
      grid($('results'),[['受測者',r=>r.ID],['條件',r=>r.Condition],['AD 可取得／正式 µV',r=>[r.AD_available_mean_uV,r.AD_formal_mean_uV].map(x=>x?.toFixed(2)??'NA').join('／')],
        ['UT 可取得／正式 µV',r=>[r.UT_available_mean_uV,r.UT_formal_mean_uV].map(x=>x?.toFixed(2)??'NA').join('／')]],sensitive);
      status('resultsSummary',sensitive.length+' 筆可取得結果與正式結果比較。');
      return create;
    }
    const formal=mode==='formal';
    if(formal){
      grid($('results'),[['受測者',r=>r.ID],['配置',r=>r.Condition],['原檔／匯入／分析',r=>[r.RecordedTrials,r.ImportedTrials,r.AnalyzedTrials].join('／')],
        ['AD／UT 試次',r=>r.AD_ValidTrials+'／'+r.UT_ValidTrials],['角度／時間／共同配對',r=>[r.Angle_ValidTrials,r.Time_ValidTrials,r.Paired_ValidTrials].join('／')]],qualified.summaries);
    }else grid($('results'),[['版本',r=>r.design_version],['試次',r=>r.trial_id],['貼片',r=>r.session],['候選取放',r=>r.cycles],
      ['側面同步',r=>r.side_emg_sync_pass?'✓ 已建立':'—'],['正式分析',r=>r.status==='formal_metric_available'?'✓ 有合格指標':'僅保留可取得資料']],trials);
    const details=trials.filter(r=>r.flags||!r.formal_analysis_eligible);
    const readable={rest_excluded_by_locked_policy:'已記錄的休息時間不足，依鎖定規則排除',side_missing:'缺少側面影片',incomplete_cycles:'未偵測到兩次完整取放',zones_missing:'未有可用取料區',
      side_middle_residual_high:'側面與 EMG 中段殘差超標',front_middle_residual_high:'正面與 EMG 中段殘差超標',
      side_sync_events_missing_or_ambiguous:'側面共同事件不足或不唯一',formal_policy_or_setup_unconfirmed:'尚無適用的正式研究設定',
      AD_emg_channel_gap_high:'AD 肌電樣本間距超標',UT_emg_channel_gap_high:'UT 肌電樣本間距超標',
      AD_emg_adc_clipping_unassessable:'AD 截頂比例不可判定',UT_emg_adc_clipping_unassessable:'UT 截頂比例不可判定',
      AD_emg_clipping_above_limit:'AD 截頂超標',UT_emg_clipping_above_limit:'UT 截頂超標',side_valid_pct:'側面有效影格比例不足',
      side_valid_hz:'側面有效影格率不足',side_recording_event_conflict:'側面與肌電的原件或工作站識別衝突'};
    const measured=(v,limit,unit)=>Number.isFinite(v)?v.toFixed(1)+(limit==null?' / 待核定':' / '+limit)+' '+unit:'未取得';
    const facts=r=>['側面有效 '+measured(r.minimum_side_valid_pct,C.pose.valid_pct,'%'),
      '側面速率 '+measured(r.minimum_side_valid_hz,C.pose.valid_hz,'Hz'),
      ...['AD','UT'].map(m=>m+' 覆蓋 '+measured(r['minimum_'+m+'_coverage_pct'],C.emg.interval_coverage_pct,'%')+
        '／截頂 '+measured(r['maximum_'+m+'_clipping_pct'],r.clipping_limit_pct,'%'))].join('；');
    const desc=text=>(text??'').split('|').filter(Boolean).map(x=>O.messages[x]?.[0]??readable[x]??x).join('；');
    grid($('qualityDetails'),[['試次／錄製',r=>r.trial_id??r.recording_id],['狀態與原因',r=>desc(r.analysis_exclusion_reason??r.flags)],
      ['側面中段殘差／門檻',r=>Number.isFinite(r.side_sync_residual_ms)?r.side_sync_residual_ms.toFixed(1)+' / '+r.sync_residual_limit_ms+' ms':'未建立'],
      ['實測最低值／門檻、最高截頂／上限',facts],['受影響指標',r=>r.affected_metrics],['仍可正式使用',r=>r.usable_metrics||'原件與可取得資料仍保留'],
      ['處理方式',r=>r.data_state==='pending_metadata'?'到補登中心核對':r.data_state==='pending_import'?'核對缺少的原件':r.needs_reanalysis?'重分析後再判定需否補測':'查閱品質及排除清冊']],details);
    status('resultsSummary',(formal?'正式 formal-v2':'全部可取得資料')+' · '+(formal?qualified.summaries.length+' 筆受測者條件':
      trials.length+' 筆嘗試／獨立錄製，'+all.length+' 筆探索性條件')+'。'+cycles.length+' 筆取放，'+flagged.length+' 筆清冊項目。'+
      (qualified.versions.length>1?' 本批品質版本：'+qualified.versions.join('、')+'。':'')+
      (!qualified.selectedTimeline.size?' 目前無可用的正式同步共同時間軸。':''));
    return create;
  }
  function exportFiles(results,issues,replayed,inventory,mvc){
    const cycles=results.flatMap(g=>g.cycles),trials=results.map(g=>g.summary);
    const emg=results.flatMap(g=>g.independentEMG),pose=results.flatMap(g=>g.independentPose),frames=results.flatMap(g=>g.poseFrames),D=E.fields;
    const selected=$('qualityVersion').value.trim();
    const qualified=E.qualified(results,selected),all=E.available(results),sensitive=discrepancy(all,qualified);
    const flagged=[...issues,...trials.filter(r=>r.flags).map(r=>({scope:[r.design_version,r.date,r.session,r.trial_id].join('/'),
      flags:r.flags,detail:r.needs_reanalysis?'重分析或核對原檔':'查閱試次與指標旗標'})),
      ...qualified.issues.map(x=>({scope:'formal-v2',flags:x.code,detail:x.detail}))];
    const setups=[...new Map(results.filter(r=>r.participantSetup).map(r=>{
      const s=r.participantSetup;
      return [[r.summary.design_version,s.participant_id,s.setup_timestamp].join('/'),{...s,design_version:r.summary.design_version,
        williams_sequence:r.summary.williams_sequence,...U.relative(null,s)}];
    })).values()];
    const attempted=trials.map(r=>({...r,selected_metrics:qualified.selectedByTrial.get(r)?.join('|')??null}));
    const excluded=trials.filter(r=>r.design_version==='formal-v2').flatMap(r=>Object.entries(X.metricMap).flatMap(([metric,[,gate]])=>
      qualified.selectedByTrial.get(r)?.includes(metric)?[]:[{design_version:r.design_version,participant_id:r.participant_id,condition_id:r.condition_id,
        trial_id:r.trial_id,session_id:r.session_id,attempt_id:r.attempt_id,metric,reason:r[gate]?
          'not_selected_earlier_attempt_or_scope':r[metric.slice(0,2)+'_exclusion_reason']??(r.flags||'quality_failed')}]));
    const table=[],file=[],add=(name,rows,req=[])=>{const k=headers(req,rows);table.push([name,k]);file.push(csv(name,rows,k));};
    add('participant_setup.csv',setups,['participant_id','seating_mode','seat_adjustable','dominant_hand','desk_height_cm','seat_height_cm','elbow_height_cm','acromion_height_cm','reach_distance_cm',
      'footrest_used','seat_setup_confirmed','setup_timestamp','setup_notes','elbow_desk_difference_cm','design_version','williams_sequence']);
    add('mvc_reference.csv',E.references(mvc),['participant_id','muscle','reference_uV','date','reference_version','flags','method']);
    add('condition_definitions.csv',E.definitions());
    add('report_settings.csv',[{study_id:C.study_id,design_version:C.design_version,app_version:C.app_version,
      alpha:C.report.alpha,minimum_complete_subjects:C.report.minimum_complete_subjects,participant_count:C.participant_count,
      planned_trials:C.trials_per_condition,primary_time:C.report.primary_time,policy_version:qualified.policy?.version??null,
      minimum_valid_trials:qualified.policy?.minimum_valid_trials??null,rest_rule:qualified.policy?.rest_rule??null}]);
    const anchors=[...qualified.selectedTimeline].flatMap(r=>(r.sync.side_emg_sync.emg_events??[]).map((x,i)=>({
      design_version:r.summary.design_version,session_id:r.summary.session_id,date:r.summary.date,trial_id:r.summary.trial_id,
      attempt_id:r.summary.attempt_id,event:F.eventNames[i],mapped_time_ms:x.t})));
    add('sync_events.csv',anchors,['design_version','session_id','date','trial_id','attempt_id','event','mapped_time_ms']);
    add('recording_manifest.csv',inventory,['design_version','scope','device_role','source','sha256','has_raw','created_utc']);
    add('trial_attempts.csv',attempted,[...F.identifiers,'recording_id','seating_mode','setup_status_at_capture','metadata_revision','data_state','formal_analysis_eligible','analysis_exclusion_reason','design_version','attempt_id','selected_metrics','recorded_trials','imported_trials','analyzed_trials']);
    add('all_cycles.csv',cycles,[...F.identifiers,'design_version','cycle_id','duration_s','AD_mean_uV','UT_mean_uV','AD_pctMVC','UT_pctMVC','flags']);
    add('all_trials.csv',trials,[...F.identifiers,'design_version','AD_analysis_eligible','UT_analysis_eligible','side_angle_analysis_eligible','time_analysis_eligible','flags']);
    add('quality_flags.csv',flagged,['scope','flags','detail']);
    add('exclusion_log.csv',excluded,['design_version','participant_id','condition_id','trial_id','session_id','attempt_id','metric','reason']);
    add('independent_EMG.csv',emg,[...F.identifiers,'design_version','interval_method','source_file','time_basis','AD_processed_mean_uV','UT_processed_mean_uV','flags']);
    add('independent_pose.csv',pose,[...F.identifiers,'design_version','source_role','interval_method','mean_deg','max_deg','flags']);
    add('independent_pose_frames.csv',frames,[...F.identifiers,'design_version','source_role','t_ms','angle_deg','frame_quality']);
    add('RStudio_formal_subject_condition.csv',qualified.summaries,D);
    add('RStudio_formal_trials.csv',qualified.formalTrials,[...F.identifiers,'design_version','AD_pctMVC','UT_pctMVC','SideAngle','PickingTime','selected_metrics']);
    add('RStudio_formal_cycles.csv',qualified.formalCycles,[...F.identifiers,'design_version','cycle_id','AD_pctMVC','UT_pctMVC','side_max_angle_deg','duration_s','selected_metrics']);
    add('RStudio_available_subject_condition.csv',all,['DesignVersion','ExperimentStage','ID','Condition','Height','Tilt','Session','Date']);
    add('RStudio_paired_angle_emg.csv',qualified.paired,[...F.identifiers,'design_version','session_id','attempt_id','cycle_id','muscle','pctMVC','side_angle_deg','quality_pass']);
    add('quality_sensitivity.csv',sensitive,['ID','Condition','AD_available_mean_uV','AD_formal_mean_uV','UT_available_mean_uV','UT_formal_mean_uV']);
    add('quality_issues.csv',flagged,['scope','flags','detail']);
    const parts=[...qualified.selectedTimeline].map(r=>r.timelineParts).filter(Boolean);
    for(const [name,blobs] of [['synchronized_EMG.csv',parts.map(x=>x.emg)],['synchronized_pose.csv',parts.map(x=>x.pose)],
      ['synchronized_timeseries.csv',parts.flatMap(x=>[x.emg,x.pose])]]){
      table.push([name,E.seriesFields]);
      file.push({name,data:new Blob([seriesHeader,...blobs.filter(Boolean)],{type:'text/csv;charset=utf-8'})});
    }
    add('data_dictionary.csv',E.dictionary(Object.fromEntries(table)),['table','field','unit','definition','missing','schema_version']);
    file.push(json('study_config.json',{...C,quality_policy:qualified.policy,mvc_reference_version:mvc?.version??null}),
      json('sync_and_segments.json',results.map(r=>({trial_id:r.summary.trial_id,design_version:r.summary.design_version,date:r.summary.date,
        session:r.summary.session,sync:r.sync,events:r.segment_events}))),
      json('analysis_summary.json',{app_version:C.app_version,study_id:C.study_id,design_version:C.design_version,quality_policy_version:qualified.policy?.version??null,
        attempted:trials.length,recordings:inventory.length,formal_conditions:qualified.summaries.length,formal_cycles:qualified.formalCycles.length,
        formal_paired_cycles:qualified.paired.length,synchronized_qualified_attempts:parts.length,quality_issues:flagged.length,
        setup_notices:qualified.issues}));
    exported={files:file,all,qualified,sensitive,trials,cycles,flagged,replayed};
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
    let replayEngine,enginePromise,finishing=false;
    const engine=()=>enginePromise??=(HFLitePose.create().then(async r=>{
      if(finishing||signal.aborted){await r.close().catch(()=>{});throw Error('重新辨識已結束。');}
      return replayEngine=r;
    }));
    try{
      const input=[...$('batch').files],out=[],loose=[],issues=[],replayed=[];
      const readFile=async(id,flag)=>{
        const file=$(id).files[0];
        if(!file)return null;
        try{return JSON.parse(await file.text());}
        catch(e){issues.push({scope:'',flags:flag,detail:file.name+' · JSON 無法讀取：'+e.message});return null;}
      };
      const zoneProfile=await readFile('zonesFile','zones_invalid');
      const mvc=await O.deadline(fetch('mvc_reference.json?v=0481',{signal}),20000).then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json();})
        .catch(e=>{issues.push({scope:'',flags:'mvc_reference_missing',detail:e.message});return null;});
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
        const p={...r.parsed,date:$('looseDate').value||null,session:$('looseSession').value.trim()||null,setup_id:$('looseSetup').value.trim()||'unverified',design_version:$('looseDesign').value};
        const timer=p.design_version===C.design_version&&p.role==='emg'?out.filter(x=>x.role==='emg'&&!x.raw&&U.identityOK(x.meta,'emg')&&
          F.scope(x.p)===F.scope(p)&&x.p.setup_id===p.setup_id):[];
        const binding=timer.length===1?timer[0]:null;
        const independentOnly=!F.valid(p)||p.design_version==='unconfirmed'||p.design_version===C.design_version&&!binding;
        if(independentOnly)issues.push({scope:F.key(p),flags:'loose_scope_missing',detail:r.label+' · 日期／貼片未核對，僅獨立分析。'});
        const rawHash=await digest(r.file);
        const previous=out.find(x=>F.scope(x.p)===F.scope(p)&&x.role===p.role&&x.rawHash===rawHash);
        if(previous)continue;
        const item={p:binding?.p??p,role:p.role,rows:[],events:binding?.events??[],raw:r.file,rawHash,label:r.label,
          parsed:binding?null:r.parsed,independentOnly,meta:binding?.meta??{...p,kind:'hf_lite_capture',operation_side:F.hand(p.subject),role:p.role}};
        out.push(item);
      }
      const groups=groupRecords(out,issues),results=[];
      for(const [i,g] of groups.entries()){
        signal.throwIfAborted();status('batchStatus','核對試次 '+(i+1)+'／'+groups.length+' · '+F.key(g.p));
        if(g.emg?.parsed&&!g.independentOnly&&!g.eventConflict)try{await importToLocal(g.emg);}catch(e){issues.push({scope:g.id,flags:'emg_import_not_saved',detail:e.message});}
        try{
          const batch=await evaluate(g,mvc,null,zoneProfile,issues,signal,engine,replayed);
          for(const r of batch){
            if(r.timeline){r.timelineParts=timelineParts(r);r.timeline=null;}
            results.push(r);
          }
          if(g.emg)delete g.emg.signal;
        }
        catch(e){signal.throwIfAborted();issues.push({scope:g.id,flags:'analysis_error',detail:e.message});}
      }
      const downloadButton=exportFiles(results,issues,replayed,out.map(r=>({scope:F.scope(r.p),role:r.role,device_role:r.role,source:r.label,sha256:r.rawHash,has_raw:!!r.raw,
        design_version:r.p.design_version,participant_id:r.p.subject,session_id:r.p.session,condition_id:r.p.condition,
        trial_id:F.key(r.p),created_utc:r.meta.created_utc??null,height_cm:F.condition(r.p)?.height,tilt_deg:F.condition(r.p)?.tilt,
        observation_status:r.meta.operator_observation?.status??null,observation_drops:r.meta.operator_observation?.drops??null,
        observation_regrips:r.meta.operator_observation?.regrips??null,observation_missed_target:r.meta.operator_observation?.missed_target??null,
        observation_deviations:r.meta.operator_observation?.deviations??null,stop_reason:r.meta.stop_reason??null})),mvc);
      status('batchStatus','完成。本次未變更相機或肌電原件。');
      O.observe({action:'batch_analysis',status:'ok'});
      if(download&&input.length+out.length)await downloadButton.onclick();
    }catch(e){O.observe({action:'batch_analysis',status:'warning',error_code:signal.aborted?'CANCELED':'IMPORT_FAILED'});status('batchStatus',signal.aborted?'已停止。原檔及已完成的本機匯入仍保留。':e.message);}
    finally{finishing=true;if(replayEngine)await O.deadline(replayEngine.close(),6000).catch(()=>{});controller=null;$('analyze').disabled=false;
      $('preview').disabled=false;$('cancel').disabled=true;}
  }
  $('analyze').onclick=()=>runAnalysis(true);
  $('preview').onclick=()=>runAnalysis(false);
  O.diagnosticLink($('operationLog'));$('local').click();
})();
