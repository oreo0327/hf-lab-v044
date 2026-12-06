(function(){
  'use strict';
  const M=HFModes, storageKey='hf042:plan', logKey='hf042:progress';
  const read=(key, fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
  const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
  const state=()=>read(storageKey,{});
  function current(mode){
    const all=state();
    try{return M.validate(mode?all[mode]:all[all.current]);}catch{return null;}
  }
  function savePlan(p){
    M.validate(p);
    const all=state();all.current=p.measurement_mode;all[p.measurement_mode]=p;
    put(storageKey,all);
    const plans=read('hf042:issued',{});
    plans[M.unique(p)]=p;
    put('hf042:issued',plans);
    return p;
  }
  function download(name,data){
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  function record(p,state,view,file){
    const key=M.key(p),log=read(logKey,{}), id=M.unique(p)+'/'+view;
    log[id]={id,key,base_key:M.key({...p,attempt:1}),subject:p.subject,measurement_mode:p.measurement_mode,date:p.date,
      session:p.session,condition:p.condition,trial:p.trial,attempt:p.attempt,task:p.task,muscle:p.muscle,
      state,view,file,time:new Date().toISOString()};
    put(logKey,log);
  }
  function progress(){return Object.values(read(logKey,{}));}
  function acquired(p){return new Set(progress().filter(r=>r.id?.startsWith(M.unique(p)+'/')&&r.file).map(r=>r.file));}
  const fileKey='hf044:file-status';
  const fileCache=new Map();
  const fileScope=p=>(p.cloud_room??'local')+'/'+M.unique(p);
  const fileLabels={zipReady:'ZIP 已建立',localSaved:'已保存在此瀏覽器',downloadStarted:'已觸發下載',archiveImported:'已核對匯入的 ZIP',downloadConfirmed:'已人工確認下載',manualBackup:'已人工確認另存備份',receiverVerified:'集中端已驗證'};
  function fileRecords(p){
    const scope=fileScope(p);
    return Object.values({...fileCache.get(scope),...read(fileKey,{})[scope]});
  }
  async function hydrateFiles(p){
    const scope=fileScope(p);
    const stored=await LabStorage.get('file-evidence/'+scope).catch(()=>null);
    if(stored?.evidence)fileCache.set(scope,{...stored.evidence,...fileCache.get(scope)});
  }
  const cloudFileStates=()=>Object.keys(fileLabels).filter(s=>s!=='zipReady');
  function noteFile(p,slot,file,status,{publish=true}={}){
    if(!p||!file||!Object.hasOwn(fileLabels,status))return;
    const all=read(fileKey,{}), records=all[fileScope(p)]??={}, key=[slot,file,status].join('/');
    const scope=fileScope(p), cached=fileCache.get(scope)??{};
    if(records[key]||cached[key])return;
    const entry={slot,file,status,at:Date.now()};records[key]=entry;cached[key]=entry;
    fileCache.set(scope,cached);
    try{put(fileKey,all);}catch{}
    if(window.LabStorage)LabStorage.update('file-evidence/'+scope,old=>({evidence:{...old?.evidence,[key]:entry}})).catch(()=>{});
    window.dispatchEvent(new CustomEvent('hf-file-evidence',{detail:{plan:p,...records[key],publish:publish&&status!=='zipReady'}}));
  }
  function importProgress(records){
    if(!Array.isArray(records)||records.some(r=>!Object.hasOwn(M.modes,r.measurement_mode)||
      typeof r.id!=='string'||!r.id.startsWith(r.measurement_mode+'/')||!/^P[1-6]$/.test(r.subject)||!HFAnalysis.sessionOK(r.session)))
      throw Error('進度紀錄缺少新版模式或貼片識別。舊進度需另存，不能直接算作正式進度。');
    const all=read(logKey,{});
    for(const r of records) if(!all[r.id]||String(r.time)>=String(all[r.id].time)) all[r.id]=r;
    put(logKey,all);
  }
  function label(p){return M.labelMode(p.measurement_mode)+' · '+M.key(p)+' · 本次貼片 '+p.session+' · '+(p.side==='left'?'左手':'右手');}
  function gained(message,p,files,saveBlob){
    const id=M.unique(p)+'/'+files.map(f=>f.name).join('/');
    return LabStorage.save({id,name:message,files,meta:{version:'0.4.2',measurement_mode:p.measurement_mode,config:p}})
      .then(()=>true).catch(()=>false);
  }
  function importer(input,output,onImport){
    input.onchange=async()=>{
      try{
        const p=M.validate(JSON.parse(await input.files[0].text()));
        if(await onImport(p)===false)return;
        savePlan(p);output.textContent='✓ '+label(p);
      }catch(e){output.textContent='⚠ '+e.message;}
      finally{input.value='';}
    };
  }
  window.HFPlan={validate:M.validate,current,savePlan,download,record,progress,acquired,fileRecords,noteFile,fileLabels,cloudFileStates,hydrateFiles,importProgress,label,importer,gained,
    issued:()=>Object.values(read('hf042:issued',{})),pad:M.pad};
})();

