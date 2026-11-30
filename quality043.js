/* Release checks and repeat selection shared by browser and Node. */
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory;
  else Object.assign(root.HFAnalysis,factory(root.HFAnalysis));
})(globalThis,function(A){
  'use strict';
  const need=(yes,error)=>{if(!yes)throw Error(error);};
  const comparable=p=>({subject:p.subject,session:p.session,side:p.side??p.hand,channels:p.channels,settings_id:p.settings_id,
    limits:p.limits,capture:p.capture??p.capture_settings,processing:p.processing??null});
  const scope=p=>Object.fromEntries(Object.entries(comparable(p)).filter(([k])=>k!=='processing'));
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function independentSignal(e,windows,channels,limits,{ratioMin=2,baselineLimit=50}={}){
    need(['AD,UT','UT,AD'].includes(channels?.join(',')),'請核對兩個通道的肌群。');
    const names=['baseline','AD','UT'], spans=names.map(k=>windows[k]);
    need(spans.every(r=>r?.length===2&&r.every(Number.isFinite)&&r[0]<r[1]),'請分別選取靜坐、前三角肌收縮、上斜方肌收縮的區間。');
    need(spans[0][1]-spans[0][0]>=10000,'靜坐基線至少 10 秒。');
    need(spans.every((r,i)=>spans.every((s,j)=>i===j||r[1]<=s[0]||s[1]<=r[0])),'靜坐與兩個收縮區間不可重疊。');
    const checks=Object.fromEntries(names.map(k=>[k,{window:windows[k],...A.interval(e,...windows[k]),timing:A.emgTiming(e,...windows[k],limits)}]));
    const results=['AD','UT'].map(muscle=>{
      const ch=channels.indexOf(muscle), c=checks[muscle], base=checks.baseline;
      const raw=e.rows.slice(A.lower(e.rows,c.window[0]),A.lower(e.rows,c.window[1])).map(r=>r[ch+1]);
      const mean=A.mean(raw), sd=raw.length?Math.sqrt(A.mean(raw.map(v=>(v-mean)**2))):null;
      const quiet=base.processed[ch], processed=c.processed[ch], ratio=quiet>0?processed/quiet:null;
      const findings=[];
      if(base.timing.severe||c.timing.severe)findings.push('time_unreliable');
      if(sd===null||sd<0.01)findings.push('flat_signal');
      if(quiet!==null&&quiet>baselineLimit)findings.push('baseline_notice');
      if(ratio===null||ratio<ratioMin)findings.push('contraction_notice');
      return {muscle,channel:ch+1,quiet,processed,ratio,raw_sd:sd,flags:findings};
    });
    return {checks,channels:results,pass:!results.some(r=>r.flags.some(x=>['time_unreliable','flat_signal'].includes(x))),
      notices:results.flatMap(r=>r.flags.filter(x=>x.endsWith('_notice')))};
  }
  const severity={
    emg_time_location_unreliable:'severe',emg_interval_gap_high:'severe',emg_coverage_low:'severe',
    mvc_context_mismatch:'severe',sync_validation_high:'severe',missing_mvc:'missing_evidence',source_review:'explainable',
    emg_interval_duplicate:'correctable',signal_quality_missing:'review',signal_quality_review:'review',
    electrode_unconfirmed:'missing_evidence',angle_validation_missing_or_failed:'missing_evidence',above_100_review:'explainable',condition_baseline_missing:'missing_evidence',operator_retake:'retake'
  };
  function reviewDecision(current,audit){
    const flags=(current.flags||'').split('|').filter(Boolean);
    const original=audit?.original_flags??flags;
    const severe=current.severe_quality||flags.some(x=>severity[x]==='severe');
    const resolved=[];
    if(audit?.decision==='confirmed'&&!severe){
      for(const f of flags){
        if(severity[f]==='explainable'&&audit.operator?.trim()&&audit.reason?.trim()&&Number.isFinite(Date.parse(audit.reviewed_utc??audit.at))){
          const exists=f==='above_100_review'?['AD','UT'].some(m=>current[m+'_pctMVC']>100&&current[m+'_reference_id']&&current[m+'_reference_value']>0):
            current.source_verified===true;
          if(exists)resolved.push(f);
        }
        // Duplicate timestamps were excluded before recomputing coverage and means.
        if(f==='emg_interval_duplicate'&&current.emg_coverage_pct>=current.required_emg_coverage_pct&&
          current.emg_max_gap_ms<=current.required_emg_gap_ms)resolved.push(f);
      }
    }
    const remaining=flags.filter(f=>!resolved.includes(f));
    const decision=audit?.decision??'unreviewed';
    const quality=decision==='retake'?'retake':severe?'severe':remaining.length?
      remaining.every(f=>severity[f]==='correctable')?'correctable':'review':
      decision==='keep_review'?'review':resolved.length||original.length?'notice':'normal';
    return {...current,original_quality_flags:original.join('|'),recomputed_flags:flags.join('|'),resolved_flags:resolved.join('|'),
      review_decision:decision,quality_state:quality,needs_retake:decision==='retake',
      flags:remaining.join('|'),review_required:!['notice','normal'].includes(quality)};
  }
  const plannedKey=p=>[p.subject,p.condition,'R'+String(p.trial).padStart(2,'0')].join('_');
  function selectAttempts(attempts,decisions={}){
    const rows=attempts.map(a=>({...a,planned_key:plannedKey(a),selected:false,selection_reason:null}));
    const group=new Map();
    for(const a of rows){
      if(a.measurement_mode!=='formal'||!/^P[1-6]$/.test(a.subject)||!/^C[1-6]$/.test(a.condition)||!(a.trial>=1&&a.trial<=5))continue;
      const list=group.get(a.planned_key)??[];list.push(a);group.set(a.planned_key,list);
    }
    const selected=[];
    for(const [key,groupRows] of group){
      const records=decisions[key]??[];
      const revoked=new Set(records.filter(r=>r.action==='revoke').map(r=>r.id));
      const eligible=groupRows.filter(r=>r.formal_eligible===true&&!r.review_required&&!revoked.has(r.trial_id))
        .sort((a,b)=>String(a.date).localeCompare(String(b.date))||a.attempt-b.attempt||String(a.trial_id).localeCompare(String(b.trial_id)));
      const chosen=[...records].reverse().find(r=>r.action==='choose'&&eligible.some(a=>a.trial_id===r.id));
      const next=eligible.find(a=>a.trial_id===chosen?.id)??eligible[0];
      for(const a of groupRows)if(revoked.has(a.trial_id))a.revoked=true;
      if(!next)continue;
      next.selected=true;
      next.selection_reason=chosen?'reviewed_override':'first_eligible';
      next.selection_operator=chosen?.operator??null;next.selection_at=chosen?.at??null;
      selected.push(next);
    }
    return {selected,attempts:rows};
  }
  function splitArchive(files,limit=512*1024**2){
    need(Number.isFinite(limit)&&limit>=1024&&limit<=3.8*1024**3,'分包上限無效。');
    const parts=[];let part=[],used=0;
    for(const f of files){
      const size=(f.data?.size??new TextEncoder().encode(String(f.data)).length)+200+2*new TextEncoder().encode(f.name).length;
      need(size<0xffffffff-1000,'單一檔案超出 ZIP32 容量，請在本機分開保存。');
      if(part.length&&(used+size>limit||part.length>=60000)){parts.push(part);part=[];used=0;}
      part.push(f);used+=size;
    }
    if(part.length)parts.push(part);
    return parts;
  }
  function mvcName(subject,muscle,index,attempt){
    const pad=n=>String(n).padStart(2,'0');
    need(/^P[1-6]$/.test(subject)&&['AD','UT'].includes(muscle)&&[1,2,3].includes(index)&&Number.isInteger(attempt)&&attempt>=1&&attempt<=99,'MVC 檔名無效。');
    return subject+'_MVC_'+muscle+'_'+pad(index)+'_A'+pad(attempt)+'.txt';
  }
  return {independentSignal,reviewDecision,selectAttempts,splitArchive,mvcName,qualityScope:scope};
});

