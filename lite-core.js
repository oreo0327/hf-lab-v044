'use strict';
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory(require('./core.js'),require('./auto.js'),require('./analysis.js'),require('./quality043.js')(require('./analysis.js')).mvcClipping,require('./study-config.js'));
  else root.HFLite=factory(root.PoseCore,root.LabAuto,root.HFAnalysis,root.HFAnalysis.mvcClipping,root.HFStudy);
})(globalThis,(Pose,Auto,A,mvcClipping,U)=>{
  const version='v'+U.config.app_version,method='hf-lab-sop-01', protocol='hf-lite-shrug-1';
  const {people,orders,config}=U;
  const conditions=U.conditions('pilot-v1');
  const limits={...config.pose,emg_pct:config.emg.interval_coverage_pct,emg_gap_ms:config.emg.max_adjacent_gap_ms,sync_residual_ms:config.sync.max_middle_residual_ms};
  const roles=['front','side','emg'];
  const condition=p=>{
    const row=(p.design_version?U.conditions(p.design_version):conditions).find(c=>c.id===p.condition);
    return row||p.design_version==='unconfirmed'?{id:p.condition,height:p.height_cm??row?.height??null,tilt:p.tilt_deg??row?.tilt??null}:null;
  };
  const hand=U.hand;
  const pad=i=>String(i).padStart(2,'0');
  const key=p=>[p.subject,p.condition,'R'+pad(p.trial),'A'+pad(p.attempt)].join('_');
  const stem=(p,role)=>key(p)+'_'+role.toUpperCase();
  const scope=p=>!valid(p)&&p.recording_id?'unassigned/'+p.recording_id:[p.design_version??'pilot-v1',p.date,p.session,key(p)].join('/');
  const station=(p,role)=>[p.session,p.subject,role,p.setup_id].join('/');
  function valid(p){
    return people.includes(p?.subject)&&!!condition(p)&&Number.isInteger(p.trial)&&p.trial>=1&&p.trial<=5&&Number.isInteger(p.attempt)&&p.attempt>=1&&p.attempt<=99&&
      /^\d{4}-\d{2}-\d{2}$/.test(p.date)&&Number.isFinite(Date.parse(p.date))&&/^[\w-]{1,60}$/.test(p.session)&&/^[\w-]{1,40}$/.test(p.setup_id);
  }
  function next(p,order){
    if(p.trial<config.trials_per_condition)return {...p,trial:p.trial+1,attempt:1};
    const sequence=orders[order-1],i=sequence?.indexOf(p.condition);
    if(!sequence||i<0)throw Error('已完成本條件；請先套用研究團隊分配的 Williams 序列。');
    if(i===5)throw Error('已到本位受測者的最後一個試次。');
    return {...p,condition:sequence[i+1],trial:1,attempt:1};
  }
  function assigned(map){
    return Object.entries(map??{}).every(([p,v])=>people.includes(p)&&Number.isInteger(v)&&v>=1&&v<=6)&&new Set(Object.values(map??{})).size===Object.values(map??{}).length;
  }
  const recordingName=/^(P[1-6])_(C[1-6])_R(0[1-5])_A(0[1-9]|[1-9]\d)_(FRONT|SIDE|EMG)\.(zip|mp4|webm|mov|txt|csv)$/i;
  function parseName(name){
    const m=name.split('/').at(-1).match(recordingName);
    if(!m||!['zip',...(m[5].toLowerCase()==='emg'?['txt','csv']:['mp4','webm','mov'])].includes(m[6].toLowerCase()))return null;
    return {subject:m[1].toUpperCase(),condition:m[2].toUpperCase(),trial:+m[3],attempt:+m[4],role:m[5].toLowerCase(),ext:m[6].toLowerCase()};
  }
  const trackDistance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const pickPoints=(person,side)=>({shoulder:person.kpts[side==='left'?5:6],elbow:person.kpts[side==='left'?7:8],
    hip:person.kpts[side==='left'?11:12],wrist:person.kpts[side==='left'?9:10]});
  const median=x=>[...x].sort((a,b)=>a-b)[Math.floor((x.length-1)/2)];
  class Tracker {
    constructor(){this.anchor=null;this.lastAngle=null;this.smooth=null;}
    detect(found,side,w,h,t){
      const validPoint=p=>p&&p.c>=.5&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.y>=0&&p.x<w&&p.y<h;
      const options=found.map(person=>{
        const points=pickPoints(person,side), {shoulder,hip}=points;
        if(!validPoint(shoulder)||!validPoint(hip))return null;
        const size=trackDistance(shoulder,hip);
        return size>=.1*Math.min(w,h)?{person,points,size,x:(shoulder.x+hip.x)/2,y:(shoulder.y+hip.y)/2}:null;
      }).filter(Boolean);
      let selected=null;
      if(!this.anchor){
        if(found.length===1&&options.length===1)selected=options[0];
      }else{
        const near=options.map(p=>({p,d:trackDistance(this.anchor,p)/this.anchor.size})).filter(x=>x.d<.65&&x.p.size/this.anchor.size>.62&&x.p.size/this.anchor.size<1.55).sort((a,b)=>a.d-b.d);
        if(near.length===1||near.length>=2&&near[1].d-near[0].d>.3)selected=near[0].p;
      }
      const reject=(reason,points)=>({quality:reason,angle:null,smooth:null,points,person:null,shrug:null});
      if(!selected)return reject(found.length>1?'identity_ambiguous':found.length?'tracked_person_missing':'no_person');
      const {points,person,size}=selected;
      const {shoulder,elbow,hip,wrist}=points;
      if(!Object.values(points).every(validPoint))return reject('keypoints_unreliable',points);
      const arm=trackDistance(shoulder,elbow),forearm=trackDistance(elbow,wrist);
      if(arm/size<.13||arm/size>1.25||forearm/size<.09||forearm/size>1.30)return reject('geometry_unreliable',points);
      const angle=Pose.angle(shoulder,elbow,hip);
      if(angle===null)return reject('angle_unreliable',points);
      if(this.lastAngle&&t-this.lastAngle.t<160&&Math.abs(angle-this.lastAngle.value)>42)return reject('keypoint_jump',points);
      this.anchor=selected;
      this.smooth=this.lastAngle&&t-this.lastAngle.t<=240?.66*angle+.34*this.smooth:angle;
      this.lastAngle={t,value:angle};
      return {quality:'valid',angle,smooth:this.smooth,points,person,shrug:-((shoulder.y-hip.y)/Math.min(w,h))};
    }
  }
  function smoothed(rows){
    return rows.map((r,i)=>{
      const left=rows[i-1],right=rows[i+1],usable=x=>x?.quality==='valid'&&Number.isFinite(x.angle_deg)&&Math.abs(x.t-r.t)<=130;
      return {...r,angle_smoothed_deg:usable(r)?usable(left)&&usable(right)?median([left.angle_deg,r.angle_deg,right.angle_deg]):r.angle_deg:null};
    });
  }
  function frameQuality(rows,from,to){
    const all=rows.filter(r=>r.t>=from&&r.t<to), good=all.filter(r=>r.quality==='valid'&&Number.isFinite(r.angle_deg)), duration=to-from;
    const timing=[from,...good.map(r=>r.t),to], intervals=timing.slice(1).map((t,i)=>t-timing[i]);
    let covered=0,right=from;
    for(const r of good){
      const end=Math.min(to,r.t+100);
      covered+=Math.max(0,end-Math.max(right,r.t));right=Math.max(right,end);
    }
    const q={valid_pct:all.length?100*good.length/all.length:0,coverage_pct:duration>0?100*covered/duration:0,
      valid_hz:duration>0?1000*good.length/duration:0,max_gap_ms:Math.max(0,...intervals),samples:all.length,valid:good.length};
    q.flags=Object.keys(limits).slice(0,4).filter(k=>k==='max_gap_ms'?q[k]>limits[k]:q[k]<limits[k]);
    if(intervals.some((n,i)=>n<0||n===0&&i>0&&i<intervals.length-1))q.flags.push('frame_timestamp_order');
    if(all.some(r=>['identity_ambiguous','tracked_person_missing','keypoint_jump'].includes(r.quality)))q.flags.push('pose_identity_or_jump');
    return q;
  }
  function effectiveZones(zones,w,h){
    if(!w||!h||!zones)return null;
    const z=Object.fromEntries(Object.entries(zones).map(([k,p])=>[k,{x:p.x*w,y:p.y*h,r:p.r*Math.min(w,h)}]));
    return Auto.validateZones(z)?null:z;
  }
  function segments(rows,zones,from,to){
    if(!zones)return [];
    const seg=new Auto.Segmenter(zones,{gap:250,count:3});
    const events=[];
    for(const f of rows){
      if(f.t<from||f.t>=to)continue;
      events.push(...seg.step(f.t,{x:f.wrist_x,y:f.wrist_y},f.quality==='valid'));
      if(seg.phase==='done')break;
    }
    return events;
  }
  const eventNames=['sync_pre','sync_check','sync_post'];
  // Keep both sides of a middle verification event. Never carry an open cycle across it.
  function workRanges(anchors,marks=[],start=0,end=Infinity){
    const hint=n=>marks.findLast(m=>m.event===n&&Number.isFinite(m.t))?.t;
    const pre=anchors?anchors[0].end+150:hint('sync_pre')===undefined?start:hint('sync_pre')+150;
    const post=anchors?anchors[2].start-150:hint('sync_post')===undefined?end:hint('sync_post')-150;
    const lo=Math.max(start,pre), hi=Math.min(end,post);
    if(!(lo<hi))return [];
    const check=hint('sync_check');
    const a=anchors?anchors[1].start-150:check===undefined?null:check-150;
    const b=anchors?anchors[1].end+150:check===undefined?null:check+150;
    if(a===null||b<=lo||a>=hi)return [[lo,hi]];
    return [[lo,Math.min(hi,a)],[Math.max(lo,b),hi]].filter(([x,y])=>x<y);
  }
  function segmentsInWork(rows,zones,ranges){
    if(!zones)return [];
    const out=[];let completed=0;
    for(const [from,to] of ranges){
      if(completed>=3)break;
      const local=segments(rows,zones,from,to);
      const open=new Set();
      for(const e of local){
        if(e.event==='cycle_start')open.add(e.cycle);
        if(e.event==='cycle_end'||e.event==='cycle_aborted')open.delete(e.cycle);
      }
      // Prevent an unfinished motion being paired with a new cycle after the excluded event.
      for(const cycle of open)local.push({event:'cycle_aborted',t:to,cycle,detail:'work_window_end'});
      const accepted=Auto.acceptedCycles(local);
      for(const e of local)out.push({...e,cycle:e.cycle+completed});
      completed+=accepted.length;
    }
    return out;
  }

  function pulseCandidates(values,kind){
    if(values.length<20)return [];
    const amplitudes=values.map(x=>x.v),base=median(amplitudes),mad=median(amplitudes.map(v=>Math.abs(v-base)));
    const high=base+(kind==='emg'?Math.max(12,6*mad,Math.abs(base)*.55):Math.max(.015,5*mad)), low=base+(high-base)*.52;
    const found=[];let start=null,last=null,peak=null;
    function finish(){
      const span=last?.t-start?.t;
      if(span>=80&&span<=1150&&peak.v>=high)found.push({t:peak.t,start:start.t,end:last.t,amplitude:peak.v-base});
      start=null;last=null;peak=null;
    }
    for(const r of values){
      if(last&&r.t-last.t>(kind==='emg'?21:200))finish();
      if(r.v<low){if(last)finish();continue;}
      if(!start){start=r;peak=r;}
      if(r.v>peak.v)peak=r;last=r;
    }
    if(last)finish();
    return found;
  }
  function eventsFor(values,marks,kind){
    const candidates=pulseCandidates(values,kind);
    const hints=eventNames.map(n=>marks.findLast(e=>e.event===n)?.t??null);
    if(hints.every(Number.isFinite)&&hints.every((t,i)=>i===0||t-hints[i-1]>1600)){
      const sets=hints.map(t=>candidates.filter(x=>Math.abs(x.t-t)<=850));
      if(sets.every(s=>s.length===1)&&new Set(sets.map(s=>s[0])).size===3)return sets.map(s=>s[0]);
      return null;
    }
    if(candidates.length!==3||candidates.some((o,i)=>i&&o.t-candidates[i-1].t<=1600))return null;
    return candidates;
  }
  function fit(x,y){
    if(!x||!y||x.length!==3||y.length!==3)return null;
    const [a,b,c]=x.map(q=>q.t),[u,v,w]=y.map(q=>q.t);
    if(!(a<b&&b<c&&u<v&&v<w))return null;
    const slope=(w-u)/(c-a), residual=Math.abs(u+(b-a)*slope-v);
    if(slope<config.sync.min_slope||slope>config.sync.max_slope||!Number.isFinite(residual))return null;
    return {slope,residual_ms:residual,map:t=>u+(t-a)*slope,invert:t=>a+(t-u)/slope,first:a,last:c,reference:[u,v,w]};
  }
  function summaryAngle(rows,from,to){
    const points=rows.filter(r=>r.t>=from&&r.t<to&&r.quality==='valid'&&Number.isFinite(r.angle_deg));
    if(!points.length)return {mean:null,max:null,smoothed_max:null,peak_delta:null,peak_time_shift_ms:null};
    const max=points.reduce((a,b)=>a.angle_deg>=b.angle_deg?a:b);
    const smooth=points.filter(r=>Number.isFinite(r.angle_smoothed_deg)).reduce((a,b)=>!a||a.angle_smoothed_deg<b.angle_smoothed_deg?b:a,null);
    return {mean:A.mean(points.map(r=>r.angle_deg)),max:max.angle_deg,smoothed_max:smooth?.angle_smoothed_deg??null,
      peak_delta:smooth?max.angle_deg-smooth.angle_smoothed_deg:null,peak_time_shift_ms:smooth?smooth.t-max.t:null};
  }
  function processingCheck(emg){
    if(!emg?.signature||emg.explorationOnly)return false;
    const x=JSON.parse(emg.signature), f=x.filters??[];
    return x.frequency===config.emg.sample_rate_hz&&(x.downSampleCount??1)===1&&
      +f.find(k=>k.type==='RMS')?.params?.windowSize?.value===config.emg.rms_window_ms&&
      +f.find(k=>k.type==='Offset')?.params?.offset?.value===config.emg.offset_uV;
  }
  function assessedProof(proof){
    const ref=proof?.reference;
    const within=(n,limit)=>Number.isFinite(n)&&n>=0&&n<=limit;
    return proof?.protocol===protocol&&validProofRange(proof)&&typeof proof.reviewer==='string'&&!!proof.reviewer.trim()&&
      Array.isArray(ref)&&ref.length>=2&&ref.every(f=>/^[a-f0-9]{64}$/.test(f.sha256??'')&&!!f.description?.trim())&&
      ['front','side'].every(view=>{const a=proof.angle?.[view];return a?.pass===true&&a.n>=3&&within(a.mae,10)&&within(a.rmse,12)&&within(a.max,20);})&&proof.events?.pass===true&&proof.events.release_proxy_validated===true&&
      proof.events.n_positive>=12&&proof.events.n_negative>=1&&Number.isFinite(proof.events.approved_start_error_ms)&&proof.events.approved_start_error_ms>0&&
      Number.isFinite(proof.events.approved_end_error_ms)&&proof.events.approved_end_error_ms>0&&
      within(proof.events.max_start_error_ms,proof.events.approved_start_error_ms)&&within(proof.events.max_end_error_ms,proof.events.approved_end_error_ms)&&
      proof.sync?.pass===true&&proof.sync.n>=6&&within(proof.sync.max_independent_residual_ms,100);
  }
  function validProofRange(p){
    return typeof p?.scope==='string'&&/^[\w-]{1,40}\/[\w-]{1,40}$/.test(p.scope)&&typeof p.version==='string'&&Number.isFinite(Date.parse(p.checked_utc));
  }
  // Historical pilot compatibility only. New formal analysis never uses this aggregate gate.
  function assessHistoricalTrial(group,mvc,proof){
    const {side,front,emg,p}=group;
    const base={participant_id:p.subject,condition_id:p.condition,trial_id:key(p),trial:p.trial,attempt:p.attempt,
      session:p.session,date:p.date,height_cm:condition(p).height,tilt_deg:condition(p).tilt,operation_side:hand(p.subject)};
    const flags=[];
    for(const role of roles)if(!group[role])flags.push(role+'_missing');
    if(!mvc?.participants?.[p.subject])flags.push('mvc_candidates_missing');
    if(!assessedProof(proof)||proof.scope!==[side?.meta.setup_id,front?.meta.setup_id].join('/')||!proof.model_sha256||[side,front].some(x=>x?.meta.model_sha256!==proof.model_sha256))flags.push('protocol_not_validated');
    for(const r of ['side','front'])if(group[r]){
      if(group[r].meta.partial)flags.push(r+'_recording_partial');
      if(!group[r].raw?.size)flags.push(r+'_raw_video_missing');
      if(group[r].rows.some(row=>row.timestamp_source==='frame_index_fps_estimate'))flags.push(r+'_media_timing_estimated');
    }
    if(emg&&!processingCheck(emg.signal))flags.push('emg_processing_mismatch');
    const visuals={};
    for(const r of ['side','front']){
      if(!group[r])continue;
      const camera=group[r];
      visuals[r]=eventsFor(camera.rows.filter(f=>f.quality==='valid'&&Number.isFinite(f.shrug_metric)&&!['video_seek_time','frame_index_fps_estimate'].includes(f.timestamp_source)).map(f=>({t:f.t,v:f.shrug_metric})),camera.events,'video');
    }
    const e=emg?.signal;
    const emgMarks=(emg?.events??[]).map(m=>({...m,t:e?.audit.start+m.t}));
    const es=!group.eventConflict&&e&&!e.explorationOnly&&eventsFor(e.rows.map(row=>({t:row[0],v:row[4]})),emgMarks,'emg');
    // Device button times are search hints. Reported anchors come only from signal samples.
    const sm=fit(visuals.side,es), fm=fit(visuals.front,es);
    const sync=sm&&fm?{status:Math.max(sm.residual_ms,fm.residual_ms)<=limits.sync_residual_ms?'candidate_pass':'residual_high',
      side_residual_ms:sm.residual_ms,front_residual_ms:fm.residual_ms,side_slope:sm.slope,front_slope:fm.slope,side_detected:visuals.side,front_detected:visuals.front,emg_detected:es}:null;
    if(!sync||sync.status!=='candidate_pass')flags.push(sync?'sync_residual_high':'sync_unverified');
    if(group.eventConflict)flags.push('recording_event_conflict');
    if(['side','front'].some(r=>group[r]&&angleStatus(group[r])==='failed'))flags.push('angle_validation_failed');
    if(['side','front'].some(r=>group[r]&&angleStatus(group[r])==='not_validated'))flags.push('angle_not_validated');
    const marks=side?.events??[];
    const ranges=workRanges(visuals.side,marks,0,side?.meta.duration_ms??0);
    const zones=side&&safeZones(side.meta);
    const seg=zones?segmentsInWork(side.rows,zones,ranges):[];
    const found=Auto.acceptedCycles(seg);
    if(found.length!==2)flags.push(found.length>2?'extra_cycles':'incomplete_cycles');
    if(seg.some(x=>x.event==='cycle_aborted'))flags.push('cycle_aborted');
    const refs=mvc?.participants?.[p.subject];
    const cycles=found.map(({cycle,start,end})=>{
      const from=start.t,to=end.t, ff=[];
      const sq=frameQuality(side.rows,from,to);ff.push(...sq.flags.map(f=>'side_'+f));
      const sa=summaryAngle(side.rows,from,to);
      const usableSync=sync?.status==='candidate_pass'&&from>=sm.first&&to<=sm.last&&sm.map(from)>=fm.reference[0]&&sm.map(to)<=fm.reference[2];
      let fa=null, fq=null, ep=null, ad=null,ut=null, available=[null,null];
      if(usableSync){
        const ea=sm.map(from),eb=sm.map(to),a=fm.invert(ea),b=fm.invert(eb);
        fa=summaryAngle(front.rows,a,b);fq=frameQuality(front.rows,a,b);
        ff.push(...fq.flags.map(f=>'front_'+f));
        const iv=A.interval(e,ea,eb), timing=A.emgTiming(e,ea,eb,{...A.defaults,emgPct:95,emgMaxGap:20},sm.reference);
        available=iv.processed;
        ff.push(...timing.flags);
        ep={coverage_pct:iv.coverage_pct,max_gap_ms:timing.max_gap_ms,from:ea,to:eb};
        if(iv.coverage_pct>=95&&timing.max_gap_ms<=20&&!timing.severe&&processingCheck(e)){
          [ad,ut]=iv.processed;
        }else ff.push('emg_interval_failed');
      }else ff.push('cycle_sync_unverified');
      const ap=pctMVC(ad,refs?.AD),up=pctMVC(ut,refs?.UT);
      const advisory=ap>100||up>100?['candidate_pct_above_100']:[]; 
      return {...base,cycle,start_side_ms:from,end_side_ms:to,duration_s:(to-from)/1000,AD_mean_uV:ad,UT_mean_uV:ut,
        AD_candidate_pctMVC:ap,UT_candidate_pctMVC:up,AD_formal_pctMVC:null,UT_formal_pctMVC:null,
        AD_candidate_ref_uV:refs?.AD?.value_uV??null,UT_candidate_ref_uV:refs?.UT?.value_uV??null,mvc_reference_version:mvc?.version??null,
        mvc_quality_flags:[...new Set(['historical_candidate_only',...(refs?.AD?.flags??[]),...(refs?.UT?.flags??[]),...advisory])].join('|'),
        side_mean_deg:sa.mean,side_max_deg:sa.max,side_smooth_peak_delta_deg:sa.peak_delta,side_smooth_peak_shift_ms:sa.peak_time_shift_ms,
        front_mean_deg:fa?.mean??null,front_max_deg:fa?.max??null,front_smooth_peak_delta_deg:fa?.peak_delta??null,front_smooth_peak_shift_ms:fa?.peak_time_shift_ms??null,
        side_valid_pct:sq.valid_pct,side_coverage_pct:sq.coverage_pct,side_valid_hz:sq.valid_hz,side_gap_ms:sq.max_gap_ms,
        front_valid_pct:fq?.valid_pct??null,front_coverage_pct:fq?.coverage_pct??null,front_valid_hz:fq?.valid_hz??null,front_gap_ms:fq?.max_gap_ms??null,
        start_emg_ms:ep?.from??null,end_emg_ms:ep?.to??null,emg_coverage_pct:ep?.coverage_pct??null,emg_gap_ms:ep?.max_gap_ms??null,
        sync_status:sync?.status??'sync_unverified',side_sync_residual_ms:sync?.side_residual_ms??null,front_sync_residual_ms:sync?.front_residual_ms??null,
        release_event:'wrist_target_entry_proxy',actual_errors:null,flags:[...new Set(ff)].join('|'),available};
    });
    flags.push(...cycles.flatMap(c=>c.flags.split('|').filter(Boolean)));
    const warn=[...new Set(flags)],suspect=warn.some(f=>!['protocol_not_validated','mvc_candidates_missing','emg_processing_mismatch','angle_not_validated','angle_validation_failed'].includes(f));
    const state=warn.length?'needs_review':'auto_quality_pass';
    const metrics=['duration_s','AD_mean_uV','UT_mean_uV','AD_candidate_pctMVC','UT_candidate_pctMVC','side_mean_deg','side_max_deg','front_mean_deg','front_max_deg'];
    const summary={...base,cycles:cycles.length,status:state,exploratory_MVC:true,needs_reanalysis:suspect,flags:warn.join('|')};
    for(const k of metrics){const v=cycles.map(r=>r[k]);summary[k]=v.length===2&&v.every(Number.isFinite)?k.includes('_max_')?Math.max(...v):A.mean(v):null;}
    for(const c of cycles){c.trial_status=state;c.trial_flags=summary.flags;}
    return {summary,cycles,sync,segment_events:seg};
  }
  function angleStatus(camera){
    const m=camera?.meta;
    if(m?.angle_calibration?.pass===false||m?.angle_validation_status==='failed')return 'failed';
    const c=m?.angle_calibration;
    if(!c||c.pass!==true||m.angle_validation_status==='not_validated'||!Array.isArray(c.rows))return 'not_validated';
    try{return A.calibration(c.rows).pass?'validated':'failed';}catch{return 'not_validated';}
  }
  function safeZones(meta){
    const z=meta.zones;
    if(!['home','pick','drop'].every(k=>['x','y','r'].every(prop=>Number.isFinite(z?.[k]?.[prop]))))return null;
    return effectiveZones(Object.fromEntries(['home','pick','drop'].map(k=>[k,z[k]])),meta.width,meta.height);
  }
  const pctMVC=(value,ref)=>Number.isFinite(value)&&ref?.value_uV>0?value/ref.value_uV*100:null;
  const joinFlags=(...sets)=>[...new Set(sets.flatMap(x=>Array.isArray(x)?x:(x??'').split('|')).filter(Boolean))].join('|');
  const signatures=['Time (ms)','Chan 1 Raw','Chan 2 Raw','Chan 1Processed','Chan 2Processed'];
  function readEMG(text){
    try{return A.parseEMG(text);}catch(strictError){
      const newline=text.indexOf('\n');
      if(newline<0)throw strictError;
      const first=text.slice(0,newline).replace(/^\uFEFF/,'').trim();
      let meta={};
      const hasPreamble=!first.includes('Time (ms)')||first.startsWith('{');
      if(hasPreamble)try{meta=JSON.parse(first)??{};}catch{}
      const input=A.csv(hasPreamble?text.slice(newline+1):text);
      if(!input.length||!(signatures[0] in input[0])||!signatures.slice(1).some(k=>k in input[0]))throw strictError;
      const counts=new Map(), samples=[];
      let reverse=0,prior=null;
      for(const row of input){
        const [t,...values]=signatures.map(k=>A.num(row[k]));
        if(!Number.isFinite(t))continue;
        counts.set(t,(counts.get(t)??0)+1);
        if(prior!==null&&t<prior)reverse++;
        prior=t;
        if(values.some(Number.isFinite))samples.push([t,...values]);
      }
      const rows=samples.filter(r=>counts.get(r[0])===1).sort((a,b)=>a[0]-b[0]);
      if(!rows.length)throw strictError;
      const start=rows[0][0],end=rows.at(-1)[0],rate=meta.hardwareSettings?.frequency, down=meta.hardwareSettings?.downSampleCount??1;
      const step_ms=Number.isFinite(rate)&&rate>0&&Number.isFinite(down)&&down>=1?1000*down/rate:null;
      return {rows,meta,signature:null,step_ms,explorationOnly:true,format_issue:strictError.message,
        audit:{samples:input.length,start,end,reverse,excluded:input.length-rows.length,clock:start>1e12?'epoch_ms':'relative_ms'}};
    }
  }
  function emgCandidates(e,events){
    // Consecutive samples only. Channel-specific thresholds avoid masking the quieter muscle.
    const dt=e.step_ms??(e.explorationOnly?null:1);
    if(!dt||dt>20)return [];
    const size=Math.ceil(100/dt);
    const anchors=e.explorationOnly?null:eventsFor(e.rows.map(r=>({t:r[0],v:r[4]})),
      (events??[]).map(x=>({...x,t:e.audit.start+x.t})),'emg');
    const ranges=workRanges(anchors,[],e.audit.start,e.audit.end+dt);
    const result=[];
    for(const [channel,i] of [['AD',3],['UT',4]]){
      const series=[];
      let last=-Infinity, head=0,window=[],total=0;
      for(const r of e.rows){
        const t=r[0],v=r[i];
        if(!ranges.some(([from,to])=>t>=from&&t<to))continue;
        if(t-last>dt*1.1||!Number.isFinite(v)){window=[];head=0;total=0;}
        last=t;
        if(!Number.isFinite(v))continue;
        window.push(v);total+=v;
        if(window.length-head>size)total-=window[head++];
        if(window.length-head===size)series.push({t,v:total/size});
      }
      if(!series.length)continue;
      const stride=Math.max(1,Math.ceil(series.length/5000));
      const sample=series.filter((_,j)=>j%stride===0).map(x=>x.v).sort((a,b)=>a-b);
      const background=sample[Math.floor(sample.length*.25)],lower=sample.slice(0,Math.ceil(sample.length/2));
      const cut=background+Math.max(1,Math.abs(background)*.5,6*median(lower.map(x=>Math.abs(x-background))));
      let start=null,end=null;
      for(const {t,v} of [...series,{t:Infinity,v:-Infinity}]){
        if(start!==null&&(v<cut||t-end>dt*1.1)){
          if(end-start+dt>=250)result.push({from:start,to:end+dt,threshold_uV:cut,channel});
          start=null;
        }
        if(v>=cut){start??=t;end=t;}
      }
    }
    // One candidate when independently detected channel intervals overlap.
    const merged=[];
    for(const r of result.sort((x,y)=>x.from-y.from)){
      const last=merged.at(-1);
      if(last&&r.from<last.to){
        last.to=Math.max(last.to,r.to);last.thresholds[r.channel]=r.threshold_uV;
      }else merged.push({from:r.from,to:r.to,thresholds:{[r.channel]:r.threshold_uV}});
    }
    return merged;
  }
  function independentEMG(record,base,refs){
    const e=record?.signal;
    if(!e?.rows.length)return [];
    const dt=e.step_ms??(e.explorationOnly?null:1), end=e.audit.end+(dt??0);
    const describe=(from,to,method,threshold=null)=>{
      const lo=A.lower(e.rows,from), hi=to===e.audit.end&&!dt?e.rows.length:A.lower(e.rows,to);
      const rows=e.rows.slice(lo,hi);
      const maxGap=rows.reduce((max,r,i)=>i===0?max:Math.max(max,r[0]-rows[i-1][0]),0);
      const coverage=dt&&to>from?Math.min(100,100*rows.length/Math.round((to-from)/dt)):null;
      const anomalies=(e.audit.anomalies??[]).filter(x=>x.start<to&&x.end>from);
      const flags=[];
      if(e.explorationOnly)flags.push('emg_format_unverified','emg_quality_low');
      if(!processingCheck(e))flags.push('emg_processing_mismatch','emg_quality_low');
      if((coverage!==null&&coverage<limits.emg_pct)||maxGap>limits.emg_gap_ms||anomalies.some(x=>x.type!=='gap'))flags.push('emg_quality_low');
      const out={...base,source_role:'emg',source_file:record.label??record.meta?.original_filename??record.meta?.raw_name??null,
        interval_method:method,time_basis:e.audit.clock,start_ms:from,end_ms:to,samples:rows.length,expected_sample_ms:dt,
        coverage_pct:coverage,max_adjacent_gap_ms:rows.length>1?maxGap:null,
        missing_samples:dt?Math.max(0,Math.round((to-from)/dt)-rows.length):null,duplicate_groups:anomalies.filter(x=>x.type==='duplicate').length,
        reverse_events:e.explorationOnly?(method==='whole_recording'?e.audit.reverse:null):anomalies.filter(x=>x.type==='reverse').length,
        excluded_samples:method==='whole_recording'?e.audit.excluded:null,AD_threshold_uV:threshold?.AD??null,UT_threshold_uV:threshold?.UT??null,format_detail:e.format_issue??null};
      for(const [i,muscle] of ['AD','UT'].entries()){
        const raw=rows.map(r=>r[1+i]).filter(Number.isFinite), processed=rows.map(r=>r[3+i]).filter(Number.isFinite);
        const clip=raw.length===rows.length&&raw.length?mvcClipping(e,i+1,from,dt?to:Infinity):null;
        const value=A.mean(processed), percent=pctMVC(value,refs?.[muscle]);
        const candidateFlags=refs?.[muscle]?.flags??[];
        Object.assign(out,{
          [muscle+'_raw_n']:raw.length,[muscle+'_processed_n']:processed.length,[muscle+'_raw_mean_uV']:A.mean(raw),
          [muscle+'_raw_mean_abs_uV']:A.mean(raw.map(Math.abs)),[muscle+'_processed_mean_uV']:value,[muscle+'_candidate_pctMVC']:percent,
          [muscle+'_candidate_ref_uV']:refs?.[muscle]?.value_uV??null,[muscle+'_mvc_flags']:candidateFlags.join('|'),
          [muscle+'_clip_positive_pct']:clip?.positive?.pct??null,[muscle+'_clip_negative_pct']:clip?.negative?.pct??null,
          [muscle+'_clip_total_pct']:clip?.total_pct??null
        });
        if(percent>100)flags.push('candidate_pct_above_100');
        if(clip?.total_pct>0)flags.push('emg_adc_clipping','emg_quality_low');
        if(!clip?.established)flags.push('emg_clipping_unverified');
        if(!raw.length||!processed.length)flags.push('missing_data');
      }
      out.flags=joinFlags(flags);
      return out;
    };
    return [describe(e.audit.start,end,'whole_recording'),...emgCandidates(e,record.events).map(c=>describe(c.from,c.to,'emg_moving_mean_threshold',c.thresholds))];
  }
  function independentPose(record,base,role){
    if(!record?.rows.length)return null;
    const rows=record.rows.filter(row=>Number.isFinite(row.t)).sort((a,b)=>a.t-b.t);
    if(!rows.length)return null;
    const start=Math.min(0,rows[0].t),end=Math.max(record.meta.duration_ms||0,rows.at(-1).t+1);
    const scope={...base,source_role:role,source_file:record.label??record.meta.raw_name??null,pose_source:record.poseSource??'live_or_prior',
      angle_type:role==='side'?'forward_elevation_projection':'abduction_projection',time_basis:'source_video_ms'};
    const q=frameQuality(rows,start,end), angle=summaryAngle(rows,start,end), calibration=angleStatus(record);
    const flags=joinFlags(q.flags,q.flags.length?'pose_quality_low':'',!q.valid?'missing_data':'',
      calibration==='failed'?'angle_validation_failed':calibration==='not_validated'?'angle_not_validated':'');
    return {summary:{...scope,interval_method:'whole_recording',start_ms:start,end_ms:end,mean_deg:angle.mean,max_deg:angle.max,
      sample_frames:q.samples,valid_frames:q.valid,valid_pct:q.valid_pct,coverage_pct:q.coverage_pct,valid_hz:q.valid_hz,max_gap_ms:q.max_gap_ms,flags},
      frames:rows.map(r=>({...scope,t_ms:r.t,video_time_ms:r.video_time_ms??null,timestamp_source:r.timestamp_source??null,frame_quality:r.quality,
        angle_deg:r.quality==='valid'?r.angle_deg:null,angle_smoothed_deg:r.quality==='valid'?r.angle_smoothed_deg:null}))};
  }
  const cycleMetrics=['AD_mean_uV','UT_mean_uV','AD_candidate_pctMVC','UT_candidate_pctMVC','side_mean_deg','side_max_deg','front_mean_deg','front_max_deg','duration_s'];
  const durationMetrics=['trial_total_duration_s','cycle_mean_duration_s'];
  const conditionMetrics=[...cycleMetrics,...durationMetrics,
    ...['side','front'].flatMap(role=>['mean_deg','max_deg','valid_pct'].map(k=>role+'_recording_'+k)),
    ...['AD','UT'].flatMap(m=>['recording_raw_mean_uV','recording_raw_mean_abs_uV','recording_processed_mean_uV','recording_candidate_pctMVC',
      'emg_candidate_mean_uV','emg_candidate_pctMVC'].map(k=>m+'_'+k))];
  const identifiers=['participant_id','condition_id','trial_id','trial','attempt','session','date','height_cm','tilt_deg','operation_side'];
  function analyze(group,mvc,proof){
    const result=assessHistoricalTrial(group,mvc,proof), {summary,cycles}=result;
    const base=Object.fromEntries(identifiers.map(k=>[k,summary[k]])), refs=mvc?.participants?.[group.p.subject];
    const pose=['side','front'].map(role=>independentPose(group[role],base,role)).filter(Boolean);
    const emg=independentEMG(group.emg,base,refs);
    const crossSource=['side','front','emg'].map(role=>[role+'_source_file',group[role]?.label??group[role]?.meta?.raw_name??null]);
    for(const c of cycles){
      const [ad,ut]=c.available;
      c.AD_available_mean_uV=ad;c.UT_available_mean_uV=ut;
      // The legacy pilot table retains its exploratory column aliases.
      c.AD_mean_uV=ad;c.UT_mean_uV=ut;
      delete c.available;
      for(const m of ['AD','UT'])c[m+'_candidate_pctMVC']=pctMVC(c[m+'_mean_uV'],refs?.[m]);
      if(c.AD_candidate_pctMVC>100||c.UT_candidate_pctMVC>100)c.mvc_quality_flags=joinFlags(c.mvc_quality_flags,'candidate_pct_above_100');
      Object.assign(c,Object.fromEntries(crossSource),{interval_method:'yolo_wrist_roi',time_basis:'side_video_ms',
        source_role:c.start_emg_ms===null?'side':'side+front+emg'});
    }
    const roiCount=cycles.length, whole=emg[0], candidates=emg.slice(1);
    const flags=joinFlags(summary.flags,group.independentOnly?'source_identity_unresolved':'',
      cycles.some(c=>c.AD_candidate_pctMVC>100||c.UT_candidate_pctMVC>100)?'candidate_pct_above_100':'',pose.map(x=>x.summary.flags).join('|'),emg.map(x=>x.flags).join('|'),
      group.side&&!safeZones(group.side.meta)?'zones_missing':'',
      ['side','front'].some(r=>group[r]&&angleStatus(group[r])==='not_validated')?'angle_not_validated':'',
      /(?:^|\|)(?:front|side)_(?:valid_pct|coverage_pct|valid_hz|max_gap_ms|pose_identity_or_jump)(?:\||$)/.test(summary.flags)?'pose_quality_low':'',
      /(?:^|\|)emg_(?:coverage_low|processing_mismatch|interval_failed|interval_gap_high|time_location_unreliable)(?:\||$)/.test(summary.flags)?'emg_quality_low':'',
      refs?'historical_candidate_MVC':'mvc_candidates_missing',
      !whole||pose.length<2||pose.some(x=>!x.summary.valid_frames)?'missing_data':'');
    Object.assign(summary,Object.fromEntries(crossSource),{flags,analysis_unit:group.independentOnly?'unpaired_recording':'trial',cycles:roiCount,emg_candidate_intervals:candidates.length,
      cycle_segment_method:roiCount?'yolo_wrist_roi':candidates.length?'emg_moving_mean_threshold':'whole_recording_only',
      sync_status:result.sync?.status??'sync_unverified',side_angle_validation:group.side?angleStatus(group.side):null,
      front_angle_validation:group.front?angleStatus(group.front):null,
      mvc_reference_version:mvc?.version??null,mvc_quality_flags:joinFlags(refs?.AD?.flags,refs?.UT?.flags)});
    for(const k of cycleMetrics){
      const values=cycles.map(c=>c[k]).filter(Number.isFinite);
      summary[k]=values.length&&k.includes('_max_')?Math.max(...values):A.mean(values);
      summary[k+'_n_cycles']=values.length;
    }
    // A total or two-cycle mean is defined only for exactly two complete ROI cycles.
    const durations=cycles.map(c=>c.duration_s);
    const durationComplete=roiCount===2&&durations.every(v=>Number.isFinite(v)&&v>0);
    summary.trial_total_duration_s=durationComplete?durations[0]+durations[1]:null;
    summary.cycle_mean_duration_s=durationComplete?summary.trial_total_duration_s/2:null;
    for(const k of durationMetrics)summary[k+'_n_cycles']=durationComplete?2:0;
    for(const role of ['front','side']){
      const x=pose.find(p=>p.summary.source_role===role)?.summary;
      for(const k of ['mean_deg','max_deg','valid_pct'])summary[role+'_recording_'+k]=x?.[k]??null;
    }
    for(const m of ['AD','UT']){
      for(const k of ['raw_mean_uV','raw_mean_abs_uV','processed_mean_uV','candidate_pctMVC'])summary[m+'_recording_'+k]=whole?.[m+'_'+k]??null;
      summary[m+'_emg_candidate_mean_uV']=A.mean(candidates.map(x=>x[m+'_processed_mean_uV']).filter(Number.isFinite));
      summary[m+'_emg_candidate_pctMVC']=pctMVC(summary[m+'_emg_candidate_mean_uV'],refs?.[m]);
    }
    if(roiCount!==2||cycles.some(c=>!Number.isFinite(c.AD_mean_uV)&&!Number.isFinite(c.UT_mean_uV))){
      for(const [i,c] of candidates.entries())cycles.push({...base,cycle:i+1,source_role:'emg',emg_source_file:c.source_file,
        interval_method:c.interval_method,time_basis:c.time_basis,start_emg_ms:c.start_ms,end_emg_ms:c.end_ms,
        AD_mean_uV:null,UT_mean_uV:null,AD_emg_candidate_mean_uV:c.AD_processed_mean_uV,UT_emg_candidate_mean_uV:c.UT_processed_mean_uV,
        AD_emg_candidate_pctMVC:c.AD_candidate_pctMVC,UT_emg_candidate_pctMVC:c.UT_candidate_pctMVC,
        sync_status:summary.sync_status,flags:c.flags});
    }
    for(const c of cycles){c.trial_status=summary.status;c.trial_flags=flags;}
    return {...result,independentEMG:emg.map(x=>({...x,trial_flags:flags})),independentPose:pose.map(x=>({...x.summary,trial_flags:flags})),
      poseFrames:pose.flatMap(x=>x.frames)};
  }
  function aggregate(rows,validated=false,issues=[]){
    const slots=new Map(), groups=new Map();
    for(const row of rows){
      if(row.analysis_unit==='unpaired_recording'||!conditionMetrics.some(k=>Number.isFinite(row[k])))continue;
      const key=[row.participant_id,row.condition_id,row.trial].join('/');
      const slot=slots.get(key)??[];slot.push(row);slots.set(key,slot);
    }
    for(const [key,records] of slots){
      if(new Set(records.map(r=>r.date+'/'+r.session)).size!==1){
        if(!validated)issues.push({scope:key,flags:'ambiguous_trial_scope',detail:'同一預定試次有多個日期／貼片，保留個別試次，不代選條件摘要來源。'});
        continue;
      }
      const eligible=records.filter(r=>!validated||r.status==='auto_quality_pass').sort((a,b)=>a.attempt-b.attempt);
      if(!eligible.length)continue;
      const choice={};
      // Strict uses the earliest passing attempt; exploratory can retain otherwise missing metrics from a retake.
      for(const k of conditionMetrics){
        const row=validated?((cycleMetrics.includes(k)||durationMetrics.includes(k))&&Number.isFinite(eligible[0][k])?eligible[0]:null):eligible.find(r=>Number.isFinite(r[k]));
        if(row)choice[k]=row;
      }
      if(!Object.keys(choice).length)continue;
      const first=eligible[0],id=first.participant_id+'/'+first.condition_id,group=groups.get(id)??{first,choices:[]};
      group.choices.push(choice);groups.set(id,group);
    }
    return [...groups.values()].map(({first,choices})=>{
      const row={participant_id:first.participant_id,condition_id:first.condition_id,height_cm:first.height_cm,tilt_deg:first.tilt_deg,
        n_trials:choices.length,planned_trials:5,analysis_scope:validated?'validated':'all',exploratory_MVC:true,
        flags:joinFlags(choices.flatMap(c=>Object.values(c).map(r=>r.flags).filter(Boolean)).join('|'))};
      for(const k of conditionMetrics){
        const selected=choices.map(c=>c[k]).filter(Boolean);
        row[k]=A.mean(selected.map(r=>r[k]));row[k+'_n_trials']=selected.length;
        row[k+'_attempt_ids']=selected.map(r=>r.trial_id).join('|')||null;
      }
      return row;
    });
  }
  return {version,method,protocol,people,conditions,orders,roles,limits,hand,key,stem,scope,station,valid,next,assigned,parseName,condition,Tracker,smoothed,
    frameQuality,effectiveZones,segments,segmentsInWork,workRanges,eventNames,eventsFor,pulseCandidates,fit,assessedProof,processingCheck,readEMG,analyze,aggregate,conditionMetrics,identifiers,safeZones,summaryAngle,independentEMG,independentPose,joinFlags};
});
