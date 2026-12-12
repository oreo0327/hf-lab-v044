'use strict';
(()=>{
  const U=HFStudy,C=U.config,F=HFLite,S=LabStorage,$=id=>document.getElementById(id), role=new URLSearchParams(location.search).get('view'), emg=role==='emg';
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
  let roster=[],timer=null,zoneMode,previewTrack=new F.Tracker(),lastFrame=0,lastMedia=null,rates=[],nextPose=0,wake;
  let pickedEMG=null,readSerial=0, lastCallback=0, lastResult=null, poseErrors=0;
  const status=(s,k)=>say('captureStatus',s,k);
  const busy=()=>!!active||starting||stopping;
  const atRisk=()=>last&&!last.saved&&!last.confirmed;
  const idFor=(cfg,r=role)=>'lite/'+F.scope(cfg)+'/'+r;
  const orientation=()=>screen.orientation?.type??(matchMedia('(orientation: landscape)').matches?'landscape':'portrait');
  const activeZones=()=>U.roiSnapshot(p,role,zones,video.videoWidth,video.videoHeight,orientation());
  const isFormal=()=>p?.design_version===C.design_version;
  const order=subject=>isFormal()?plan?.assignments?.[subject]:assignments[subject];
  function snapshot(cfg){
    const quality=plan?.policies?.[plan.active_policy];
    const preflight=plan?.checks?.[[cfg.design_version,cfg.date,cfg.session,cfg.subject,cfg.condition,cfg.setup_id].join('/')];
    return {...cfg,participant_setup:plan?.seats?.[cfg.subject]??null,quality_policy:isFormal()?quality??null:null,
      quality_policy_version:isFormal()?quality?.version??null:null,williams_sequence:order(cfg.subject)??null,preflight:preflight??null};
  }
  const formalReady=()=>!isFormal()||U.admission(snapshot(p));
  const track=()=>stream?.getVideoTracks()[0];
  const visibleCamera=()=>track()?.readyState==='live'&&!track().muted&&video.readyState>=2&&performance.now()-lastFrame<2200;
  const liveID=()=>idFor(p);
  const existing=()=>roster.some(x=>x.id===liveID());
  const selected=()=>({subject:$('subject').value,condition:$('condition').value,trial:+$('trial').value,attempt:+$('attempt').value,
    date:$('date').value,session:$('session').value.trim(),setup_id:$('station').value.trim(),design_version:$('designVersion').value});
  function layout(cfg){
    const version=C.designs[cfg.design_version]?cfg.design_version:'pilot-v2';
    $('designVersion').value=version;
    fill('condition',U.conditions(version).map(c=>[c.id,c.id+' · '+c.height+' cm／'+c.tilt+'°']));
    for(const field of ['subject','condition','trial','attempt','date','session'])$(field).value=cfg[field];
    $('station').value=cfg.setup_id;p=selected();$('series').value=order(cfg.subject)??'';
    keep('hf048:last-'+role,p);
    $('fileName').textContent=F.stem(p,role)+(emg?'.txt':'');
    const s=order(p.subject);
    $('seriesHint').textContent=(F.hand(p.subject)==='left'?'左手 · 側面鏡像':'右手')+' · '+(s?'S'+s+' · '+F.orders[s-1].join(' → '):'尚未分配 Williams 序列');
    const z=activeZones(),relative=U.relative(F.condition(p)?.height,plan?.seats?.[p.subject]);
    const next=F.orders[s-1]?.[F.orders[s-1].indexOf(p.condition)+1];
    $('studyState').textContent=(isFormal()?'正式實驗 · formal-v2':'前測 · '+p.design_version)+' · '+
      (relative.height_relative_shoulder_cm===null?'肩峰高待實測':'相對肩峰 '+relative.height_relative_shoulder_cm+' cm')+
      ' · 下一配置 '+(next??'—')+(isFormal()&&!formalReady()?' · 待確認品質設定、個人座椅、序列及本配置前置檢查':'');
    $('zoneStatus').textContent=Object.keys(z).length?Object.keys(z).map(k=>({home:'起點',pick:'取料區',drop:'目標盒'})[k]).join('、')+'已設定':'未設定本配置與機位的操作區';
    stats();controls();
  }
  function restBefore(cfg,wall=Date.now()){
    const previous=roster.filter(x=>x.meta.design_version===cfg.design_version&&x.meta.session===cfg.session&&x.meta.subject===cfg.subject&&x.meta.date===cfg.date&&
      Number.isFinite(x.meta.stop?.wall_observed_ms)&&x.meta.stop.wall_observed_ms<=wall).sort((a,b)=>b.meta.stop.wall_observed_ms-a.meta.stop.wall_observed_ms)[0];
    if(!previous)return null;
    const different=previous.meta.condition!==cfg.condition;
    const target=different?C.condition_rest_s:C.trial_rest_s, seconds=(wall-previous.meta.stop.wall_observed_ms)/1000;
    return {previous_trial_id:F.key(previous.meta),target_s:target,observed_s:seconds,short:seconds<target,
      type:different?'between_conditions':'between_attempts',clock:'device_wall_observed'};
  }
  function stats(){
    const current=roster.filter(r=>r.meta.subject===p.subject&&r.meta.session===p.session&&r.meta.date===p.date&&r.meta.design_version===p.design_version);
    const count=new Set(current.filter(r=>emg?r.meta.raw_emg_present:r.meta.playable).map(r=>r.meta.condition+'/'+r.meta.trial)).size;
    $('stats').textContent='此裝置 '+count+'／'+(U.orders.length*C.trials_per_condition)+' 試次有原始檔；整合有效試次見分析頁'+(emg?' · '+current.filter(r=>!r.meta.raw_emg_present).length+' 筆待匯入':'');
  }
  function controls(){
    const lock=busy()||!!atRisk();
    for(const id of edit)$(id).disabled=lock;
    if(isFormal())$('series').disabled=true;
    $('start').disabled=lock||!F.valid(p)||!formalReady()||!emg&&!visibleCamera()||existing();
    $('stop').disabled=!active||stopping;
    $('previewStop').disabled=!active||stopping;$('previewStop').hidden=emg||!active;$('retryModel').disabled=loading||!!engine||emg||!stream;
    $('next').disabled=lock||!existing()&&!last?.confirmed;
    $('retake').disabled=lock;$('camera').disabled=opening||busy()||visibleCamera();$('reopen').disabled=opening||busy()||!stream;
    $('loadHistory').disabled=lock||!$('history').value;$('copy').disabled=!F.valid(p);$('signal').disabled=!$('emgInput').files[0];
    for(const b of document.querySelectorAll('[data-sync]'))b.disabled=!active||stopping||active.events.some(e=>e.event===b.dataset.sync);
    for(const b of document.querySelectorAll('[data-zone]'))b.disabled=lock||!visibleCamera();
    $('stopDiscomfort').disabled=!active||stopping;
    $('saveObservation').disabled=lock||!last?.saved;
  }
  async function refresh(){
    const ids=(await S.list()).filter(id=>id.startsWith('lite/')&&id.endsWith('/'+role));
    const records=await Promise.all(ids.map(id=>S.get(id)));roster=records.filter(Boolean).map(({id,name,meta})=>({id,name,meta}));
    const old=$('history').value;
    fill('history',[['','選擇已保存紀錄'],...roster.sort((a,b)=>b.meta.created_utc.localeCompare(a.meta.created_utc)).slice(0,100)
      .map(r=>[r.id,r.meta.date+' · '+r.name+(r.meta.partial?' · 不完整':emg&&!r.meta.raw_emg_present?' · 待匯入':'')])]);
    if(roster.some(r=>r.id===old))$('history').value=old;
    const rest=!busy()&&!timer&&!existing()?restBefore(p):null;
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
    presets();layout({...cfg,condition:F.orders[(sequence??1)-1][0],trial:1,attempt:1});
  };
  for(const id of ['condition','trial','attempt','date','session','station'])$(id).onchange=()=>{
    const cfg=selected();
    if(cfg.session!==p.session||cfg.setup_id!==p.setup_id||cfg.date!==p.date)presets();
    else{pickedEMG=null;$('emgInput').value='';}
    profiles[cfg.subject]={date:cfg.date,session:cfg.session,setup_id:cfg.setup_id};keep('hf047:profiles',profiles);layout(cfg);
  };
  $('subject').onchange=()=>{
    const subject=$('subject').value;
    presets();layout({...p,subject,...(profiles[subject]??{session:day().replaceAll('-','')+'-'+subject}),
      condition:F.orders[(order(subject)??1)-1][0],trial:1,attempt:1});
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
    try{engine=await HFLitePose.create(hardware);say('model','YOLO 就緒 · '+engine.backend.toUpperCase()+(engine.failures.length?' · 硬體後端失敗已改用 CPU':''),'good');}
    catch(e){say('model','YOLO 暫不可用，仍可錄影。'+e.message,'warn');}
    finally{loading=false;controls();}
  }
  async function openCamera(){
    if(busy()||opening)return;opening=true;controls();let opened;
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw Error('請用 HTTPS 或 localhost 並允許相機。');
      stream?.getTracks().forEach(t=>t.stop());stream=null;
      opened=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30},facingMode:{ideal:'environment'}}});
      stream=opened;video.srcObject=opened;video.muted=true;video.playsInline=true;await video.play();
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
    }catch(e){opened?.getTracks().forEach(t=>t.stop());stream=null;status('相機開啟失敗：'+e.message,'warn');$('cameraIndicator').textContent='相機不可用';}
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
    if(busy()||atRisk()||!F.valid(p)||!formalReady()||!emg&&!visibleCamera())return;
    starting=true;controls();
    try{
      if(isFormal()){
        await S.update('study048/G02/plan',r=>{
          if(!r?.plan||!U.equal(plan,r.plan))throw Error('研究設定已更新，請重新開啟量測頁。');
          return {...r,plan:{...r.plan,locked:{...r.plan.locked,[p.subject]:true}}};
        });
        plan=(await S.get('study048/G02/plan')).plan;
      }
      const cfg=structuredClone(snapshot(p)), id=idFor(cfg);
      if(await S.get(id).catch(()=>null))throw Error('此試次已有原件，請使用新重測編號。');
      if(!emg&&!visibleCamera())throw Error('相機未就緒，請重新啟用。');
      const start=stamp(),rest=restBefore(cfg,start.wall_observed_ms);
      const job={p:Object.freeze(cfg),id,uuid:crypto.randomUUID(),start,rest,events:[],rows:[],chunks:[],flags:new Set(),tracker:new F.Tracker(),
        zones:structuredClone(activeZones()),width:video.videoWidth||null,height:video.videoHeight||null,orientation:orientation(),
        camera:track()?.getSettings()??null,backend:engine?.backend??null,modelHash:engine?.hash??null,emg:pickedEMG};
      if(!emg){
        job.rec=recorder();job.rec.addEventListener('dataavailable',e=>{if(e.data.size)job.chunks.push(e.data);});
        job.rec.addEventListener('error',()=>interrupted('recorder_error'));
        job.done=new Promise(r=>job.rec.addEventListener('stop',()=>r(true),{once:true}));
        job.rec.start(1000);
      }
      active=job;pickedEMG=null;
      note(job,emg?'web_timer_start':'recording_start',emg?'operator_timer':'media_recorder',job.start.monotonic_time_ms);
      $('phase').textContent=emg?'網頁計時中':'錄影中';
      if(!emg){$('liveCount').textContent='已記錄 0 筆姿勢';$('cameraIndicator').textContent='● 錄影中';$('cameraPanel').classList.add('recording');$('cameraPanel').scrollIntoView({block:'start',behavior:'instant'});if(!engine&&!loading)loadModel();}
      status(emg?'請於 FlexVolt 開始錄製。網頁正在計時。':'原始影片錄製中。','good');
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
      const cfg=job.p, duration=job.stop.monotonic_time_ms-job.start.monotonic_time_ms, stem=F.stem(cfg,role);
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
      const partial=reason==='discomfort'||!emg&&(!playable||[...job.flags].some(x=>['camera_ended','camera_muted','camera_stalled','recorder_error','recorder_stop_failed',
        'recorder_final_chunk_timeout','camera_dimensions_changed','backgrounded'].includes(x)));
      const zoneMap=F.effectiveZones(job.zones,job.width,job.height);
      if(!zoneMap&&role==='side')job.flags.add('zones_missing');
      const meta={kind:'hf_lite_capture',software_version:F.version,research_method:'hf-lab-sop-formal-v2',...cfg,...U.metadata(cfg,role,new Date().toISOString()),role,view:role,operation_side:F.hand(cfg.subject),
        run_id:job.uuid,recording_stopped_for_discomfort:reason==='discomfort',stop_reason:reason,rest_before:job.rest,start:job.start,stop:job.stop,duration_ms:duration,width:job.width,height:job.height,
        camera:job.camera,device:navigator.userAgent,mime,raw_name:raw?.name??null,original_filename:original?.name??null,raw_emg_present:!!original,
        emg_processing_ok:job.emg?.processingOK??null,emg_sha256:original?await S.sha256(original):null,playable,partial,zones:job.zones,
        roi_snapshot:{schema_version:'roi-2',keys:U.roiKeys(cfg,role),width:job.width,height:job.height,orientation:job.orientation,points:job.zones},
        formal_segment_status:zoneMap&&role==='side'?'ready':role==='side'?'unavailable':'not_applicable',
        ...U.relative(F.condition(cfg).height,cfg.participant_setup),
        operator_observation:{status:'unobserved',deviations:reason==='discomfort'?['discomfort']:[],stop_reason:reason==='discomfort'?'discomfort':null},
        capture_quality_flags:[...job.flags],sync_status:'sync_unverified',video_time_basis:'monotonic media frame minus recorder start; compare file PTS in desktop replay',
        backend:job.backend??engine?.backend??null,model_sha256:job.modelHash??engine?.hash??null};
      const anchors=role==='side'?F.eventsFor(rows.filter(f=>f.quality==='valid'&&Number.isFinite(f.shrug_metric)&&!['video_seek_time','frame_index_fps_estimate'].includes(f.timestamp_source)).map(f=>({t:f.t,v:f.shrug_metric})),job.events,'video'):null;
      const seg=role==='side'?F.segmentsInWork(rows,zoneMap,F.workRanges(anchors,job.events,0,duration)):[];
      const cycles=LabAuto.acceptedCycles(seg).map(x=>({cycle:x.cycle,start_ms:x.start.t,end_ms:x.end.t,release_event:'wrist_target_entry_proxy'}));
      files.push(json('meta.json',meta),csv('events.csv',job.events,eventColumns),json('quality.json',{flags:[...job.flags],frame_metrics:q}),
        csv('cycles.csv',cycles,['cycle','start_ms','end_ms','release_event']));
      if(!emg)files.push(csv('frames.csv',rows,frameColumns));
      const record={id:job.id,name:cfg.design_version+'_'+stem+'.zip',meta,files};
      mount(record,raw);await persist(last);
    }catch(e){say('saveStatus','量測資料整理失敗：'+e.message,'warn');}
    finally{active=null;stopping=false;$('cameraPanel').classList.remove('recording');$('phase').textContent='量測已結束';controls();}
  }
  $('stop').onclick=$('previewStop').onclick=()=>stop();
  $('stopDiscomfort').onclick=()=>stop('discomfort');
  for(const b of document.querySelectorAll('[data-sync]'))b.onclick=()=>{
    if(!active||stopping||active.events.some(e=>e.event===b.dataset.sync))return;
    note(active,b.dataset.sync,'operator_hint');controls();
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
    last=item;
    const obs=record.meta.operator_observation??{};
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
    item.preparing=true;$('download').disabled=true;
    if(notice)say('saveStatus','正在準備 ZIP，完成後請按下載。');
    try{item.zip=URL.createObjectURL(await S.zip(item.record.files));}
    catch(e){if(last===item)say('saveStatus','ZIP 建立失敗，可逐一下載。'+e.message,'warn');}
    finally{item.preparing=false;if(last===item){$('download').disabled=false;$('download').textContent=item.zip?'下載本次 ZIP':'重試準備 ZIP';}}
  }
  async function persist(item){
    const {record}=item;
    try{
      await S.update(record.id,old=>{
        if(old&&old.meta.run_id!==record.meta.run_id)throw Error('已有相同試次的原始檔。請另外保存目前副本。');
        if(old?.meta.raw_emg_present&&old.meta.emg_sha256!==record.meta.emg_sha256)throw Error('已有不同 EMG 原件，原件已保留。');
        return record;
      });
      const check=await S.get(record.id);
      if(!check||check.meta.run_id!==record.meta.run_id||check.files.length!==record.files.length)throw Error('未能重新讀取保存內容');
      item.saved=true;$('retrySave').hidden=true;
      const m=record.meta;
      say('saveStatus',m.partial?'已保存可取得的資料 · ⚠ 影片不完整':emg&&!m.raw_emg_present?
        '✓ 已保存計時與事件；EMG 原始檔待匯入':'✓ 本機已保存並完成回讀。',m.partial?'warn':'good');
      try{await refresh();}catch(e){status('本次已保存，歷史清單尚未更新：'+e.message,'warn');}
    }catch(e){
      item.saved=false;$('retrySave').hidden=false;
      say('saveStatus','本機保存失敗：'+e.message+'。請匯出完整 ZIP 並核對，或重試保存。','warn');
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
        const meta={...old.meta,operator_observation:{...previous,...counts,status:choice==='unobserved'?'unobserved':'observed',
          deviations,notes:$('observationNotes').value.trim(),checked_utc:new Date().toISOString()}};
        return {...old,meta,files:old.files.map(f=>f.name==='meta.json'?json('meta.json',meta):f)};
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
    if(item.saved)await S.update(item.record.id,r=>r?.meta.run_id===item.record.meta.run_id?
      {...r,meta:{...r.meta,external_copy_operator_confirmed_utc:new Date().toISOString()}}:null).catch(()=>{});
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
    if(p.attempt<99){layout({...p,attempt:p.attempt+1});pickedEMG=null;$('emgInput').value='';status('已建立重測編號。');}
  };
  $('baseline').onclick=()=>{timer={end:performance.now()+1000*C.baseline_duration_s,name:'靜坐基線'};status('若需保存基線，請於 FlexVolt 錄製原檔。');};
  $('signal').onclick=async()=>{
    try{
      const e=F.readEMG(await $('emgInput').files[0].text());
      const rows=e.rows.filter(r=>r[0]<e.audit.start+10000);
      const values=[3,4].map(i=>HFAnalysis.mean(rows.map(r=>r[i]).filter(Number.isFinite)));
      status(e.audit.samples+' 點，各通道前段平均 '+values.map(v=>v?.toFixed(1)??'NA').join('／')+' µV。'+(F.processingCheck(e)?'設定相符。':'設定待複核。'));
    }catch(e){status('訊號格式待核對：'+e.message,'warn');}
  };
  $('emgInput').onchange=async()=>{
    const file=$('emgInput').files[0],serial=++readSerial;
    if(!file||!F.valid(p))return;
    const cfg={...p},id=idFor(cfg);
    try{
      const known=F.parseName(file.name);
      if(isFormal()&&!known)throw Error('請使用上方正式試次的 FlexVolt 檔名，才能核對原檔身分。');
      if(known&&(known.role!=='emg'||F.key(known)!==F.key(cfg)))throw Error('檔名屬於另一個試次。');
      let processingOK=false;
      try{processingOK=F.processingCheck(HFAnalysis.parseEMG(await file.text()));}catch{}
      if(serial!==readSerial||id!==idFor(p))return;
      const old=await S.get(id);
      if(serial!==readSerial||id!==idFor(p))return;
      if(active?.id===id)active.emg={file,processingOK};
      else if(!old)pickedEMG={file,processingOK};
      else{
        const name=F.stem(cfg,'emg')+'.'+(file.name.toLowerCase().endsWith('.csv')?'csv':'txt'),sha=await S.sha256(file);
        if(serial!==readSerial||id!==idFor(p))return;
        const meta={...old.meta,raw_name:name,original_filename:file.name,raw_emg_present:true,emg_processing_ok:processingOK,emg_sha256:sha};
        const raw={name,data:file};
        mount({...old,meta,files:[raw,...old.files.filter(f=>f.name!==old.meta.raw_name&&f.name!=='meta.json'),json('meta.json',meta)]},raw);
        await persist(last);
      }
      status(processingOK?'已確認讀取原始 EMG。':'已選原始 EMG；格式或處理設定待複核。',processingOK?'good':'warn');
    }catch(e){status(e.message,'warn');}finally{controls();}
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
      const seconds=Math.floor((now-active.start.monotonic_time_ms)/1000);
      $('elapsed').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
      if(!emg&&!stopping&&!document.hidden&&now-lastFrame>2500)interrupted('camera_stalled');
    }else if(timer){
      const left=Math.ceil((timer.end-now)/1000);
      $('phase').textContent=left>0?timer.name+' '+left+' 秒':timer.name+'已到';
      if(left<=0)timer=null;
    }
    if(!emg&&stream){
      const age=lastPose===null?Infinity:now-lastPose;
      if(age>450){$('angle').textContent='— · 等待新影格';canvas.classList.add('pose-stale');
        if(age>2000)cx.clearRect(0,0,canvas.width,canvas.height);
        say('livePose',loading?'YOLO 載入中':!engine?'YOLO 未就緒 · 可繼續錄影':pending?'YOLO 推論中 · 上次骨架已延遲':'YOLO 等待新影格','warn');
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
  fill('subject',F.people.map(x=>[x,x]));
  fill('designVersion',[['pilot-v2','補充前測 · pilot-v2'],['formal-v2','正式實驗 · formal-v2'],['pilot-v1','舊高度前測 · pilot-v1']]);
  fill('trial',Array.from({length:C.trials_per_condition},(_,i)=>[i+1,'R0'+(i+1)]));fill('attempt',Array.from({length:99},(_,i)=>[i+1,'A'+String(i+1).padStart(2,'0')]));
  fill('series',[['','尚未分配'],...F.orders.map((_,i)=>[i+1,'S'+(i+1)])]);
  layout(read('hf048:last-'+role,{subject:'P1',condition:'C1',trial:1,attempt:1,date:day(),session:day().replaceAll('-','')+'-P1',setup_id:'station-1',design_version:C.design_version}));
  S.get('study048/G02/plan').then(r=>{plan=r?.plan;if(!busy())layout(p);}).catch(e=>status('研究設定讀取失敗：'+e.message,'warn'));
  refresh().catch(e=>say('saveStatus','無法讀取本機紀錄：'+e.message,'warn'));
})();
