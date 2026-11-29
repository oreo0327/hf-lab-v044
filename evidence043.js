/* Local evidence inspection. Only derived scope/hash can be sent to a room. */
(function(root){
  'use strict';
  const A=root.HFAnalysis,C=root.HFCloudState;
  const overlay=v=>v?.config??v?.plan??v;
  function samePlacement(e,p){
    const c=overlay(e);
    return c.subject===p.subject&&c.session===p.session&&(c.side??c.hand)===p.side&&
      (!(c.channel_map??c.channels)||(c.channel_map??c.channels).join(',')===p.channels.join(','));
  }
  const evidenceNames={pilot:'第二階段前測驗收',electrode:'同次貼片與電極檢查',signal:'10 秒基線及兩肌群指定收縮',
    AD:'前三角肌有效 MVC',UT:'上斜方肌有效 MVC',side:'正確側面的量角器校驗',front:'正確正面的量角器校驗',
    sync:'前測同步驗證',setting:'條件及設備設定'};
  async function digest(b){
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
  }
  function sameStructure(x,y){return C.canonical(x)===C.canonical(y);}
  function sameCapture(c,p){
    const model=c.calibration?.context?.model;
    const cfg=overlay(c);
    if(!model||!c.calibration?.context?.camera||cfg.side!==p.side||c.calibration.context.view!==c.view||c.calibration.context.subject!==p.subject||c.calibration.context.hand!==p.side||c.calibration.context.session!==p.session)return false;
    if(!sameStructure(cfg.capture??cfg.capture_settings,p.capture))return false;
    const prompts=c.calibration.rows??[];
    return prompts.length===3&&new Set(prompts.map(r=>r.target)).size===3&&
      prompts.every(r=>Number.isFinite(+r.actual)&&r.sample?.pass===true&&r.sample.to-r.sample.from>=p.limits.sampleMs&&
        r.sample.sd<=p.limits.stableSD&&r.sample.time_coverage_pct>=p.limits.coveragePct&&r.sample.valid_pct>=p.limits.validPct&&
        r.sample.max_gap_ms<=p.limits.maxGap&&r.sample.inferred_fps>=p.limits.fps)&&
      c.calibration.mae<=p.limits.mae&&c.calibration.rmse<=p.limits.rmse&&c.calibration.max<=p.limits.max;
  }
  async function rawMVC(record,entries){
    const r=record.value;
    if(r.measurement_mode!=='mvc'||!r.valid||!r.confirmed||!r.operator||r.trials?.length!==3)return false;
    const dir=record.path.slice(0,record.path.lastIndexOf('/')+1);
    const hashes=new Set(), values=[];
    for(const t of r.trials){
      const raw=entries.get(dir+'MVIC'+t.trial+'/'+t.source);
      if(!raw||await digest(raw)!==t.sha256||hashes.has(t.sha256))return false;
      hashes.add(t.sha256);
      const e=A.parseEMG(await raw.text());
      if(e.signature!==r.signature)return false;
      try{
        const peak=A.maximum500(e,t.selected_start,t.selected_end,r.channel);
        if(peak.value!==t.value||peak.start!==t.start||peak.end!==t.end||A.emgTiming(e,peak.start,peak.end,r.limits).severe)return false;
        values.push(peak.value);
      }catch{return false;}
    }
    return r.value===Math.max(...values)&&new Set(r.trials.map(t=>t.trial)).size===3;
  }
  async function loadFiles(files){
    const entries=new Map(), docs=[];
    async function walk(file,path,depth=0){
      if(/\.zip$/i.test(path)&&depth<2){
        for(const x of await LabStorage.unzip(file))await walk(x.data,path+'/'+x.name,depth+1);
      }else entries.set(path,file);
    }
    let i=0;
    for(const f of files)await walk(f,(++i)+'/'+f.name);
    for(const [path,b] of entries)if(/\.json$/i.test(path)){
      try{docs.push({path,value:JSON.parse(await b.text()),sha256:await digest(b)});}catch{}
    }
    return {entries,docs};
  }
  async function verify(p,inventory){
    const kinds={}, notes=[];
    const studies=inventory.docs.filter(d=>d.value?.measurement_mode!=='practice');
    for(const d of studies){
      const e=d.value;
      if(e.kind==='pilot_result'&&e.pilot_stage===2&&e.accepted&&e.reviewer){
        kinds.pilot??=d;
        const q=e.sync_validation;
        const pc=overlay(e);
        if(q?.pass&&q.operator&&['side','front'].every(v=>Number.isFinite(q[v]?.residual)&&Math.abs(q[v].residual)<=p.limits.syncMs)&&
          sameStructure(pc.capture,p.capture)&&pc.limits?.syncMs<=p.limits.syncMs)kinds.sync??=d;
      }
      if(!samePlacement(e,p))continue;
      if(e.kind==='electrode_check'&&e.confirmed&&Object.values(e.checks??{}).filter(x=>x===true).length>=5&&e.notes)kinds.electrode??=d;
      if(e.kind==='signal_quality'&&e.pass&&e.operator&&e.noise_confirmed&&e.checks?.baseline?.window?.[1]-e.checks?.baseline?.window?.[0]>=10000&&
        ['AD','UT'].every(m=>e.channels?.some(ch=>ch.muscle===m&&ch.channel===p.channels.indexOf(m)+1))&&
        Object.values(e.checks).every(r=>r.coverage_pct>=p.limits.emgPct&&r.timing?.max_gap_ms<=p.limits.emgMaxGap&&!r.timing?.severe))
        kinds.signal??=d;
      if(e.method==='maximum_of_3_selected_hold_500ms_processed_means'&&e.muscle===p.channels[e.channel-1]&&['AD','UT'].includes(e.muscle)){
        try{if(await rawMVC(d,inventory.entries))kinds[e.muscle]??=d;}catch{}
      }
      if(['side','front'].includes(e.view)&&e.calibration?.pass&&sameCapture(e,p))kinds[e.view]??=d;
    }
    for(const m of ['AD','UT'])if(kinds[m]&&kinds.signal?.value.signature!==kinds[m].value.signature)delete kinds[m];
    if(kinds.AD&&kinds.UT){
      const a=kinds.AD.value,b=kinds.UT.value;
      if(a.signature!==b.signature||a.trials.some(t=>b.trials.some(x=>t.sha256===x.sha256))){
        delete kinds.AD;delete kinds.UT;notes.push('兩肌群 MVC 的處理設定不同，或重複使用原檔。');
      }
    }
    const missing=Object.keys(evidenceNames).filter(k=>k==='setting'?!(p.equipment?.trim()&&p.condition&&p.readiness?.condition&&p.readiness?.devices):!kinds[k]);
    const sources=Object.fromEntries(Object.entries(kinds).map(([k,d])=>[k,{path:d.path,sha256:d.sha256,session:overlay(d.value).session,
      date:overlay(d.value).date,setting:overlay(d.value).settings_id,confirmed_by:d.value.operator??d.value.reviewer??d.value.notes??null}]));
    const summary=await C.digest(sources), scope=await C.digest(A.qualityScope(p));
    return {passed:missing.length===0,fingerprint:summary,scope,sources,missing:missing.map(k=>evidenceNames[k]),notes};
  }
  async function ready(p){
    if(p.measurement_mode!=='formal')return true;
    return p.clearance?.passed===true&&/^[a-f0-9]{64}$/.test(p.clearance.fingerprint)&&
      p.clearance.scope===await C.digest(A.qualityScope(p));
  }
  root.HFEvidence={verify,loadFiles,ready};
})(globalThis);

