'use strict';
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.HFStudy=factory();
})(globalThis,()=>{
  const heights=[75.5,96.8,118.1];
  const config={
    study_id:'G02',app_version:'0.4.8.1',schema_version:'hf-study-1',design_version:'formal-v2',
    desk_height_cm:75.5,heights_cm:heights,tilts_deg:[0,30],
    designs:{
      'pilot-v1':{experiment_stage:'pilot',heights_cm:[75.5,86,96.8]},
      'pilot-v2':{experiment_stage:'pilot',heights_cm:heights},
      'formal-v2':{experiment_stage:'formal',heights_cm:heights}
    },
    participant_count:6,left_hand_participants:['P6'],trials_per_condition:5,cycles_per_trial:2,trial_rest_s:15,condition_rest_s:120,baseline_duration_s:10,
    reach_default_cm:42.6,layer_spacing_cm:21.3,first_sequence:[1,2,6,3,5,4],
    pose:{valid_pct:80,coverage_pct:90,valid_hz:10,max_gap_ms:250},
    emg:{interval_coverage_pct:95,max_adjacent_gap_ms:20,sample_rate_hz:1000,rms_window_ms:30,offset_uV:5,mvc_window_samples:500,mvc_contractions:3},
    sync:{min_slope:.90,max_slope:1.10,max_middle_residual_ms:100},
    seating_default:{seating_mode:'pending',desk_height_cm:75.5,fixed_seat_height_cm:null,elbow_height_tolerance_cm:null,
      reach_distance_cm:null,elbow_rule:'warn'},
    proposed:{clipping_limit_pct:5,minimum_valid_trials:3,elbow_height_tolerance_cm:1},
    report:{primary_time:'cycle_mean_duration_s',minimum_complete_subjects:3,alpha:.05}
  };
  const freeze=obj=>{Object.values(obj).filter(x=>x&&typeof x==='object').forEach(freeze);return Object.freeze(obj);};
  freeze(config);
  const people=Array.from({length:config.participant_count},(_,i)=>'P'+(i+1));
  const hand=id=>config.left_hand_participants.includes(id)?'left':'right';
  const conditions=version=>(config.designs[version]?.heights_cm??[]).flatMap((height,i)=>
    config.tilts_deg.map((tilt,j)=>({id:'C'+(i*config.tilts_deg.length+j+1),height,tilt})));
  const orders=people.map((_,i)=>config.first_sequence.map(c=>'C'+((c+i-1)%people.length+1)));
  const text=x=>typeof x==='string'&&x.trim().length>0;
  const time=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
  const within=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
  const code=x=>typeof x==='string'&&/^[\w-]{1,40}$/.test(x);
  function policy(p){
    return p?.study_id===config.study_id&&p.design_version===config.design_version&&code(p.version)&&
      within(p.reach_cm,1,200)&&within(p.clipping_limit_pct,0,100)&&Number.isInteger(p.minimum_valid_trials)&&
      within(p.minimum_valid_trials,1,config.trials_per_condition)&&[undefined,'warn','exclude'].includes(p.rest_rule)&&p.supplemental_pilot_confirmed===true&&
      people.every(id=>p.feasibility?.[id]===true)&&text(p.approved_by)&&time(p.approved_at)&&text(p.reason)&&text(p.affected_scope);
  }
  const seatingMode=p=>p?.participant_setup?.seating_mode??p?.seating?.seating_mode??
    (p?.app_version==='0.4.8'&&p.participant_setup?.seat_setup_confirmed?'adjustable':'pending');
  function seating(s){
    return s?.seating_mode==='fixed'?within(s.fixed_seat_height_cm,1,180):s?.seating_mode==='adjustable'&&
      (s.elbow_height_tolerance_cm===null||within(s.elbow_height_tolerance_cm,0,30))&&
      (s.elbow_rule==='warn'||s.elbow_rule==='exclude'&&Number.isFinite(s.elbow_height_tolerance_cm));
  }
  function elbowOutside(p){
    const q=p.quality_policy?.seating??p.seating,s=p.participant_setup;
    return seatingMode(p)==='adjustable'&&Number.isFinite(q?.elbow_height_tolerance_cm)&&Number.isFinite(s?.elbow_height_cm)&&
      Math.abs(relative(null,s).elbow_desk_difference_cm)>q.elbow_height_tolerance_cm;
  }
  function seat(s,subject,approved){
    return s?.participant_id===subject&&people.includes(subject)&&s.dominant_hand===hand(subject)&&
      s.desk_height_cm===config.desk_height_cm&&within(s.seat_height_cm,1,180)&&within(s.elbow_height_cm,1,230)&&
      within(s.acromion_height_cm,1,250)&&s.acromion_height_cm>s.elbow_height_cm&&within(s.reach_distance_cm,1,200)&&
      (!approved||s.reach_distance_cm===approved.reach_cm)&&typeof s.footrest_used==='boolean'&&s.seat_setup_confirmed===true&&time(s.setup_timestamp);
  }
  function relative(height,s){
    const delta=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?Math.round((a-b)*1000)/1000:null;
    return {elbow_desk_difference_cm:delta(s?.elbow_height_cm,config.desk_height_cm),height_relative_desk_cm:delta(height,config.desk_height_cm),
      height_relative_elbow_cm:delta(height,s?.elbow_height_cm),height_relative_shoulder_cm:delta(height,s?.acromion_height_cm)};
  }
  function preflight(f,p){
    return !!f&&f.design_version===p.design_version&&f.session_id===p.session&&f.participant_id===p.subject&&f.condition_id===p.condition&&
      f.date===p.date&&f.setup_id===p.setup_id&&f.checked===true&&time(f.checked_at)&&text(f.baseline_file)&&
      Number.isFinite(f.baseline_duration_s)&&f.baseline_duration_s>=config.baseline_duration_s;
  }
  function metadata(p,role,now){
    const condition=conditions(p.design_version).find(c=>c.id===p.condition);
    return {study_id:config.study_id,app_version:config.app_version,schema_version:config.schema_version,
      design_version:config.designs[p.design_version]?p.design_version:null,experiment_stage:config.designs[p.design_version]?.experiment_stage??null,condition_id:p.condition||null,
      height_cm:condition?.height??null,tilt_deg:condition?.tilt??null,participant_id:p.subject||null,session_id:p.session||null,
      trial_id:Number.isInteger(p.trial)&&p.trial>0?'R'+String(p.trial).padStart(2,'0'):null,
      attempt_id:Number.isInteger(p.attempt)&&p.attempt>0?'A'+String(p.attempt).padStart(2,'0'):null,
      device_role:role,setup_id:p.setup_id||null,created_utc:now};
  }
  function identityOK(p,role){
    try{
      const m=metadata(p,role,p.created_utc);
      return time(p.created_utc)&&['0.4.8',config.app_version].includes(p.app_version)&&
        Object.entries(m).every(([k,v])=>k==='app_version'||p[k]===v);
    }catch{return false;}
  }
  function admission(p){
    const q=p.quality_policy,s=p.participant_setup,mode=seatingMode(p),legacy=p.app_version==='0.4.8'&&!q?.seating;
    const capture=p.capture_timestamp??p.created_utc;
    if(p.protocol_deviation||!policy(q)||(time(capture)&&Date.parse(q.approved_at)>Date.parse(capture)))return false;
    if(!legacy&&(!seating(q.seating)||mode!==q.seating.seating_mode||s?.seating_mode!==mode||
        (mode==='fixed'&&s.seat_height_cm!==q.seating.fixed_seat_height_cm)||
        (q.seating.elbow_rule==='exclude'&&elbowOutside(p))))return false;
    return seat(s,p.subject,q)&&preflight(p.preflight,p)&&p.preflight?.baseline_file_confirmed!==false&&
      p.quality_policy.version===p.quality_policy_version&&Number.isInteger(p.williams_sequence)&&within(p.williams_sequence,1,orders.length);
  }
  const roiKeys=(p,role)=>{const base=[p.design_version,p.session,p.subject,role,p.setup_id].join('/');
    return {home:base+'/home',drop:base+'/drop',pick:base+'/'+p.condition+'/pick'};};
  function roiSnapshot(p,role,bank,width,height,orientation){
    const refs=roiKeys(p,role), back={};
    for(const [k,v] of Object.entries(refs)){
      const r=bank[v];
      if(r?.width===width&&r.height===height&&r.orientation===orientation)back[k]=r.point;
    }
    return back;
  }
  const sort=x=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])])):x;
  const equal=(a,b)=>JSON.stringify(sort(a))===JSON.stringify(sort(b));
  const sameSeat=(a,b)=>['participant_id','dominant_hand','desk_height_cm','seating_mode','seat_height_cm','elbow_height_cm','acromion_height_cm','reach_distance_cm','footrest_used','seat_setup_confirmed']
    .every(k=>equal(a?.[k]??null,b?.[k]??null));
  const policyFields=p=>p?{study_id:p.study_id,design_version:p.design_version,version:p.version,reach_cm:p.reach_cm,clipping_limit_pct:p.clipping_limit_pct,
    minimum_valid_trials:p.minimum_valid_trials,supplemental_pilot_confirmed:p.supplemental_pilot_confirmed,feasibility:p.feasibility,
    approved_by:p.approved_by,approved_at:p.approved_at,reason:p.reason,affected_scope:p.affected_scope,seating:p.seating??null,rest_rule:p.rest_rule??'warn'}:null;
  function observation(o){
    const fields=['drops','regrips','missed_target'];
    const observed=o?.status==='observed'&&fields.every(k=>Number.isInteger(o[k])&&within(o[k],0,999));
    return {error_observed:observed,error_count:observed?fields.reduce((sum,k)=>sum+o[k],0):null,
      ...Object.fromEntries(fields.map(k=>[k,observed?o[k]:null])),deviations:Array.isArray(o?.deviations)?o.deviations:[],
      stop_reason:text(o?.stop_reason)?o.stop_reason.trim():null,notes:text(o?.notes)?o.notes.trim():null};
  }
  return {config,people,hand,conditions,orders,policy,seat,relative,preflight,metadata,identityOK,admission,seating,seatingMode,elbowOutside,sameSeat,roiKeys,roiSnapshot,equal,policyFields,observation};
});
