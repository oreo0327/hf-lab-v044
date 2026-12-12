'use strict';
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./study-config.js'),require('./lite-core.js'),require('./analysis.js'),require('./auto.js'),require('./operations481.js'));
  else root.HFFormal=factory(root.HFStudy,root.HFLite,root.HFAnalysis,root.LabAuto,root.HFOps);
})(globalThis,(U,F,A,Auto,O)=>{
  const C=U.config, muscles=['AD','UT'], roles=['side','front','emg'];
  const pct=(v,r)=>Number.isFinite(v)&&r?.value_uV>0?100*v/r.value_uV:null;
  const mean=xs=>A.mean(xs.filter(Number.isFinite));
  const passes=(r,role)=>!!r?.raw?.size&&(!r.meta?.partial)&&(!r.meta?.recording_stopped_for_discomfort)&&
    (role==='emg'?!!r.signal?.rows.length:r.meta?.playable===true);
  const count=(rows,predicate)=>rows.filter(predicate).length;
  function pairMapping(visual,emg,conflict){
    const fail=reason=>({pass:false,reason,visual_events:visual??null,emg_events:emg??null});
    if(conflict)return fail('recording_event_conflict');
    if(!visual||!emg)return fail('sync_events_missing_or_ambiguous');
    const fit=F.fit(visual,emg);
    if(!fit)return fail('slope_out_of_bounds_or_invalid_timestamps');
    const [{t:x0},,{t:x2}]=visual,[{t:y0},,{t:y2}]=emg;
    const pass=fit.residual_ms<=C.sync.max_middle_residual_ms;
    return {...fit,pass,reason:pass?null:'middle_residual_high',intercept:y0-x0*fit.slope,
      source_start_ms:x0,source_end_ms:x2,emg_start_ms:y0,emg_end_ms:y2,visual_events:visual,emg_events:emg};
  }
  function cameraEvents(record){
    if(!record)return null;
    return F.eventsFor(record.rows.filter(x=>x.quality==='valid'&&Number.isFinite(x.t)&&Number.isFinite(x.shrug_metric)&&
      !['video_seek_time','frame_index_fps_estimate'].includes(x.timestamp_source)).map(x=>({t:x.t,v:x.shrug_metric})),record.events??[],'video');
  }
  function emgEvents(record){
    const e=record?.signal;
    if(!e)return null;
    // UT clipping does not by itself invalidate an observable pulse or the AD channel.
    const hints=(record.events??[]).map(m=>({...m,t:e.audit.start+m.t}));
    for(const column of [4,3]){
      const signal=e.rows.filter(r=>Number.isFinite(r[column])).map(r=>({t:r[0],v:r[column]}));
      if(F.eventNames.every(name=>hints.some(h=>h.event===name))){
        const time=F.eventNames.map(name=>hints.findLast(h=>h.event===name).t);
        const match=O.emgOffsetMatch(F.pulseCandidates(signal,'emg'),time);
        if(match)return {...match,channel:column-2};
      }else{
        const result=F.eventsFor(signal,hints,'emg');
        if(result)return {events:result,method:'signal_only',hint_offset_estimate_ms:null,channel:column-2};
      }
    }
    return null;
  }
  function instrument(e){
    try{return F.processingCheck({signature:A.processing(e.meta)});}catch{return false;}
  }
  function signalQuality(e,from,to,channel,policy,anchors){
    if(!e)return {available:null,pass:false,flags:['emg_work_interval_unavailable']};
    const low=A.lower(e.rows,from), high=A.lower(e.rows,to), expected=Math.max(1,Math.ceil(to)-Math.ceil(from));
    const rows=e.rows.slice(low,high), supported=rows.filter(r=>Number.isFinite(r[channel+2]));
    const available=mean(supported.map(r=>r[channel+2]));
    const coverage=Math.min(100,100*supported.length/expected);
    const times=[from,...supported.map(r=>r[0]),to];
    const gap=times.slice(1).reduce((n,t,i)=>Math.max(n,t-times[i]),0);
    const reverse=(e.audit.anomalies??[]).some(a=>a.type==='reverse'&&(a.start<to&&a.end>from||
      anchors.some(t=>t>=a.start&&t<a.end)))||(!e.audit.anomalies&&e.audit.reverse>0);
    const rails=rows.length>0&&rows.every(r=>Number.isFinite(r[channel]))?A.mvcClipping(e,channel,from,to):null;
    const clip=rails?.total_pct??null;
    const flags=[
      !instrument(e)&&'emg_instrument_settings_unverified',
      (!supported.length||coverage<C.emg.interval_coverage_pct)&&'emg_channel_coverage_low',
      gap>C.emg.max_adjacent_gap_ms&&'emg_channel_gap_high',
      reverse&&'emg_time_order_unreliable',
      clip===null&&'emg_adc_clipping_unassessable',
      clip!==null&&policy&&clip>policy.clipping_limit_pct&&'emg_clipping_above_limit',
      !policy&&'quality_policy_unconfirmed'
    ].filter(Boolean);
    return {available,pass:!flags.length,flags,clip,positive:rails?.positive?.pct??null,
      negative:rails?.negative?.pct??null,coverage,gap,samples:supported.length};
  }
  function baseFields(p){
    const design=F.condition(p);
    return {study_id:C.study_id,app_version:p.app_version??null,schema_version:p.schema_version??null,
      design_version:p.design_version??'unconfirmed',experiment_stage:C.designs[p.design_version]?.experiment_stage??'unconfirmed',
      participant_id:p.subject??null,condition_id:p.condition??null,height_cm:p.height_cm??design?.height??null,tilt_deg:p.tilt_deg??design?.tilt??null,session_id:p.session,session:p.session,
      date:p.date,trial_id:F.valid(p)?F.key(p):null,trial:p.trial,attempt:p.attempt,attempt_id:Number.isInteger(p.attempt)?'A'+String(p.attempt).padStart(2,'0'):null,
      recording_id:p.recording_id??p.run_id??null,setup_status_at_capture:p.setup_status_at_capture??null,metadata_revision:p.metadata_revision??0,
      capture_timestamp:p.capture_timestamp??p.created_utc??null,seating_mode:U.seatingMode(p),seat_adjustable:p.participant_setup?.seat_adjustable??null,
      seat_height_cm:p.participant_setup?.seat_height_cm??null,elbow_height_cm:p.participant_setup?.elbow_height_cm??null,
      acromion_height_cm:p.participant_setup?.acromion_height_cm??null,
      setup_id:p.setup_id,operation_side:U.people.includes(p.subject)?F.hand(p.subject):null,quality_policy_version:p.quality_policy_version??null,
      minimum_valid_trials:p.quality_policy?.minimum_valid_trials??null,williams_sequence:p.williams_sequence??null,
      ...U.relative(p.height_cm??design?.height,p.participant_setup)};
  }
  const metricMap={
    AD_pctMVC:['AD_pctMVC','AD_analysis_eligible','AD_ValidTrials'],
    UT_pctMVC:['UT_pctMVC','UT_analysis_eligible','UT_ValidTrials'],
    AD_mean_uV:['AD_quality_pass_mean_uV','AD_analysis_eligible','AD_ValidTrials'],
    UT_mean_uV:['UT_quality_pass_mean_uV','UT_analysis_eligible','UT_ValidTrials'],
    SideAngle:['side_max_angle_deg','side_angle_analysis_eligible','Angle_ValidTrials'],
    PickingTime:['duration_s','time_analysis_eligible','Time_ValidTrials'],
    AD_UT_paired:['duration_s','both_muscles_angle_eligible','Paired_ValidTrials'],
    front_max_angle_deg:['front_max_angle_deg','front_angle_analysis_eligible','Front_ValidTrials']
  };
  function analyze(group,mvc){
    const {p,side,front,emg}=group, base=baseFields(p);
    const snapshots=Object.fromEntries(roles.map(r=>[r,group[r]?.meta]));
    const approved=F.valid(p)&&U.admission(p), applied=approved?p.quality_policy:null;
    const shortRest=['side','emg'].map(r=>snapshots[r]?.rest_before).filter(x=>x?.short&&
      [C.trial_rest_s,C.condition_rest_s].includes(x.target_s)&&Number.isFinite(x.observed_s)&&x.observed_s>=0&&x.observed_s<x.target_s);
    const rest=shortRest[0]??snapshots.side?.rest_before??snapshots.emg?.rest_before;
    const restExcluded=applied?.rest_rule==='exclude'&&shortRest.length>0;
    const allowed=p.design_version===C.design_version&&approved&&!group.independentOnly&&!group.eventConflict&&!restExcluded;
    const compatible=r=>{
      const m=snapshots[r];
      return !!m&&U.identityOK(m,r)&&U.admission(m)&&U.sameSeat(m.participant_setup,p.participant_setup)&&
        U.equal(U.policyFields(m.quality_policy),U.policyFields(p.quality_policy))&&m.williams_sequence===p.williams_sequence;
    };
    const integrity=Object.fromEntries(roles.map(role=>[role,passes(group[role],role)]));
    const sideEvents=cameraEvents(side),frontEvents=cameraEvents(front), e=emg?.signal, emgMatch=emgEvents(emg), eEvents=emgMatch?.events;
    const sm=pairMapping(sideEvents,eEvents,group.eventConflict||group.sideEmgConflict),fm=pairMapping(frontEvents,eEvents,group.eventConflict||group.frontEmgConflict);
    const sync={hint_alignment:emgMatch?{method:emgMatch.method,channel:emgMatch.channel,hint_offset_estimate_ms:emgMatch.hint_offset_estimate_ms,
      hint_residuals_ms:emgMatch.hint_residuals_ms??null}:null,side_emg_sync:sm,front_emg_sync:fm,side_emg_sync_pass:sm.pass,front_emg_sync_pass:fm.pass};
    // Replay might recover poses; timestamps and ROI still belong to the source recording.
    const roi=side?.meta?.roi_snapshot;
    const scopedROI=roi?.schema_version==='roi-2'&&roi.width===side.meta.width&&roi.height===side.meta.height&&
      typeof roi.orientation==='string'&&U.equal(roi.keys,U.roiKeys(side.meta,'side'))&&U.equal(roi.points,side.meta.zones);
    const zones=scopedROI?F.safeZones(side.meta):null;
    const marks=side?.events??[],duration=side?.meta.duration_ms??0;
    const ranges=side?F.workRanges(sideEvents,marks,0,duration):[];
    const middleEvidence=Boolean(sideEvents)||F.eventNames.every(n=>marks.some(m=>m.event===n&&Number.isFinite(m.t)));
    const seg=zones?F.segmentsInWork(side.rows,zones,ranges):[];
    const found=Auto.acceptedCycles(seg);
    const cycleSides=found.map(({start,end})=>ranges.findIndex(([a,b])=>a<=start.t&&b>=end.t));
    const stopped=roles.some(r=>group[r]?.meta?.recording_stopped_for_discomfort===true);
    const segmentPass=Boolean(zones)&&!stopped&&middleEvidence&&ranges.length===2&&found.length===C.cycles_per_trial&&
      cycleSides[0]===0&&cycleSides[1]===1&&!seg.some(s=>s.event==='cycle_aborted');
    const recording_integrity_pass=integrity.side&&integrity.emg;
    const sourceSidePass=allowed&&compatible('side')&&integrity.side;
    const sourceEmgPass=allowed&&compatible('emg')&&integrity.emg;
    const recorded=roles.filter(r=>integrity[r]);
    const refs=mvc?.status==='study_approved_fixed'?mvc.participants?.[p.subject]:null;
    const observations=roles.map(r=>group[r]?.meta?.operator_observation).filter(Boolean);
    const observed=observations.map(U.observation).filter(o=>o.error_observed);
    const observationConflict=new Set(observed.map(o=>[o.drops,o.regrips,o.missed_target].join('/'))).size>1;
    const obs=observationConflict?U.observation():U.observation(observations.find(o=>o.status==='observed')??observations[0]);
    obs.deviations=[...new Set(observations.flatMap(o=>o.deviations??[]))];
    if(stopped)obs.stop_reason='discomfort';
    const cycles=found.map(({cycle,start,end},i)=>{
      const from=start.t,to=end.t,sq=F.frameQuality(side.rows,from,to), sa=F.summaryAngle(side.rows,from,to);
      const timing=sourceSidePass&&!stopped&&middleEvidence&&cycleSides[i]>=0&&!sq.flags.length;
      const inSide=sm.pass&&from>=sm.source_start_ms&&to<=sm.source_end_ms;
      const mapped=inSide?[sm.map(from),sm.map(to)]:null;
      const inFront=mapped&&fm.pass&&mapped[0]>=fm.emg_start_ms&&mapped[1]<=fm.emg_end_ms;
      const frontWindow=inFront?mapped.map(t=>fm.invert(t)):null;
      const fq=frontWindow&&F.frameQuality(front.rows,...frontWindow);
      const fa=frontWindow&&F.summaryAngle(front.rows,...frontWindow);
      const sideOK=timing&&Number.isFinite(sa.max),frontOK=timing&&integrity.front&&compatible('front')&&
        Boolean(fq&&!fq.flags.length&&Number.isFinite(fa?.max));
      const flags=[!approved&&'formal_policy_or_setup_unconfirmed',!zones&&'side_roi_unavailable',
        !middleEvidence&&'work_event_evidence_incomplete',!segmentPass&&'trial_incomplete',
        !integrity.side&&'side_recording_integrity_failed',!integrity.emg&&'emg_recording_integrity_failed',
        !sm.pass&&'side_'+sm.reason,!fm.pass&&'front_'+fm.reason,
        ...sq.flags.map(f=>'side_'+f),...(fq?.flags??[]).map(f=>'front_'+f)].filter(Boolean);
      const row={...base,cycle,cycle_id:'cycle-'+cycle,source_role:'side',interval_method:'yolo_wrist_roi',time_basis:'side_video_ms',start_time_ms:from,end_time_ms:to,start_side_ms:from,end_side_ms:to,
        duration_available_s:(to-from)/1000,duration_s:timing?(to-from)/1000:null,
        start_emg_ms:mapped?.[0]??null,end_emg_ms:mapped?.[1]??null,
        start_front_ms:frontWindow?.[0]??null,end_front_ms:frontWindow?.[1]??null,
        side_available_max_deg:sa.max,side_max_angle_deg:sideOK?sa.max:null,front_max_angle_deg:frontOK?fa.max:null,
        front_available_max_deg:fa?.max??null,side_pose_quality_pass:!sq.flags.length,
        front_pose_quality_pass:!!fq&&!fq.flags.length,side_segment_pass:cycleSides[i]>=0&&middleEvidence,emg_segment_pass:!!mapped,
        recording_integrity_pass,side_emg_sync_pass:sm.pass,front_emg_sync_pass:fm.pass,side_angle_analysis_eligible:sideOK,
        front_angle_analysis_eligible:frontOK,time_analysis_eligible:timing,side_valid_pct:sq.valid_pct,side_valid_hz:sq.valid_hz,
        side_coverage_pct:sq.coverage_pct,side_gap_ms:sq.max_gap_ms,release_event:'wrist_target_entry_proxy',
        mvc_reference_version:mvc?.version??null};
      for(const [j,m] of muscles.entries()){
        const q=mapped?signalQuality(e,...mapped,j+1,applied,sm.reference):signalQuality(null,0,0,j+1);
        const okay=timing&&sourceEmgPass&&!!mapped&&q.pass&&refs?.[m]?.value_uV>0;
        const reasons=[...q.flags,!sourceEmgPass&&'emg_record_or_setup_unqualified',!timing&&'side_interval_unqualified',
          !refs?.[m]&&'mvc_reference_missing'].filter(Boolean);
        const v=okay?pct(q.available,refs[m]):null;
        if(v>100)flags.push(m+'_pctMVC_above_100');
        Object.assign(row,{[m+'_available_mean_uV']:q.available,[m+'_quality_pass_mean_uV']:okay?q.available:null,[m+'_mean_uV']:okay?q.available:null,
          [m+'_pctMVC']:v,[m+'_available_pctMVC']:pct(q.available,refs?.[m]),[m+'_reference_uV']:refs?.[m]?.value_uV??null,
          [m+'_reference_date']:refs?.[m]?.date??null,[m+'_reference_flags']:refs?.[m]?.flags?.join('|')??null,
          [m+'_signal_quality_pass']:q.pass,[m+'_analysis_eligible']:okay,[m+'_angle_pair_eligible']:okay&&sideOK,
          [m+'_exclusion_reason']:okay?null:reasons.join('|'),[m+'_clipping_pct']:q.clip??null,[m+'_clip_positive_pct']:q.positive??null,
          [m+'_clip_negative_pct']:q.negative??null,[m+'_coverage_pct']:q.coverage??null,[m+'_gap_ms']:q.gap??null,[m+'_sample_count']:q.samples??null});
        flags.push(...reasons.map(f=>m+'_'+f));
      }
      row.both_muscles_angle_eligible=row.AD_angle_pair_eligible&&row.UT_angle_pair_eligible;
      row.flags=F.joinFlags(flags);row.quality_flags=row.flags;
      return row;
    });
    const admitted=k=>segmentPass&&cycles.length===C.cycles_per_trial&&cycles.every(c=>c[k]);
    const eligibleCount=k=>count(cycles,c=>c[k]);
    const trial={...base,analysis_unit:group.independentOnly?'unpaired_recording':'trial',cycles:cycles.length,valid_cycles:count(cycles,c=>c.side_segment_pass),
      trial_complete:segmentPass,side_segment_pass:segmentPass,emg_segment_pass:segmentPass&&cycles.every(c=>c.emg_segment_pass),
      recording_integrity_pass,recorded_roles:recorded.join('|'),recorded_trials:recorded.length?1:0,imported_trials:1,
      analyzed_trials:(cycles.length||side?.rows.length||front?.rows.length||e?.rows.length)?1:0,
      side_emg_sync_pass:sm.pass,front_emg_sync_pass:fm.pass,side_emg_sync_reason:sm.reason,front_emg_sync_reason:fm.reason,
      side_pose_quality_pass:admitted('side_pose_quality_pass'),front_pose_quality_pass:admitted('front_pose_quality_pass'),
      AD_signal_quality_pass:admitted('AD_signal_quality_pass'),UT_signal_quality_pass:admitted('UT_signal_quality_pass'),
      AD_angle_pair_eligible:admitted('AD_angle_pair_eligible'),UT_angle_pair_eligible:admitted('UT_angle_pair_eligible'),
      AD_valid_cycles:eligibleCount('AD_analysis_eligible'),UT_valid_cycles:eligibleCount('UT_analysis_eligible'),
      angle_valid_cycles:eligibleCount('side_angle_analysis_eligible'),time_valid_cycles:eligibleCount('time_analysis_eligible'),
      cycle_mean_duration_s:admitted('time_analysis_eligible')?mean(cycles.map(c=>c.duration_s)):null,
      trial_total_duration_s:admitted('time_analysis_eligible')?cycles.reduce((s,c)=>s+c.duration_s,0):null,
      ...obs,rest_before_s:rest?.observed_s??null,rest_target_s:rest?.target_s??null,rest_rule:applied?.rest_rule??null,rest_excluded:restExcluded,
      AD_emg_recording_mean_uV:e?mean(e.rows.map(r=>r[3])):null,
      UT_emg_recording_mean_uV:e?mean(e.rows.map(r=>r[4])):null};
    for(const [metric,[field,gate]] of Object.entries(metricMap)){
      trial[gate]=admitted(gate);
      const values=cycles.map(c=>c[field]);
      trial[metric]=trial[gate]?metric==='SideAngle'||metric==='front_max_angle_deg'?Math.max(...values):mean(values):null;
    }
    for(const m of muscles){
      trial[m+'_trial_mean_pctMVC']=trial[m+'_pctMVC'];
      trial[m+'_available_mean_uV']=mean(cycles.map(c=>c[m+'_available_mean_uV']));
      trial[m+'_available_pctMVC']=pct(trial[m+'_available_mean_uV'],refs?.[m]);
      trial[m+'_exclusion_reason']=trial[m+'_analysis_eligible']?null:F.joinFlags(cycles.map(c=>c[m+'_exclusion_reason']).filter(Boolean).join('|'),!segmentPass?'trial_incomplete':'');
      trial[m+'_quality_pass_mean_uV']=trial[m+'_mean_uV'];
    }
    trial.side_trial_max_deg=trial.SideAngle;
    trial.status=Object.values(metricMap).some(([,gate])=>trial[gate])?'formal_metric_available':'available_only';
    trial.flags=F.joinFlags(cycles.map(c=>c.flags).join('|'),observationConflict?'operator_observation_conflict':'',stopped?'stopped_for_discomfort':'',shortRest.length?'rest_below_protocol_reminder':'',restExcluded?'rest_excluded_by_locked_policy':'',!approved?'formal_policy_or_setup_unconfirmed':'',
      !zones?'zones_missing':'',!segmentPass?'incomplete_cycles':'',!sm.pass?'side_'+sm.reason:'',!fm.pass?'front_'+fm.reason:'',
      ...roles.map(r=>!group[r]?r+'_missing':!integrity[r]?r+'_recording_integrity_failed':approved&&!compatible(r)?r+'_setup_policy_mismatch':''));
    trial.formal_analysis_eligible=trial.status==='formal_metric_available';
    trial.analysis_exclusion_reason=trial.formal_analysis_eligible?null:F.joinFlags(O.pendingSetup(p),p.protocol_deviation?'protocol_deviation':'',trial.flags);
    trial.data_state=trial.formal_analysis_eligible?'formal_eligible':!F.valid(p)?'pending_metadata':!emg?.raw?'pending_import':approved?'quality_failed':'exploratory_only';
    trial.side_sync_residual_ms=sm.residual_ms??null;trial.front_sync_residual_ms=fm.residual_ms??null;
    trial.sync_residual_limit_ms=C.sync.max_middle_residual_ms;
    const cycleStat=(key,fn)=>{const xs=cycles.map(c=>c[key]).filter(Number.isFinite);return xs.length?fn(...xs):null;};
    trial.minimum_side_valid_pct=cycleStat('side_valid_pct',Math.min);
    trial.minimum_side_valid_hz=cycleStat('side_valid_hz',Math.min);
    trial.minimum_AD_coverage_pct=cycleStat('AD_coverage_pct',Math.min);
    trial.minimum_UT_coverage_pct=cycleStat('UT_coverage_pct',Math.min);
    trial.maximum_AD_clipping_pct=cycleStat('AD_clipping_pct',Math.max);
    trial.maximum_UT_clipping_pct=cycleStat('UT_clipping_pct',Math.max);
    trial.clipping_limit_pct=p.quality_policy?.clipping_limit_pct??null;
    trial.affected_metrics=Object.entries(metricMap).filter(([key,[,gate]])=>!trial[gate]).map(([key])=>key).join('|');
    trial.usable_metrics=Object.entries(metricMap).filter(([key,[,gate]])=>trial[gate]).map(([key])=>key).join('|');
    trial.needs_reanalysis=U.people.includes(p.subject)&&(!!side?.raw&&(!segmentPass||!trial.side_pose_quality_pass||!sm.pass)||
      !!front?.raw&&!fm.pass);
    const independents=['side','front'].map(r=>F.independentPose(group[r],base,r)).filter(Boolean);
    const independentEMG=F.independentEMG(emg,base,refs).map(renameAvailableMVC);
    return {summary:trial,cycles,sync,segment_events:seg,independentEMG,independentPose:independents.map(x=>x.summary),
      poseFrames:independents.flatMap(x=>x.frames),participantSetup:p.participant_setup??null,policy:applied,
      timeline:allowed&&segmentPass&&sm.pass&&sourceEmgPass&&sourceSidePass?{group,cycles,sm,fm,refs}:null};
  }
  function renameAvailableMVC(row){
    return Object.fromEntries(Object.entries(row).map(([k,v])=>[k.replace('_candidate_pctMVC','_available_pctMVC')
      .replace('_candidate_ref_uV','_reference_uV'),k==='flags'?v.replaceAll('candidate_pct_above_100','pctMVC_above_100'):v]));
  }
  function* series(result){
    const work=result.timeline;
    if(!work||!work.cycles.some(c=>c.AD_angle_pair_eligible||c.UT_angle_pair_eligible))return;
    const {group,cycles,sm,fm,refs}=work;
    const {p,emg,side,front}=group, base=baseFields(p),e=emg.signal;
    for(const role of ['emg','side','front']){
      const r=group[role], map=role==='side'?sm:fm;
      if(!r||role==='front'&&(!fm.pass||!cycles.some(c=>c.front_angle_analysis_eligible)))continue;
      for(const sample of role==='emg'?e.rows:r.rows){
        const original=role==='emg'?sample[0]:sample.t;
        if(!Number.isFinite(original)||role!=='emg'&&(original<map.source_start_ms||original>map.source_end_ms))continue;
        const t=role==='emg'?original:map.map(original);
        if(t<sm.emg_start_ms||t>sm.emg_end_ms)continue;
        const cycle=cycles.find(c=>t>=c.start_emg_ms&&t<c.end_emg_ms);
        yield {...base,device_role:role,original_time_ms:original,mapped_time_ms:t,cycle_id:cycle?.cycle_id??null,in_work_interval:!!cycle,
          AD_processed_uV:role==='emg'?sample[3]:null,UT_processed_uV:role==='emg'?sample[4]:null,
          AD_pctMVC:role==='emg'&&cycle?.AD_angle_pair_eligible?pct(sample[3],refs?.AD):null,
          UT_pctMVC:role==='emg'&&cycle?.UT_angle_pair_eligible?pct(sample[4],refs?.UT):null,
          side_angle_deg:role==='side'&&sample.quality==='valid'?sample.angle_deg:null,
          front_angle_deg:role==='front'&&sample.quality==='valid'?sample.angle_deg:null,
          AD_pair_eligible:cycle?.AD_angle_pair_eligible??false,UT_pair_eligible:cycle?.UT_angle_pair_eligible??false,
          quality_flags:F.joinFlags(cycle?.flags,role!=='emg'&&sample.quality!=='valid'?sample.quality:'')};
      }
    }
  }
  return {analyze,series,pairMapping,signalQuality,baseFields,metricMap,renameAvailableMVC};
});
