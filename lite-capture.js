'use strict';
(()=>{
  const O=HFOps,U=HFStudy,C=U.config,F=HFLite,S=LabStorage,$=id=>document.getElementById(id), role=new URLSearchParams(location.search).get('view'), emg=role==='emg';
  if(!F.roles.includes(role)){location.replace('index.html');return;}
  const video=$('preview'),canvas=$('skeleton'),cx=canvas.getContext('2d');
  const say=(id,text,kind='')=>{const el=$(id);el.textContent=text;el.className=kind;};
  const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d;}catch{return d;}};
  const keep=(k,d)=>{try{localStorage.setItem(k,JSON.stringify(d));}catch{}};
  const fill=(id,rows)=>$(id).replaceChildren(...rows.map(([v,l])=>new Option(l,v)));
  const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const json=(name,data)=>({name,data:new Blob([JSON.stringify(data,null,2)],{type:'application/json'})});
  const csv=(name,data,cols)=>({name,data:new Blob([HFAnalysis.toCSV(data,cols)],{type:'text/csv;charset=utf-8'})});
  const frameColumns=['t','participant_id','condition_id','trial_id','attempt_id','view','frame_index','unix_time_ms','wall_observed_ms','monotonic_time_ms',
    'source_media_time_ms','video_time_ms','timestamp_source','operation_side','inference_ms','shoulder_x','shoulder_y','shoulder_c','elbow_x','elbow_y','elbow_c',
    'hip_x','hip_y','hip_c','wrist_x','wrist_y','wrist_c','angle_deg','angle_online_smooth_deg','angle_smoothed_deg','valid_frame','quality','shrug_metric'];
  const eventColumns=['event','t','unix_time_ms','monotonic_time_ms','wall_observed_ms','video_time_ms','source','manually_verified'];
  const edit=['subject','condition','trial','attempt','date','session','station','series','importPlan','designVersion'];
  let p,plan,assignments=read('hf047:assignments',{}),profiles=read('hf047:profiles',{}),zones=read('hf048:roi',{});
  let stream,engine,loading=false,opening=false,active,starting=false,stopping=false,last,pending,lastPose=null;
  let roster=[],timer=null,baselineTimer=null,baselineState=read('hf481:baseline-timers',{}),zoneMode,previewTrack=new F.Tracker(),lastFrame=0,lastMedia=null,rates=[],nextPose=0,wake;
  let pickedEMG=null,readSerial=0, lastCallback=0, lastResult=null, poseErrors=0;
  const status=(s,k)=>say('captureStatus',s,k);
  const busy=()=>!!active||starting||stopping;
  const atRisk=()=>last&&!last.saved&&!last.confirmed;
  const idFor=(cfg,r=role)=>F.valid(cfg)?'lite/'+F.scope(cfg)+'/'+r:null;
  const planId='study048/G02/plan';
  const orientation=()=>screen.orientation?.type??(matchMedia('(orientation: landscape)').matches?'landscape':'portrait');
  const activeZones=()=>U.roiSnapshot(p,role,zones,video.videoWidth,video.videoHeight,orientation());
  const isFormal=()=>p?.design_version===C.design_version;
  const order=subject=>isFormal()?plan?.assignments?.[subject]:assignments[subject];
  function snapshot(cfg){
    const quality=plan?.policies?.[plan.active_policy];
    const key=O.baselineKey(cfg);
    const preflight=O.baselineScoped(cfg)?baselineState[key]?.record??plan?.checks?.[key]:null;
    const seating=plan?.seating??C.seating_default,seat=plan?.seats?.[cfg.subject];
    return {...cfg,seating,participant_setup:seat?.seating_mode===seating.seating_mode?seat??null:null,quality_policy:isFormal()?quality??null:null,
      quality_policy_version:isFormal()?quality?.version??null:null,williams_sequence:order(cfg.subject)??null,preflight:preflight??null};
  }
  const log=(action,code=null,recording_id=active?.uuid??last?.record.meta.recording_id)=>O.observe({action,status:code?'warning':'ok',error_code:code,
    recording_id,participant_id:p?.subject,condition_id:p?.condition,trial_id:Number.isInteger(p?.trial)?'R'+p.trial:null,
    attempt_id:Number.isInteger(p?.attempt)?'A'+p.attempt:null,device_role:role});
  const track=()=>stream?.getVideoTracks()[0];
  const visibleCamera=()=>track()?.readyState==='live'&&!track().muted&&video.readyState>=2&&performance.now()-lastFrame<2200;
  const liveID=()=>idFor(p);
  const existing=()=>!!liveID()&&roster.some(x=>x.id===liveID()||idFor(x.meta)===liveID());
  const selected=()=>({subject:$('subject').value,condition:$('condition').value,trial:$('trial').value?+$('trial').value:null,attempt:$('attempt').value?+$('attempt').value:null,
    date:$('date').value,session:$('session').value.trim(),setup_id:$('station').value.trim(),design_version:$('designVersion').value});
  function layout(cfg){
    const version=C.designs[cfg.design_version]?cfg.design_version:'';
    $('designVersion').value=version;
    fill('condition',[['','尚未選擇'],...U.conditions(version).map(c=>[c.id,c.id+' · '+c.height+' cm／'+c.tilt+'°'])]);
    for(const field of ['subject','condition','trial','attempt','date','session'])$(field).value=cfg[field]??'';
    $('station').value=cfg.setup_id??'';p=selected();$('series').value=order(cfg.subject)??'';
    keep('hf481:last-'+role,p);
    $('fileName').textContent=F.valid(p)?F.stem(p,role)+(emg?'.txt':''):'未分配 · 開始後建立唯一暫存檔名';
    const s=order(p.subject);
    $('seriesHint').textContent=(!p.subject?'操作手待確認':F.hand(p.subject)==='left'?'左手 · 側面鏡像':'右手')+' · '+(s?'S'+s+' · '+F.orders[s-1].join(' → '):'尚未分配 Williams 序列');
    const z=activeZones(),relative=U.relative(F.condition(p)?.height,plan?.seats?.[p.subject]);
    const next=F.orders[s-1]?.[F.orders[s-1].indexOf(p.condition)+1];
    $('studyState').textContent=(isFormal()?'正式實驗 · formal-v2':p.design_version?'前測 · '+p.design_version:'實驗版本待確認')+' · '+
      ({fixed:'固定座椅',adjustable:'可調式座椅',pending:'座椅尚未確認'}[U.seatingMode(snapshot(p))])+' · '+
      (relative.height_relative_shoulder_cm===null?'肩峰高待實測':'相對肩峰 '+relative.height_relative_shoulder_cm+' cm')+
      ' · 下一配置 '+(next??'—');
    $('zoneStatus').textContent=Object.keys(z).length?Object.keys(z).map(k=>({home:'起點',pick:'取料區',drop:'目標盒'})[k]).join('、')+'已設定':'未設定本配置與機位的操作區';
    renderBaseline();stats();controls();
  }
  function restBefore(cfg,wall=Date.now()){
    const previous=roster.filter(x=>x.meta.design_version===cfg.design_version&&x.meta.session===cfg.session&&x.meta.subject===cfg.subject&&x.meta.date===cfg.date&&
      Number.isFinite(x.meta.stop?.wall_observed_ms)&&x.meta.stop.wall_observed_ms<=wall).sort((a,b)=>b.meta.stop.wall_observed_ms-a.meta.stop.wall_observed_ms)[0];
    if(!F.valid(cfg)||!previous)return null;
    const different=previous.meta.condition!==cfg.condition;
    const target=different?C.condition_rest_s:C.trial_rest_s, seconds=(wall-previous.meta.stop.wall_observed_ms)/1000;
    return {previous_trial_id:F.key(previous.meta),target_s:target,observed_s:seconds,short:seconds<target,
      type:different?'between_conditions':'between_attempts',clock:'device_wall_observed'};
  }
  function stats(){
    const sameRun=m=>m.subject===p.subject&&m.session===p.session&&m.date===p.date&&m.design_version===p.design_version;
    const current=roster.filter(r=>sameRun(r.meta)&&F.valid(r.meta));
    const completed=last&&!last.saved&&sameRun(last.record.meta)&&F.valid(last.record.meta)?[...current,last.record]:current;
    const trials=list=>new Set(list.map(r=>r.meta.condition+'/'+r.meta.trial)).size;
    const pending=roster.filter(r=>!F.valid(r.meta)).length;
    const recorded=emg?completed.filter(r=>r.meta.start):completed.filter(r=>r.meta.raw_name);
    $('stats').textContent='此裝置 · '+(emg?'已計時':'已錄影')+' '+trials(recorded)+' 試次 · 本機已保存 '+trials(current)+' 試次'+
      (emg?' · 已匯入 FlexVolt '+trials(current.filter(r=>r.meta.raw_emg_present))+' 試次':'')+
      ' · 待補登 '+pending+' 筆。正式合格及分項有效數見分析頁。';
  }
  function hint(id,message){if($(id).textContent!==message)$(id).textContent=message;}
  const operation=()=>O.assess(snapshot(p),{busy:busy(),atRisk:atRisk(),duplicate:existing(),role,opening,camera:visibleCamera(),
    mediaRecorder:!!window.MediaRecorder,roi:!!F.effectiveZones(activeZones(),video.videoWidth,video.videoHeight),model:!!engine});
  function controls(){
    const lock=busy()||!!atRisk();
    for(const id of edit)$(id).disabled=lock;
    if(isFormal())$('series').disabled=true;
    const check=operation();
    $('start').disabled=!(emg?check.emg_timer_allowed:check.recording_allowed);
    hint('startHelp',O.phrase(check.hard_blockers));
    hint('setupWarnings',O.phrase(check.setup_warnings));
    $('stop').disabled=!active||stopping;
    $('previewStop').disabled=!active||stopping;$('previewStop').hidden=emg||!active;$('retryModel').disabled=loading||!!engine||emg||!stream;
    $('next').disabled=lock||!F.valid(p)||!existing()&&!last?.confirmed;
    $('retake').disabled=lock;$('camera').disabled=opening||busy()||visibleCamera();$('reopen').disabled=opening||busy()||!stream;
    $('loadHistory').disabled=lock||!$('history').value;$('copy').disabled=!F.valid(p);$('signal').disabled=!$('emgInput').files[0];
    const nextSync=F.eventNames.find(n=>!active?.events.some(e=>e.event===n));
    for(const b of document.querySelectorAll('[data-sync]'))b.disabled=!active||stopping||b.dataset.sync!==nextSync;
    hint('syncHelp',!active?'開始量測後可記錄前、中、後事件。':nextSync?'下一事件：'+({sync_pre:'前同步',sync_check:'中段同步',sync_post:'後同步'}[nextSync])+'。可隨時停止並保存已記錄事件。':'三個網頁事件已記錄。實際同步由訊號比對判定。');
    for(const b of document.querySelectorAll('[data-zone]'))b.disabled=lock||!visibleCamera();
    $('stopDiscomfort').disabled=!active||stopping;
    $('saveObservation').disabled=lock||!last?.saved;
    $('emgSaveOnly').disabled=lock||!pickedEMG;
    $('registerBaseline').disabled=lock;$('baseline').disabled=lock;
    hint('recordHelp',lock?O.phrase([busy()?'BUSY':'UNSAVED']):!F.valid(p)?'暫存量測可保存，補登身分後才可使用下一試次。':!existing()?'保存本試次後可使用下一試次。':'可前往下一試次或另建重測。');
    hint('fileHelp',!last?'先完成量測，或選擇歷史紀錄以重新下載。':last.preparing?'正在建立 ZIP，可下載個別原始檔。':last.saved?'已寫入網站儲存空間。'+(last.raw&&$('share').hidden?' 此瀏覽器無原始檔分享功能，可直接下載。':''):'請保留本頁，直到重試保存或核對完整 ZIP。');
  }
  async function refresh(){
    const ids=(await S.list()).filter(id=>id.startsWith('lite/')&&id.endsWith('/'+role));
    const records=await Promise.all(ids.map(id=>S.get(id)));roster=records.filter(Boolean).map(({id,name,meta,revisions})=>{
      try{return {id,name,meta:O.effective(meta,revisions)};}catch{return {id,name,meta};}
    });
    const old=$('history').value;
    fill('history',[['','選擇已保存紀錄'],...roster.sort((a,b)=>b.meta.created_utc.localeCompare(a.meta.created_utc)).slice(0,100)
      .map(r=>[r.id,r.meta.date+' · '+r.name+(r.meta.partial?' · 不完整':emg&&!r.meta.raw_emg_present?' · 待匯入':'')])]);
    if(roster.some(r=>r.id===old))$('history').value=old;
    const rest=F.valid(p)&&!busy()&&!timer&&!existing()?restBefore(p):null;
    if(rest?.short)timer={end:performance.now()+1000*(rest.target_s-rest.observed_s),name:rest.type==='between_conditions'?'條件間休息':'試次間休息'};
    stats();controls();
  }
  const download=(name,url)=>{const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();};
  const stamp=(t=performance.now())=>({monotonic_time_ms:t,unix_time_ms:performance.timeOrigin+t,wall_observed_ms:Date.now()});
  const note=(j,event,source='system',t=performance.now())=>j.events.push({event,...stamp(t),t:t-j.start.monotonic_time_ms,
    video_time_ms:emg?null:t-j.start.monotonic_time_ms,source,manually_verified:false});
  const presets=()=>{previewTrack=new F.Tracker();zoneMode=null;pickedEMG=null;$('emgInput').value='';};
  $('designVersion').onchange=()=>{
    const cfg=selected(),sequence=cfg.design_version===C.design_version?plan?.assignments?.[cfg.subject]:assignments[cfg.subject];
    presets();layout({...cfg,condition:sequence?F.orders[sequence-1][0]:'',trial:sequence?1:null,attempt:sequence?1:null});
  };
  for(const id of ['condition','trial','attempt','date','session','station'])$(id).onchange=()=>{
    const cfg=selected();
    if(cfg.session!==p.session||cfg.setup_id!==p.setup_id||cfg.date!==p.date)presets();
    else{pickedEMG=null;$('emgInput').value='';}
    profiles[cfg.subject]={date:cfg.date,session:cfg.session,setup_id:cfg.setup_id};keep('hf047:profiles',profiles);layout(cfg);
  };
  $('subject').onchange=()=>{
    const subject=$('subject').value;
    const sequence=order(subject);
    presets();layout({...p,subject,...(profiles[subject]??{}),
      condition:sequence?F.orders[sequence-1][0]:p.condition,trial:sequence?1:p.trial,attempt:sequence?1:p.attempt});
  };
  $('series').onchange=()=>{
    const map={...assignments},i=+$('series').value;
    if(i)map[p.subject]=i;else delete map[p.subject];
    if(!F.assigned(map)){status('此序列已分配給另一位受測者。','warn');layout(p);return;}
    assignments=map;keep('hf047:assignments',map);layout(i?{...p,condition:F.orders[i-1][0],trial:1,attempt:1}:p);
  };
  $('exportPlan').onclick=()=>{
    const f=json('HF_Lab_Williams.json',{kind:'hf-lite-assignment',assignments,profiles:{...profiles,[p.subject]:p}});
    const u=URL.createObjectURL(f.data);download(f.name,u);setTimeout(()=>URL.revokeObjectURL(u),180000);
  };
  $('importPlan').onchange=async()=>{
    const file=$('importPlan').files[0];if(!file)return;
    try{
      const j=JSON.parse(await file.text()), contexts=j.profiles??{};
      if(j.kind!=='hf-lite-assignment'||!F.assigned(j.assignments)||!Object.entries(contexts).every(([subject,c])=>F.valid({...c,subject,condition:'C1',trial:1,attempt:1})))
        throw Error('序列、貼片或機位設定無效。');
      if(busy()||atRisk())return;
      assignments=j.assignments;profiles={...profiles,...contexts};keep('hf047:assignments',assignments);keep('hf047:profiles',profiles);presets();
      layout({...p,...profiles[p.subject],condition:assignments[p.subject]?F.orders[assignments[p.subject]-1][0]:p.condition,trial:1,attempt:1});
      status('已套用共用序列。','good');
    }catch(e){status(e.message,'warn');}finally{$('importPlan').value='';}
  };
  $('copy').onclick=async()=>{try{await navigator.clipboard.writeText(F.stem(p,role));status('已複製檔名。','good');}catch{status('請複製 '+F.stem(p,role),'warn');}};
  async function stayAwake(){
    if(wake||!navigator.wakeLock)return;
    try{wake=await navigator.wakeLock.request('screen');wake.addEventListener('release',()=>{wake=null;});}catch{}
  }
  async function loadModel(hardware=true){
    if(loading||engine)return;loading=true;controls();say('model','正在載入 YOLO11n-pose…');
    try{engine=await O.deadline(HFLitePose.create(hardware),45000,x=>x?.close?.().catch(()=>{}));say('model','YOLO 就緒 · '+engine.backend.toUpperCase()+(engine.failures.length?' · 硬體後端失敗已改用 CPU':''),'good');}
    catch(e){say('model','YOLO 暫不可用，仍可錄影。'+e.message,'warn');}
    finally{loading=false;controls();}
  }
  async function openCamera(){
    if(busy()||opening)return;opening=true;controls();let opened;
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw Error('請用 HTTPS 或 localhost 並允許相機。');
      stream?.getTracks().forEach(t=>t.stop());stream=null;
      status('正在開啟相機。請確認瀏覽器的權限提示。');
      opened=await O.deadline(navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30},facingMode:{ideal:'environment'}}}),
        20000,x=>x?.getTracks().forEach(t=>t.stop()));
      stream=opened;video.srcObject=opened;video.muted=true;video.playsInline=true;await O.deadline(video.play(),9000);
      const live=opened.getVideoTracks()[0];
      live.addEventListener('ended',()=>{if(stream===opened)interrupted('camera_ended');});
      live.addEventListener('mute',()=>{if(stream===opened)interrupted('camera_muted');});
      live.addEventListener('unmute',()=>{if(stream===opened)status('畫面訊號已恢復，請核對預覽。');});
      presets();lastMedia=null;lastFrame=performance.now();lastCallback=lastFrame;lastPose=null;lastResult=null;rates=[];nextPose=0;poseErrors=0;previewTrack=new F.Tracker();cx.clearRect(0,0,canvas.width,canvas.height);$('cameraIndicator').textContent='相機已連線';
      const schedule=()=>{
        if(stream!==opened)return;
        const callback=(now,meta={})=>{if(stream===opened){lastCallback=performance.now();schedule();frame(now,meta,opened);}};
        if(video.requestVideoFrameCallback)video.requestVideoFrameCallback(callback);else requestAnimationFrame(callback);
      };
      schedule();stayAwake();loadModel();
    }catch(e){opened?.getTracks().forEach(t=>t.stop());stream=null;status('相機開啟失敗：'+(e.name==='NotAllowedError'?'相機權限被拒，請在網站設定允許相機。':e.name==='NotFoundError'?'未找到可用相機，請接上相機或先用原生相機。':e.message)+' 既有原檔仍安全，可重試或使用 EMG 頁。','warn');log('open_camera','CAMERA_REQUIRED');$('cameraIndicator').textContent='相機不可用';}
    finally{opening=false;controls();}
  }
  $('camera').onclick=$('reopen').onclick=openCamera;
  $('retryModel').onclick=()=>{if(!engine&&!loading){poseErrors=0;loadModel();}};
  function interrupted(reason){
    $('cameraIndicator').textContent='⚠ 相機中斷';$('angle').textContent='—';status('相機影格中斷，請重新啟用。已取得部分會嘗試保存。','warn');
    if(active&&!stopping){active.flags.add(reason);stop(reason);}
  }
  function draw(result,w,h,previewPerson=null){
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    cx.clearRect(0,0,w,h);
    const z=F.effectiveZones(activeZones(),w,h);
    if(z)for(const a of Object.values(z)){cx.strokeStyle='#CAD6E2';cx.lineWidth=3;cx.beginPath();cx.arc(a.x,a.y,a.r,0,2*Math.PI);cx.stroke();}
    const person=result.person??previewPerson;if(!person)return;
    const pts=person.kpts;cx.strokeStyle=result.quality==='valid'?'#9EF4CE':'#FFD49B';cx.lineWidth=Math.max(3,w/200);cx.lineCap='round';
    for(const [a,b] of [[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12]]){
      if(!pts[a]||!pts[b]||pts[a].c<.5||pts[b].c<.5||![pts[a].x,pts[a].y,pts[b].x,pts[b].y].every(Number.isFinite))continue;
      cx.beginPath();cx.moveTo(pts[a].x,pts[a].y);cx.lineTo(pts[b].x,pts[b].y);cx.stroke();
    }
    for(const k of [5,6,7,8,9,10,11,12]){const q=pts[k];if(!q||q.c<.5||![q.x,q.y].every(Number.isFinite))continue;cx.beginPath();cx.arc(q.x,q.y,Math.max(3,w/180),0,2*Math.PI);cx.fillStyle=cx.strokeStyle;cx.fill();}
  }
  function frame(now,meta,original){
    if(video.readyState<2||!video.videoWidth)return;
    const time=meta.mediaTime??video.currentTime;if(!Number.isFinite(time)||(lastMedia!==null&&time<=lastMedia))return;lastMedia=time;lastFrame=now;
    const job=active,w=video.videoWidth,h=video.videoHeight;
    if(job&&(w!==job.width||h!==job.height))job.flags.add('camera_dimensions_changed');
    if(job&&meta.mediaTime==null)job.flags.add('frame_callback_fallback');
    if(!engine||pending||now<nextPose||stopping||document.hidden)return;
    if(!U.people.includes((job?.p??p).subject)){hint('livePose','受測者與操作手待確認，原始影片可稍後重跑 YOLO。');return;}
    const begin=performance.now(),t=meta.captureTime??meta.presentationTime??now,rt=engine,cfg=job?.p??p,tracker=job?.tracker??previewTrack;
    pending=(async()=>{
      try{
        const found=await rt.infer(video), elapsed=performance.now()-begin, r=tracker.detect(found,F.hand(cfg.subject),w,h,t);
        if(stream===original){
          lastPose=performance.now();poseErrors=0;lastResult={r,t,elapsed};
          // Draw a single detected person for preview even if strict angle checks reject it. Never mark it valid.
          draw(r,w,h,found.length===1?found[0]:null);canvas.classList.remove('pose-stale');
          $('angle').textContent=r.angle===null?'— · 辨識不足':r.smooth.toFixed(1)+'°';
          say('livePose',r.quality==='valid'?(active?'錄影中 · YOLO 辨識':'YOLO 預覽中'):'YOLO · 骨架僅供預覽（'+r.quality+'）',r.quality==='valid'?'good':'warn');
          $('poseLatency').textContent='推論 '+Math.round(elapsed)+' ms';
          rates.push({t,ok:r.quality==='valid'});rates=rates.filter(x=>x.t>=t-3000);

        }
        if(job&&job===active&&t>=job.start.monotonic_time_ms&&(!job.stop||t<=job.stop.monotonic_time_ms)){
          const offset=t-job.start.monotonic_time_ms;
          job.rows.push(HFLitePose.row(r,{...stamp(t),t:offset,video_time_ms:offset,source_media_time_ms:time*1000,
            participant_id:cfg.subject,condition_id:cfg.condition,trial_id:F.key(cfg),attempt_id:cfg.attempt,
            view:role,operation_side:F.hand(cfg.subject),frame_index:job.rows.length+1,inference_ms:elapsed,
            timestamp_source:Number.isFinite(meta.captureTime)?'capture_time_estimate':Number.isFinite(meta.presentationTime)?'presentation_time':'frame_callback_estimate'}));
        }
        nextPose=Math.max(begin+1000/15,performance.now()+(elapsed>100?Math.min(90,elapsed*.18):0));
      }catch(e){
        job?.flags.add('inference_failure');engine=null;$('angle').textContent='—';poseErrors++;say('livePose','YOLO 推論失敗 · 原始影片仍錄製','warn');cx.clearRect(0,0,canvas.width,canvas.height);
        say('model','推論暫停，繼續保留原始影片。'+e.message,'warn');
        await rt.close().catch(()=>{});if(rt.backend==='webgpu'&&poseErrors<=1)loadModel(false);
      }
    })().finally(()=>{pending=null;});
  }
  for(const b of document.querySelectorAll('[data-zone]'))b.onclick=()=>{
    zoneMode=b.dataset.zone;say('zoneStatus','點相機畫面設定'+b.textContent.slice(2));$('cameraBox').scrollIntoView({block:'center'});
  };
  $('cameraBox').onclick=e=>{
    if(!zoneMode||busy()||!visibleCamera())return;
    const w=video.videoWidth,h=video.videoHeight,b=video.getBoundingClientRect(),s=Math.min(b.width/w,b.height/h);
    const x=(e.clientX-b.left-(b.width-w*s)/2)/(w*s),y=(e.clientY-b.top-(b.height-h*s)/2)/(h*s);
    if(x<0||x>1||y<0||y>1)return;
    const id=U.roiKeys(p,role)[zoneMode];
    zones[id]={point:{x,y,r:.065},width:w,height:h,orientation:orientation(),schema_version:'roi-2'};
    zoneMode=null;keep('hf048:roi',zones);layout(p);
    const captured=activeZones();
    if(Object.keys(captured).length===3&&!F.effectiveZones(captured,w,h))say('zoneStatus','區域重疊，請重設。','warn');
  };
  $('clearZones').onclick=()=>{
    if(busy())return;
    // The home and drop zones are shared under this setup; only this condition's pick zone is cleared.
    delete zones[U.roiKeys(p,role).pick];
    keep('hf048:roi',zones);layout(p);
  };

  function recorder(){
    if(!window.MediaRecorder)throw Error('此瀏覽器沒有錄影 API，請用原生相機備援。');
    const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
    const supported=(ios?['video/mp4','video/webm;codecs=vp8','video/webm']:['video/webm;codecs=vp8','video/mp4','video/webm']).filter(x=>MediaRecorder.isTypeSupported?.(x)&&video.canPlayType(x));
    for(const mimeType of [...supported,undefined]){
      try{return new MediaRecorder(stream,{...(mimeType?{mimeType}:{}),videoBitsPerSecond:2500000});}catch{}
    }
    throw Error('裝置沒有可用的錄影格式。');
  }
  $('start').onclick=async()=>{
    const check=operation();
    if(check.hard_blockers.length){status(O.phrase(check.hard_blockers),'warn');log('start',check.hard_blockers[0]);return;}
    starting=true;controls();
    try{
      const uuid=crypto.randomUUID(),captured=new Date().toISOString();
      const cfg=structuredClone({...snapshot(p),app_version:C.app_version,capture_timestamp:captured});
      const id=idFor(cfg)??'lite/unassigned/'+uuid+'/'+role;
      if(F.valid(cfg)&&await O.deadline(S.get(id),1800).catch(()=>null))throw Error(O.phrase(['DUPLICATE']));
      const stem=F.valid(cfg)?F.stem(cfg,role):O.tempStem(captured,uuid,role);
      if(!emg&&!visibleCamera())throw Error('相機未就緒，請重新啟用。');
      const start=stamp(),rest=restBefore(cfg,start.wall_observed_ms);
      const job={p:Object.freeze(cfg),id,uuid,stem,start,rest,events:[],rows:[],chunks:[],flags:new Set(),tracker:new F.Tracker(),
        zones:structuredClone(activeZones()),width:video.videoWidth||null,height:video.videoHeight||null,orientation:orientation(),
        camera:track()?.getSettings()??null,backend:engine?.backend??null,modelHash:engine?.hash??null,emg:pickedEMG};
      if(!emg){
        job.rec=recorder();job.rec.addEventListener('dataavailable',e=>{if(e.data.size)job.chunks.push(e.data);});
        job.rec.addEventListener('error',()=>interrupted('recorder_error'));
        job.done=new Promise(r=>job.rec.addEventListener('stop',()=>r(true),{once:true}));
        job.rec.start(1000);
      }
      active=job;pickedEMG=null;timer=null;
      $('elapsed').textContent='00:00';$('fileName').textContent=job.stem+(emg?'.txt':'');
      log(emg?'start_emg_timer':'start_recording',null,job.uuid);
      note(job,emg?'web_timer_start':'recording_start',emg?'operator_timer':'media_recorder',job.start.monotonic_time_ms);
      $('phase').textContent=emg?'網頁計時中':'錄影中';
      if(!emg){$('liveCount').textContent='已記錄 0 筆姿勢';$('cameraIndicator').textContent='● 錄影中';$('cameraPanel').classList.add('recording');$('cameraPanel').scrollIntoView({block:'start',behavior:'instant'});if(!engine&&!loading)loadModel();}
      status((emg?'網頁正在計時。請另外操作 FlexVolt，網站無法偵測硬體取樣。':'原始影片錄製中。')+
        (rest?.short?' 已提前開始，實際休息 '+rest.observed_s.toFixed(1)+' 秒。':''),'good');
    }catch(e){status(e.message,'warn');}finally{starting=false;controls();}
  };
  async function decodeable(blob){
    if(!blob?.size)return false;
    const tmp=document.createElement('video'),u=URL.createObjectURL(blob);
    try{
      tmp.muted=true;tmp.playsInline=true;tmp.preload='auto';
      await HFLitePose.once(tmp,'loadeddata',()=>{tmp.src=u;tmp.load();},6500);
      return !!(tmp.videoWidth&&tmp.videoHeight&&tmp.readyState>=2);
    }catch{return false;}
    finally{tmp.removeAttribute('src');tmp.load();URL.revokeObjectURL(u);}
  }
  async function timeLimit(promise,ms){
    let timer;try{return await Promise.race([promise,new Promise(r=>{timer=setTimeout(()=>r(false),ms);})]);}finally{clearTimeout(timer);}
  }
  const extension=m=>m.includes('mp4')?'mp4':m.includes('webm')?'webm':m.includes('quicktime')?'mov':null;
  async function stop(reason='operator_stop'){
    if(!active||stopping)return;
    const job=active;stopping=true;job.stop=stamp();note(job,reason,'system',job.stop.monotonic_time_ms);
    $('phase').textContent='正在整理檔案';if(!emg)$('cameraIndicator').textContent=visibleCamera()?'相機仍連線':'⚠ 相機中斷';
    if(emg)status('請於 FlexVolt 停止錄製並保存原始檔。');
    controls();
    try{
      if(job.rec){
        if(job.rec.state!=='inactive')try{job.rec.stop();}catch{job.flags.add('recorder_stop_failed');}
        if(!await timeLimit(job.done,6500))job.flags.add('recorder_final_chunk_timeout');
      }
      if(pending)await timeLimit(pending,600);
      $('phase').textContent='正在建立原始檔';
      const cfg=job.p, duration=job.stop.monotonic_time_ms-job.start.monotonic_time_ms, stem=job.stem;
      const mime=job.chunks.find(b=>b.type)?.type||job.rec?.mimeType||'', ext=extension(mime);
      const blob=job.chunks.length?new Blob(job.chunks,{type:mime}):null;
      const playable=!emg&&!!ext&&await decodeable(blob);
      if(!emg&&!playable)job.flags.add('video_unreadable_or_empty');
      const rows=F.smoothed(job.rows), q=rows.length?F.frameQuality(rows,Math.max(0,rows[0].t),duration):null;
      if(!emg&&(!q||q.flags.length))job.flags.add('pose_reanalysis_candidate');
      if(reason==='discomfort')job.flags.add('stopped_for_discomfort');
      if(F.eventNames.some(name=>!job.events.some(e=>e.event===name)))job.flags.add('operator_hints_incomplete');
      const files=[], original=job.emg?.file;
      const raw=original?{name:stem+'.'+(original.name.toLowerCase().endsWith('.csv')?'csv':'txt'),data:original}:
        blob?.size?{name:stem+'.'+(ext||'bin'),data:blob}:null;
      if(raw)files.push(raw);
      const eventComplete=F.eventNames.every(name=>job.events.some(e=>e.event===name));
      const partial=reason==='discomfort'||!emg&&(!playable||[...job.flags].some(x=>['camera_ended','camera_muted','camera_stalled','recorder_error','recorder_stop_failed',
        'recorder_final_chunk_timeout','camera_dimensions_changed','backgrounded'].includes(x)));
      const zoneMap=F.effectiveZones(job.zones,job.width,job.height);
      if(!zoneMap&&role==='side')job.flags.add('zones_missing');
      const meta={kind:'hf_lite_capture',software_version:F.version,research_method:'hf-lab-sop-formal-v2',...cfg,...U.metadata(cfg,role,cfg.capture_timestamp),role,view:role,operation_side:cfg.subject?F.hand(cfg.subject):null,
        recording_id:job.uuid,setup_snapshot_at_capture:cfg,missing_setup_fields:O.pendingSetup(cfg),
        setup_status_at_capture:F.valid(cfg)&&U.admission(cfg)?'confirmed':'pending_metadata',metadata_revision:0,
        metadata_updated_at:null,metadata_update_reason:null,analysis_eligibility:U.admission(cfg)?'pending_analysis':'pending_metadata',
        web_sync_events_complete:eventComplete,capture_incomplete:!eventComplete||reason==='discomfort',
        run_id:job.uuid,recording_stopped_for_discomfort:reason==='discomfort',stop_reason:reason,rest_before:job.rest,start:job.start,stop:job.stop,duration_ms:duration,width:job.width,height:job.height,
        camera:job.camera,device:navigator.userAgent,mime,raw_name:raw?.name??null,original_filename:original?.name??null,raw_emg_present:!!original,
        emg_processing_ok:job.emg?.processingOK??null,emg_sha256:original?await S.sha256(original).catch(()=>null):null,playable,partial,zones:job.zones,
        roi_snapshot:{schema_version:'roi-2',keys:U.roiKeys(cfg,role),width:job.width,height:job.height,orientation:job.orientation,points:job.zones},
        formal_segment_status:zoneMap&&role==='side'?'ready':role==='side'?'unavailable':'not_applicable',
        ...U.relative(F.condition(cfg)?.height,cfg.participant_setup),
        operator_observation:{status:'unobserved',deviations:reason==='discomfort'?['discomfort']:[],stop_reason:reason==='discomfort'?'discomfort':null},
        capture_quality_flags:[...job.flags],sync_status:'sync_unverified',video_time_basis:'monotonic media frame minus recorder start; compare file PTS in desktop replay',
        backend:job.backend??engine?.backend??null,model_sha256:job.modelHash??engine?.hash??null};
      const anchors=role==='side'?F.eventsFor(rows.filter(f=>f.quality==='valid'&&Number.isFinite(f.shrug_metric)&&!['video_seek_time','frame_index_fps_estimate'].includes(f.timestamp_source)).map(f=>({t:f.t,v:f.shrug_metric})),job.events,'video'):null;
      const seg=role==='side'?F.segmentsInWork(rows,zoneMap,F.workRanges(anchors,job.events,0,duration)):[];
      const cycles=LabAuto.acceptedCycles(seg).map(x=>({cycle:x.cycle,start_ms:x.start.t,end_ms:x.end.t,release_event:'wrist_target_entry_proxy'}));
      files.push(json('meta.json',meta),json('capture-meta.json',meta),csv('events.csv',job.events,eventColumns),json('quality.json',{flags:[...job.flags],frame_metrics:q}),
        csv('cycles.csv',cycles,['cycle','start_ms','end_ms','release_event']));
      if(!emg)files.push(csv('frames.csv',rows,frameColumns));
      const record={id:job.id,name:(F.valid(cfg)?cfg.design_version+'_':'')+stem+'.zip',meta,files,revisions:[]};
      mount(record,raw);await persist(last);
    }catch(e){
      const mime=job.rec?.mimeType??'',rawData=job.emg?.file??(job.chunks.length?new Blob(job.chunks,{type:mime}):null);
      const name=job.stem+(emg?'.txt':'.'+(extension(mime)??'bin')),raw=rawData?.size?{name,data:rawData}:null;
      const meta={...job.p,...U.metadata(job.p,role,job.p.capture_timestamp),kind:'hf_lite_capture',role,run_id:job.uuid,recording_id:job.uuid,
        setup_snapshot_at_capture:job.p,setup_status_at_capture:'recovery',metadata_revision:0,partial:true,raw_name:raw?.name??null,
        raw_emg_present:emg&&!!raw,operation_side:job.p.subject?F.hand(job.p.subject):null,stop:job.stop,stop_reason:reason};
      mount({id:job.id,name:job.stem+'_備援.zip',meta,files:[...(raw?[raw]:[]),json('meta.json',meta),json('capture-meta.json',meta),csv('events.csv',job.events,eventColumns)]},raw);
      $('retrySave').hidden=false;say('saveStatus','量測資料整理失敗：'+e.message+'。已取得的原件留在此頁，可下載備援 ZIP 或重試保存。','warn');log('finish_recording','SAVE_FAILED');
    }
    finally{active=null;stopping=false;$('cameraPanel').classList.remove('recording');$('phase').textContent='量測已結束';controls();}
  }
  $('stop').onclick=$('previewStop').onclick=()=>stop();
  $('stopDiscomfort').onclick=()=>stop('discomfort');
  for(const b of document.querySelectorAll('[data-sync]'))b.onclick=()=>{
    if(!active||stopping||F.eventNames.find(n=>!active.events.some(e=>e.event===n))!==b.dataset.sync){
      status(O.phrase(['SYNC_ORDER']),'warn');return;
    }
    note(active,b.dataset.sync,'operator_hint');log(b.dataset.sync);controls();
  };
  function exportReady(item,notice){
    item.requested=true;$('confirmExport').hidden=false;
    if(notice)say('saveStatus','已觸發匯出。請開啟實檔核對後再確認另存。');
  }
  function mount(record,raw,saved=false){
    if(last){
      const urls=[...Object.values(last.urls),last.zip].filter(Boolean);
      setTimeout(()=>urls.forEach(URL.revokeObjectURL),180000);
    }
    const item={record,raw,saved,confirmed:!!record.meta.external_copy_operator_confirmed_utc,
      urls:Object.fromEntries(record.files.map(f=>[f.name,URL.createObjectURL(f.data)])),zip:null,preparing:false};
    last=item;stats();
    let observed=record.meta;try{observed=O.effective(record.meta,record.revisions);}catch{}
    const obs=observed.operator_observation??{};
    $('observationState').value=obs.status??'unobserved';
    for(const name of ['drops','regrips','missed_target'])$(name).value=obs[name]??'';
    $('observationNotes').value=obs.notes??'';
    for(const checkbox of document.querySelectorAll('[data-deviation]'))checkbox.checked=(obs.deviations??[]).includes(checkbox.value);
    const list=$('individualFiles');list.replaceChildren();
    for(const f of record.files){
      const li=document.createElement('li'), a=document.createElement('a');a.textContent=f.name;a.href=item.urls[f.name];a.download=f.name;
      a.onclick=()=>exportReady(item,true);li.append(a);list.append(li);
    }
    $('download').disabled=false;$('download').textContent='準備 ZIP';$('single').disabled=false;
    $('single').textContent=raw?'下載原始檔':'下載時間與事件';
    $('confirmExport').hidden=true;$('retrySave').hidden=true;
    item.shareFiles=raw?[new File([raw.data],raw.name,{type:raw.data.type})]:[];
    try{$('share').hidden=!item.shareFiles.length||!navigator.canShare?.({files:item.shareFiles});}catch{$('share').hidden=true;}
    if(record.files.reduce((v,f)=>v+f.data.size,0)<=72*1024*1024)prepareZip(item,false);
  }
  async function prepareZip(item,notice){
    if(item.preparing)return;
    item.preparing=true;$('download').disabled=true;controls();
    if(notice)say('saveStatus','正在準備 ZIP，完成後請按下載。');
    try{item.zip=URL.createObjectURL(await O.deadline(S.zip(item.record.files),180000));}
    catch(e){if(last===item)say('saveStatus','ZIP 建立失敗，可逐一下載。'+e.message,'warn');}
    finally{item.preparing=false;if(last===item){$('download').disabled=false;$('download').textContent=item.zip?'下載本次 ZIP':'重試準備 ZIP';}}
  }
  async function persist(item){
    const {record}=item;
    try{
      $('phase').textContent='正在寫入本地儲存';
      await O.deadline(S.update(record.id,old=>{
        if(old&&old.meta.run_id!==record.meta.run_id)throw Error('已有相同試次的原始檔。請另外保存目前副本。');
        if(old?.meta.raw_emg_present&&old.meta.emg_sha256!==record.meta.emg_sha256)throw Error('已有不同 EMG 原件，原件已保留。');
        if(old?.revisions?.length>(record.revisions?.length??0))throw Error('補登記錄已更新，請先重新讀取此筆資料。');
        return record;
      }),20000);
      const check=await O.deadline(S.get(record.id),10000);
      if(!check||check.meta.run_id!==record.meta.run_id||check.files.length!==record.files.length)throw Error('未能重新讀取保存內容');
      item.saved=true;$('retrySave').hidden=true;log('save_raw',null,record.meta.recording_id);
      const m=record.meta;
      say('saveStatus',m.partial?'已保存可取得的資料 · ⚠ 影片不完整':emg&&!m.raw_emg_present?
        '✓ 已保存計時與事件；EMG 原始檔待匯入':'✓ 本機已保存並完成回讀。',m.partial?'warn':'good');
      try{await refresh();}catch(e){status('本次已保存，歷史清單尚未更新：'+e.message,'warn');}
    }catch(e){
      item.saved=false;$('retrySave').hidden=false;
      say('saveStatus','本機保存失敗：'+e.message+'。請匯出完整 ZIP 並核對，或重試保存。','warn');log('save_raw','SAVE_FAILED',record.meta.recording_id);
    }
    controls();
  }
  $('saveObservation').onclick=async()=>{
    if(!last?.saved||busy())return;
    const item=last, previous=item.record.meta.operator_observation??{}, choice=$('observationState').value;
    const counts=Object.fromEntries(['drops','regrips','missed_target'].map(k=>[k,choice==='no_errors'?0:HFAnalysis.num($(k).value)]));
    if(choice==='observed'&&Object.values(counts).some(n=>!Number.isInteger(n)||n<0||n>999)){
      say('observationStatus','請逐項填入實際次數（含 0）。','warn');return;
    }
    try{
      await S.update(item.record.id,old=>{
        if(old?.meta.run_id!==item.record.meta.run_id)throw Error('原始錄製識別已變更。');
        const deviations=[...document.querySelectorAll('[data-deviation]:checked')].map(el=>el.value);
        if(previous.stop_reason==='discomfort'&&!deviations.includes('discomfort'))deviations.push('discomfort');
        const change={operator_observation:{...previous,...counts,status:choice==='unobserved'?'unobserved':'observed',
          deviations,notes:$('observationNotes').value.trim(),checked_utc:new Date().toISOString()}};
        const revisions=[...old.revisions??[],O.revise(old.meta,old.revisions,change,'現場操作觀察',new Date().toISOString())];
        return {...old,revisions,files:[...old.files.filter(f=>f.name!=='metadata-revisions.json'),json('metadata-revisions.json',revisions)]};
      });
      const current=await S.get(item.record.id);mount(current,current.files.find(f=>f.name===current.meta.raw_name),true);controls();
      say('observationStatus','現場紀錄已保存，可重新下載更新後資料包。','good');
    }catch(e){say('observationStatus',e.message,'warn');}
  };
  $('download').onclick=()=>{
    const item=last;if(!item)return;
    if(!item.zip){prepareZip(item,true);return;}
    download(item.record.name,item.zip);item.zipRequested=true;exportReady(item,true);
  };
  $('single').onclick=()=>{
    const item=last;if(!item)return;
    const file=item.raw??item.record.files.find(f=>f.name==='events.csv');
    download(file.name,item.urls[file.name]);exportReady(item,true);
  };
  $('share').onclick=()=>{
    const item=last;if(!item?.shareFiles.length)return;
    navigator.share({files:item.shareFiles}).then(()=>exportReady(item,true)).catch(e=>{if(e.name!=='AbortError')say('saveStatus','分享沒有完成：'+e.message,'warn');});
  };
  $('confirmExport').onclick=async()=>{
    const item=last;if(!item?.requested)return;
    if(!item.saved&&!item.zipRequested){say('saveStatus','這是唯一副本，請先核對完整 ZIP。','warn');return;}
    item.confirmed=true;
    if(item.saved)try{
      await S.update(item.record.id,r=>r?.meta.run_id===item.record.meta.run_id?
        {...r,meta:{...r.meta,external_copy_operator_confirmed_utc:new Date().toISOString()}}:null);
    }catch(e){say('saveStatus','你已確認外部副本。本機確認紀錄未保存：'+e.message,'warn');controls();return;}
    say('saveStatus','已記錄操作者確認另存。','good');controls();
  };
  $('retrySave').onclick=()=>{if(last&&!busy())persist(last);};
  $('history').onchange=controls;
  $('loadHistory').onclick=async()=>{
    if(busy()||atRisk())return;
    try{const record=await S.get($('history').value);if(!record)throw Error('找不到來源。');
      mount(record,record.files.find(f=>f.name===record.meta.raw_name),true);say('saveStatus','已讀取本機紀錄：'+record.name,'good');
    }catch(e){say('saveStatus',e.message,'warn');}
  };
  $('next').onclick=()=>{
    if(busy()||atRisk())return;
    try{
      const cfg=F.next(p,order(p.subject)),different=cfg.condition!==p.condition;
      layout(cfg);pickedEMG=null;$('emgInput').value='';
      timer={end:performance.now()+1000*(different?C.condition_rest_s:C.trial_rest_s),name:different?'條件間休息':'試次間休息'};
      status(different?'已切換條件。休息至少 2 分鐘，量測前錄製 10 秒靜坐基線。':'已切換試次。休息至少 15 秒。');
    }catch(e){status(e.message,'warn');}
  };
  $('retake').onclick=()=>{
    if(busy()||atRisk())return;
    if(p.attempt===99){status('重測編號已達 A99。請先另存現有資料。','warn');return;}
    if(p.attempt<99){layout({...p,attempt:p.attempt?p.attempt+1:null});pickedEMG=null;$('emgInput').value='';status('已建立重測編號。');}
  };
  const baselineView=()=>baselineState[O.baselineKey(p)]??{};
  function renderBaseline(){
    if(!emg)return;
    const key=O.baselineKey(p), state=baselineState[key]??{},record=state.record??plan?.checks?.[key];
    if(baselineTimer?.key===key){
      hint('baselineStatus','靜坐基線剩 '+Math.max(0,Math.ceil((baselineTimer.end-performance.now())/1000))+' 秒。請另外操作 FlexVolt。');
      return;
    }
    if(record?.baseline_file_confirmed!==false&&record?.baseline_file){
      hint('baselineStatus','已確認基線紀錄 · '+record.baseline_file+' · '+record.baseline_duration_s+' 秒。');
    }else hint('baselineStatus',state.completed?'10 秒倒數完成，等待登記原始基線檔。可立即開始正式計時。':'此配置的靜坐基線尚未開始；仍可操作正式計時。');
    $('getBaseline').hidden=!state.blob;
  }
  $('baseline').onclick=()=>{
    baselineTimer={key:O.baselineKey(p),end:performance.now()+C.baseline_duration_s*1000};
    renderBaseline();log('start_baseline');
  };
  $('registerBaseline').onclick=async()=>{
    const cfg={...p},key=O.baselineKey(cfg),previous=baselineState[key],file=$('baselineInput').files[0];
    try{
      let filename=$('baselineName').value.trim(),duration=HFAnalysis.num($('baselineDuration').value),hash=null;
      if(file){
        const e=F.readEMG(await file.text());filename=file.name;hash=await S.sha256(file);
        if(!F.processingCheck(e)||e.audit.max_timestamp_interval_ms>C.emg.max_adjacent_gap_ms||
           e.audit.usable/(e.audit.end-e.audit.start+1)*100<C.emg.interval_coverage_pct)
          throw Error('基線格式、處理設定或樣本覆蓋率待核對。原始檔保留在 FlexVolt；可另登已核對的基線。');
        duration=(e.audit.end-e.audit.start+1)/1000;
      }
      const confirmed=$('baselineConfirmed').checked&&duration>=C.baseline_duration_s;
      const record=O.createBaseline(cfg,{id:crypto.randomUUID(),filename,duration,hash,time:new Date().toISOString(),
        notes:$('baselineNotes').value.trim(),confirmed,completed:previous?.completed,evidence:file?'raw_file_verified':'operator_checked_external',
        checked:$('baselinePreflight').checked||plan?.checks?.[key]?.checked});
      const id='study481/baseline/'+record.baseline_recording_id;
      await S.update(id,()=>({id,key,record,blob:file??null}));
      if(O.baselineScoped(cfg)){
        await S.update(planId,old=>{
          const plan=old?.plan??{kind:'hf-study-plan',study_id:C.study_id,design_version:C.design_version,policies:{},seats:{},assignments:{},checks:{}};
          return {id:planId,plan:{...plan,checks:{...plan.checks,[key]:record}}};
        });
        plan=(await S.get(planId)).plan;
      }
      baselineState[key]={completed:record.baseline_timer_completed,record,blob:file??null};renderBaseline();controls();log('register_baseline');
      status(confirmed?'本配置的基線資料已保存；同一配置後續試次可共用。':'已保存待核對的基線登記。請核對原件及至少 10 秒，正式計時仍可使用。',confirmed?'good':'warn');
    }catch(e){status('基線未完成登記：'+e.message+' 可重試或先進行正式計時。','warn');log('register_baseline','IMPORT_FAILED');}
  };
  $('getBaseline').onclick=()=>{
    const x=baselineView();
    if(!x.blob){status('這台裝置沒有基線原件，請從原 FlexVolt 電腦取得。','warn');return;}
    const url=URL.createObjectURL(x.blob);download(x.record.baseline_file,url);setTimeout(()=>URL.revokeObjectURL(url),60000);
  };
  $('signal').onclick=async()=>{
    try{
      const e=F.readEMG(await $('emgInput').files[0].text());
      const rows=e.rows.filter(r=>r[0]<e.audit.start+10000);
      const values=[3,4].map(i=>HFAnalysis.mean(rows.map(r=>r[i]).filter(Number.isFinite)));
      status(e.audit.samples+' 點，各通道前段平均 '+values.map(v=>v?.toFixed(1)??'NA').join('／')+' µV。'+(F.processingCheck(e)?'設定相符。':'設定待複核。'));
    }catch(e){status('訊號格式待核對：'+e.message,'warn');}
  };
  function appendRaw(record,file,processingOK,sha){
    if(record.meta.raw_emg_present)throw Error('這筆已保存 FlexVolt 原件。可從歷史下載，若是其他錄製請另建暫存或重測。');
    const stem=record.name.replace(/^formal-v2_|^pilot-v[12]_/,'').replace(/\.zip$/i,'');
    const name=stem+(file.name.toLowerCase().endsWith('.csv')?'.csv':'.txt');
    const meta={...record.meta,raw_name:name,original_filename:file.name,raw_emg_present:true,emg_processing_ok:processingOK,emg_sha256:sha};
    const raw={name,data:file};
    mount({...record,meta,files:[raw,...record.files.filter(f=>f.name!=='meta.json'),json('meta.json',meta)]},raw);
    return persist(last);
  }
  $('emgSaveOnly').onclick=async()=>{
    if(busy()||atRisk()||!pickedEMG)return;
    const item=pickedEMG,captured=new Date().toISOString(),uuid=crypto.randomUUID(),cfg={...snapshot(p),capture_timestamp:captured};
    const stem=O.tempStem(captured,uuid,role),id='lite/unassigned/'+uuid+'/'+role;
    const raw={name:stem+(item.file.name.toLowerCase().endsWith('.csv')?'.csv':'.txt'),data:item.file};
    const meta={...cfg,...U.metadata(cfg,role,captured),kind:'hf_lite_capture',role,recording_id:uuid,run_id:uuid,unbound_original:true,
      setup_snapshot_at_capture:cfg,setup_status_at_capture:'pending_metadata',missing_setup_fields:O.pendingSetup(cfg),metadata_revision:0,
      operation_side:cfg.subject?F.hand(cfg.subject):null,raw_name:raw.name,raw_emg_present:true,original_filename:item.file.name,
      capture_incomplete:true,emg_processing_ok:item.processingOK,emg_sha256:item.sha};
    pickedEMG=null;mount({id,name:stem+'.zip',meta,revisions:[],files:[raw,json('meta.json',meta),json('capture-meta.json',meta)]},raw);
    await persist(last);
  };
  $('emgInput').onchange=async()=>{
    const file=$('emgInput').files[0],serial=++readSerial;
    if(!file)return;
        const cfg={...p},matches=last?.record.meta.role==='emg'&&O.idFields.every(k=>(last.record.meta[k]||null)===(cfg[k]||null));
    const target=active?.id??(matches?last.record.id:idFor(cfg));
    try{
      status('正在讀取 FlexVolt 原檔。');
      const known=F.parseName(file.name);
      if(F.valid(cfg)&&known&&(known.role!=='emg'||F.key(known)!==F.key(cfg)))
        throw Error('檔名屬於另一個試次。請切換到相符試次，或清空識別後另存暫存。');
      let processingOK=false;
      try{processingOK=F.processingCheck(F.readEMG(await O.deadline(file.text(),20000)));}catch{}
      const sha=await S.sha256(file).catch(()=>null);
      if(serial!==readSerial)return;
      if(active?.id===target){active.emg={file,processingOK};status('已附加原件，停止後一起保存。','good');}
      else{
        const old=target?await O.deadline(S.get(target),4000):null;
        if(serial!==readSerial)return;
        if(old)await appendRaw(old,file,processingOK,sha);
        else if(last?.record.id===target&&!last.saved)await appendRaw(last.record,file,processingOK,sha);
        else{
          pickedEMG={file,processingOK,sha};status('已選擇原件。可開始計時或按「另存未配對原始 EMG」。','good');
        }
        if(!processingOK)status('原件已讀取，格式或記錄器設定待核對。保留可取得資料。','warn');
      }
    }catch(e){status(e.message+' 既有原件保留；可重試。','warn');log('attach_emg','ATTACH_FAILED');}finally{controls();}
  };
  document.addEventListener('visibilitychange',()=>{
    if(active&&!emg){
      note(active,document.hidden?'page_hidden':'page_visible');
      if(document.hidden){active.flags.add('backgrounded');try{active.rec.requestData();}catch{}}
    }
    if(!document.hidden&&track()?.readyState==='live'){
      video.play().catch(()=>status('預覽恢復失敗，請重新啟用相機。','warn'));stayAwake();
    }
  });
  window.addEventListener('beforeunload',e=>{if(busy()||atRisk()){e.preventDefault();e.returnValue='';}});
  setInterval(()=>{
    const now=performance.now();
    if(!emg&&stream&&video.requestVideoFrameCallback&&now-lastCallback>450&&video.readyState>=2&&!document.hidden)frame(now,{},stream);
    if(active){
      if(!emg)$('liveCount').textContent='已記錄 '+active.rows.length+' 筆姿勢（有效 '+active.rows.filter(r=>r.valid_frame).length+' 筆）';
      const seconds=Math.floor(((active.stop?.monotonic_time_ms??now)-active.start.monotonic_time_ms)/1000);
      $('elapsed').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
      if(!emg&&!stopping&&!document.hidden&&now-lastFrame>2500)interrupted('camera_stalled');
    }else if(timer){
      const left=Math.ceil((timer.end-now)/1000);
      $('phase').textContent=left>0?timer.name+' '+left+' 秒':timer.name+'已到';
      if(left<=0)timer=null;
    }
    if(emg&&baselineTimer){
      if(now>=baselineTimer.end){
        const key=baselineTimer.key;baselineState[key]={...baselineState[key],completed:true};
        keep('hf481:baseline-timers',Object.fromEntries(Object.entries(baselineState).filter(([,r])=>r.completed).slice(-180).map(([k])=>[k,{completed:true}])));
        baselineTimer=null;log('baseline_countdown_complete');
      }renderBaseline();
    }
    if(!emg&&stream){
      const age=lastPose===null?Infinity:now-lastPose;
      if(age>450){$('angle').textContent='— · 等待新影格';canvas.classList.add('pose-stale');
        if(age>2000)cx.clearRect(0,0,canvas.width,canvas.height);
        say('livePose',!p.subject?'受測者與操作手待確認，可繼續原始錄影。':loading?'YOLO 載入中':!engine?'YOLO 未就緒 · 可繼續錄影':pending?'YOLO 推論中 · 上次骨架已延遲':'YOLO 等待新影格','warn');
        if(lastResult)$('poseLatency').textContent='上次結果 '+Math.round(age)+' ms 前';
      }
      const span=rates.length>1?rates.at(-1).t-rates[0].t:0;
      const hz=span>900&&now-rates.at(-1).t<1000?1000*rates.filter(r=>r.ok).length/span:null;
      say('poseRate',hz===null?'有效姿勢 — Hz':'有效姿勢 '+hz.toFixed(1)+' Hz'+(hz<10?' · ⚠ 低於 10 Hz':''),hz!==null&&hz<10?'warn':'');
    }
    controls();
  },230);
  const list=document.createElement('details');list.innerHTML='<summary>逐一下載原始檔、CSV 與 JSON</summary><ul id="individualFiles"></ul>';
  $('saveStatus').parentElement.append(list);
  $('roleTitle').textContent={front:'正面攝影',side:'側面攝影',emg:'EMG 作業量測'}[role];
  $('cameraPanel').hidden=emg;$('emgPanel').hidden=!emg;$('zonesBlock').hidden=role!=='side';
  $('start').textContent=emg?'開始計時':'開始錄影';$('stop').textContent=emg?'停止計時':'停止錄影';
  fill('subject',[['','尚未選擇'],...F.people.map(x=>[x,x])]);
  fill('designVersion',[['','尚未選擇'],['pilot-v2','補充前測 · pilot-v2'],['formal-v2','正式實驗 · formal-v2'],['pilot-v1','舊高度前測 · pilot-v1']]);
  fill('trial',[['','尚未選擇'],...Array.from({length:C.trials_per_condition},(_,i)=>[i+1,'R0'+(i+1)])]);fill('attempt',[['','尚未選擇'],...Array.from({length:99},(_,i)=>[i+1,'A'+String(i+1).padStart(2,'0')])]);
  fill('series',[['','尚未分配'],...F.orders.map((_,i)=>[i+1,'S'+(i+1)])]);
  O.diagnosticLink($('operationLog'));
  layout(read('hf481:last-'+role,{subject:'',condition:'',trial:null,attempt:null,date:day(),session:'',setup_id:'',design_version:''}));
  async function loadPlan(){
    try{
      plan=(await S.get(planId))?.plan;
      if(emg){
        for(const id of (await S.list()).filter(x=>x.startsWith('study481/baseline/'))){
          const b=await S.get(id);if(!b)continue;
          if(!baselineState[b.key]?.record||b.record.baseline_timestamp>baselineState[b.key].record?.baseline_timestamp)
            baselineState[b.key]={record:b.record,blob:b.blob,completed:b.record.baseline_timer_completed};
        }
      }
      if(!busy())layout(p);
    }catch(e){status('研究設定讀取失敗：'+e.message+'，仍可量測。','warn');}
  }
  loadPlan();window.addEventListener('focus',()=>{if(!busy())loadPlan();});
  refresh().catch(e=>say('saveStatus','無法讀取本機紀錄：'+e.message,'warn'));
})();
