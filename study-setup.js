'use strict';
(()=>{
  const O=HFOps,U=HFStudy,F=HFLite,S=LabStorage,C=U.config,$=id=>document.getElementById(id),id='study048/G02/plan';
  const initial=()=>({kind:'hf-study-plan',study_id:C.study_id,design_version:C.design_version,policies:{},seats:{},assignments:{},checks:{},seating:C.seating_default,seating_history:[]});
  let plan=initial();
  const say=s=>{$('setupStatus').textContent=s;};
  const select=(el,rows)=>el.replaceChildren(...rows.map(([id,label])=>new Option(label,id)));
  const keys=f=>[f.design_version??C.design_version,f.date,f.session_id,f.participant_id,f.condition_id,f.setup_id].join('/');
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(Date.now());
  const rules=$('qualityForm'),seatForm=$('seatForm'),pre=$('preflightForm'),seatMode=$('seatingForm');
  O.diagnosticLink($('operationLog'));
  pre.elements.date.value=date;
  for(const name of ['seatParticipant','preflightParticipant'])select($(name),U.people.map(p=>[p,p+' · '+(U.hand(p)==='left'?'左手／鏡像':'右手')]));
  select($('seatSequence'),[['','請分配'],...U.orders.map((a,i)=>[i+1,'S'+(i+1)+' · '+a.join(' → ')])]);
  select($('preflightCondition'),U.conditions(C.design_version).map(x=>[x.id,[x.id,x.height+' cm',x.tilt+'°'].join(' · ')]));
  for(const p of U.people){
    const label=document.createElement('label'),input=document.createElement('input');
    input.name=p;input.type='checkbox';input.required=true;label.append(input,' '+p+' 可在共同距離完成全配置');$('feasibility').append(label);
  }
  const v=(f,n)=>f.elements[n].value.trim(),num=(f,n)=>f.elements[n].value===''?null:Number(f.elements[n].value);
  const check=(f,n)=>f.elements[n].checked;
  const getPolicy=()=>plan.policies[plan.active_policy];
  const setPre=()=>{
    const participant_id=v(pre,'participant_id'), find=Object.values(plan.checks).filter(f=>f.participant_id===participant_id&&
      f.date===v(pre,'date')&&f.condition_id===v(pre,'condition_id')).at(-1);
    pre.elements.session_id.value=find?.session_id??v(pre,'date').replaceAll('-','')+'-'+participant_id;
    if(find){pre.elements.setup_id.value=find.setup_id;pre.elements.baseline_file.value=find.baseline_file;
      pre.elements.baseline_duration_s.value=find.baseline_duration_s;pre.elements.checked.checked=true;}
    else{pre.elements.baseline_file.value='';pre.elements.baseline_duration_s.value='';pre.elements.checked.checked=false;}
    $('baselineFiles').replaceChildren();
    if(find?.baseline_sha256)S.get('study048/baseline/'+find.baseline_sha256).then(r=>{
      if(r&&v(pre,'baseline_file')===find.baseline_file)$('baselineFiles').replaceChildren(download(r.filename,r.blob));
    }).catch(e=>say(e.message));
  };
  function render(){
    const p=getPolicy(),s=plan.seats[v(seatForm,'participant_id')],scheme=plan.seating??C.seating_default;
    for(const [key,field] of Object.entries({mode:'seating_mode',fixed:'fixed_seat_height_cm',tolerance:'elbow_height_tolerance_cm',rule:'elbow_rule'}))
      seatMode.elements[key].value=scheme[field]??'';
    const modes={pending:'尚未確認，可先量測',fixed:'固定座椅',adjustable:'可調式座椅'};
    $('seatingState').textContent=modes[scheme.seating_mode];
    const delta=U.relative(null,s).elbow_desk_difference_cm;
    $('elbowStatus').textContent=delta===null?'尚未實測肘高。':'肘高相對 75.5 cm 桌面 '+delta+' cm。'+
      (U.elbowOutside({participant_setup:s,seating:scheme})?O.phrase(['SEAT_TOLERANCE']):'');
    $('qualityState').textContent=p?'已鎖定 '+p.version+' · '+p.reach_cm+' cm／截頂 '+p.clipping_limit_pct+'%／至少 '+p.minimum_valid_trials+' 試次':
      '待確認。參考初值 '+C.reach_default_cm+' cm、'+C.proposed.clipping_limit_pct+'%、'+C.proposed.minimum_valid_trials+' 試次。';
    for(const k of ['seat_height_cm','elbow_height_cm','acromion_height_cm','reach_distance_cm','setup_notes'])
      seatForm.elements[k].value=s?.[k]??(k==='reach_distance_cm'?p?.reach_cm??'':'');
    for(const k of ['footrest_used','seat_setup_confirmed'])seatForm.elements[k].checked=!!s?.[k];
    $('seatSequence').value=plan.assignments[v(seatForm,'participant_id')]??'';
    const table=document.createElement('table'),head=table.createTHead().insertRow(),body=table.createTBody();
    for(const label of ['配置','高度／傾角','相對肩峰（cm）','相對肘高（cm）','相對桌面（cm）']){
      const th=document.createElement('th');th.textContent=label;head.append(th);
    }
    for(const c of U.conditions(C.design_version)){
      const h=U.relative(c.height,s),r=body.insertRow();
      for(const val of [c.id,c.height+' cm／'+c.tilt+'°',h.height_relative_shoulder_cm,h.height_relative_elbow_cm,h.height_relative_desk_cm])
        r.insertCell().textContent=val??'待實測';
    }
    $('relativeHeights').replaceChildren(table);
  }
  async function patch(label,fn){
    try{
      await S.update(id,old=>({id,plan:fn(old?.plan??initial())}));
      plan=(await S.get(id)).plan;render();say(label);O.observe({action:'save_study_settings',status:'ok'});
    }catch(e){say(e.message+' 既有量測不受影響，可核對後重試。');O.observe({action:'save_study_settings',status:'warning',error_code:'SAVE_FAILED'});}
  }
  function bind(form,fn){form.onsubmit=async e=>{e.preventDefault();await fn();};}
  bind(seatMode,()=>patch('座椅方案已保存。',state=>{
    const mode=v(seatMode,'mode'),next={...C.seating_default,seating_mode:mode,fixed_seat_height_cm:mode==='fixed'?num(seatMode,'fixed'):null,
      elbow_height_tolerance_cm:mode==='adjustable'?num(seatMode,'tolerance'):null,elbow_rule:mode==='adjustable'?v(seatMode,'rule'):'warn'};
    if(mode!=='pending'&&!U.seating(next))throw Error('請填寫實測固定座高，或核對可調式容許差及規則。');
    return {...state,seating:next,seating_history:[...state.seating_history??[],{before:state.seating??null,after:next,
      reason:v(seatMode,'reason'),at:new Date().toISOString()}]};
  }));
  bind(rules,()=>patch('品質版本已鎖定。',state=>{
    const p={study_id:C.study_id,design_version:C.design_version,version:v(rules,'version'),
      seating:state.seating,rest_rule:v(rules,'rest_rule'),reach_cm:num(rules,'reach_cm'),clipping_limit_pct:num(rules,'clipping_limit_pct'),minimum_valid_trials:num(rules,'minimum_valid_trials'),
      supplemental_pilot_confirmed:check(rules,'supplemental_pilot_confirmed'),feasibility:Object.fromEntries(U.people.map(x=>[x,check(rules,x)])),
      approved_by:v(rules,'approved_by'),approved_at:new Date().toISOString(),reason:v(rules,'reason'),affected_scope:v(rules,'affected_scope')};
    if(!U.policy(p)||!U.seating(p.seating)||state.policies[p.version])throw Error('請完成全部設定；已鎖定版本須以新版本號保存變更。');
    return {...state,policies:{...state.policies,[p.version]:p},active_policy:p.version};
  }));
  bind(seatForm,()=>patch('受測者設定已保存。',state=>{
    const who=v(seatForm,'participant_id'),mode=state.seating?.seating_mode??'pending', s={participant_id:who,
      seating_mode:mode,seat_adjustable:mode==='pending'?null:mode==='adjustable',dominant_hand:U.hand(who),desk_height_cm:C.desk_height_cm,
      ...Object.fromEntries(['seat_height_cm','elbow_height_cm','acromion_height_cm','reach_distance_cm'].map(k=>[k,num(seatForm,k)])),
      footrest_used:check(seatForm,'footrest_used'),seat_setup_confirmed:check(seatForm,'seat_setup_confirmed'),
      setup_timestamp:new Date().toISOString(),setup_notes:v(seatForm,'setup_notes')};
    const assignments={...state.assignments},seq=num(seatForm,'sequence');if(seq)assignments[who]=seq;else delete assignments[who];
    if(!F.assigned(assignments))throw Error('Williams 序列已分配給另一位受測者。');
    if(s.seat_setup_confirmed&&(!U.seat(s,who)||mode==='pending'||mode==='fixed'&&s.seat_height_cm!==state.seating.fixed_seat_height_cm))
      throw Error('若要確認，請填寫實測尺寸並核對座椅方案。可先取消確認並保存部分欄位。');
    if(state.seats[who]){
      const old=state.seats[who];
      if(U.equal({...s,setup_timestamp:old.setup_timestamp},old)&&assignments[who]===state.assignments[who])return state;
      if(!s.setup_notes)throw Error('座高或序列變更須填寫備註，既有錄製仍保留原快照。');
    }
    return {...state,seats:{...state.seats,[who]:s},assignments,seat_history:[...state.seat_history??[],{
      subject:who,previous:state.seats[who]??null,actual:s,previous_sequence:state.assignments[who]??null,sequence:seq,at:s.setup_timestamp}]};
  }));
  const download=(name,data)=>{
    const a=document.createElement('a');a.href=URL.createObjectURL(data);a.download=name;a.textContent='下載 '+name;return a;
  };
  bind(pre,async()=>{
    try{
      const file=pre.elements.baseline.files[0];
      const f={design_version:C.design_version,participant_id:v(pre,'participant_id'),condition_id:v(pre,'condition_id'),date:v(pre,'date'),
        session_id:v(pre,'session_id'),setup_id:v(pre,'setup_id'),checked:check(pre,'checked'),checked_at:new Date().toISOString(),
        baseline_file:v(pre,'baseline_file'),baseline_duration_s:num(pre,'baseline_duration_s'),baseline_evidence:'operator_checked_external'};
      if(file){
        const e=F.readEMG(await file.text());
        if(!F.processingCheck(e))throw Error('所選基線原檔的 FlexVolt 格式或處理設定無法核對。');
        const coverage=100*e.audit.usable/(e.audit.end-e.audit.start+1);
        if(coverage<C.emg.interval_coverage_pct||e.audit.max_timestamp_interval_ms>C.emg.max_adjacent_gap_ms)
          throw Error('基線有缺樣或中斷，請核對記錄。');
        Object.assign(f,{baseline_file:file.name,baseline_duration_s:(e.audit.end-e.audit.start+1)/1000,
          baseline_evidence:'raw_file_verified',baseline_sha256:await S.sha256(file)});
      }
      if(!U.preflight(f,{date:f.date,session:f.session_id,condition:f.condition_id,subject:f.participant_id,setup_id:f.setup_id,design_version:f.design_version}))
        throw Error('請登記可核對的基線檔及至少 10 秒的靜坐時間。');
      if(file){
        const rawId='study048/baseline/'+f.baseline_sha256;
        await S.update(rawId,old=>old??{id:rawId,filename:file.name,blob:file});
        $('baselineFiles').replaceChildren(download(file.name,file));
      }
      await patch('本配置前置紀錄已保存。',state=>({...state,checks:{...state.checks,[keys(f)]:f}}));
    }catch(e){say(e.message);}
  });
  for(const n of ['preflightParticipant','preflightCondition'])$(n).onchange=setPre;
  pre.elements.date.onchange=setPre;
  $('seatParticipant').onchange=render;
  $('exportStudy').onclick=()=>{
    const a=download('HF_Lab_G02_formal_setup.json',new Blob([JSON.stringify(plan,null,2)],{type:'application/json'}));
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  };
  $('importStudy').onchange=async()=>{
    const file=$('importStudy').files[0];if(!file)return;
    try{
      const x=JSON.parse(await file.text());
      if(x.kind!=='hf-study-plan'||x.study_id!==C.study_id||x.design_version!==C.design_version||!F.assigned(x.assignments)||
        !Object.entries(x.policies??{}).every(([k,p])=>k===p.version&&U.policy(p))||
        x.active_policy&&!x.policies?.[x.active_policy]||!Object.entries(x.seats??{}).every(([p,s])=>U.seat(s,p)))
        throw Error('研究設定檔格式、序列或品質規則不符。');
      await patch('共用研究設定已匯入。',state=>{
        const merge=(a,b)=>{
          for(const [k,v] of Object.entries(b??{}))if(a[k]!==undefined&&!U.equal(a[k],v))throw Error('設定與本機衝突：'+k);
          return {...a,...b};
        };
        const assignments=merge(state.assignments,x.assignments);
        if(!F.assigned(assignments))throw Error('Williams 序列重複。');
        return {...state,policies:merge(state.policies,x.policies),seats:merge(state.seats,x.seats),assignments,
          checks:merge(state.checks,x.checks),seating:x.seating??state.seating,seating_history:[...state.seating_history??[],...x.seating_history??[]],
          active_policy:x.active_policy??state.active_policy};
      });setPre();
    }catch(e){say(e.message);}finally{$('importStudy').value='';}
  };
  S.get(id).then(r=>{plan=r?.plan??plan;render();setPre();}).catch(e=>say('讀取本機設定失敗：'+e.message));
})();
