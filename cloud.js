/* Firebase Auth and RTDB management. Measurements remain local. */
(function startCloud(){
  'use strict';
  const C=HFCloudState,M=HFModes,panel=document.getElementById('cloudCenter');
  if(!panel)return;
  const intent=new URL(location.href);
  const dedicated=['leader','join'].includes(panel.dataset.role)||/\/receiver\.html$/.test(intent.pathname);
  if(intent.searchParams.get('quick')==='1'||!dedicated&&!C.roomOK(intent.searchParams.get('room'))&&intent.searchParams.get('team')!=='1'){
    panel.hidden=true;return;
  }
  if(!panel.dataset.assetsLoaded){
    panel.dataset.assetsLoaded='loading';
    const load=src=>new Promise(resolve=>{
      const script=document.createElement('script');script.src=src;
      script.onload=script.onerror=resolve;document.head.append(script);
    });
    Promise.all([load('cloud-config.js'),load('cloud-sdk.js')]).then(()=>{
      panel.dataset.assetsLoaded='yes';startCloud();
      window.dispatchEvent(new Event('hf-cloud-loaded'));
    });
    return;
  }
  const F=window.HFFirebase;
  const by=id=>document.getElementById(id);
  const rolePage=panel.dataset.role==='camera'?(new URLSearchParams(location.search).get('view')==='front'?'front':'side'):
    panel.dataset.role==='tools'?(new URLSearchParams(location.search).get('role')==='emg'?'emg':'data'):panel.dataset.role;
  const params=new URLSearchParams(location.search), urlRoom=params.get('room');
  const embedded=params.get('embedded')==='1'&&window.parent!==window;
  if(embedded)document.body.classList.add('embedded-role');
  const workspace=window.HFOwnerWorkspace;
  const requestedRole=params.get('workspace');
  let workspaceBooted=false;
  let session,room='',userid=null,connected=false,usingLocal=false,unsubs=[],view={},observed=null,member=null,me=null;
  let auth,db,flushing=false,presence=false,presenceToken=null,switchToken=0,lastSync=null,approved=false;
  let recentRoom=null, redirecting=false, publishing=false, changingSession=false, registeringReceipt=null, applyTask=null;
  let registeredPresence=null,applied=null,ackSnapshot=null,recordingSnapshot=null,flushTimer=null;
  const logKey='hf043:cloud_room', queue=HFCloudQueue;
  const snapshotOf=()=>observed&&{room,id:observed.control.id,rev:observed.control.rev,hash:observed.control.hash};
  const message=text=>{by('cloudMessage').textContent=text;};
  const path=(suffix='',roomId=room)=>F.ref(db,'rooms/'+roomId+(suffix?'/'+suffix:''));
  const isOwner=()=>!!me&&!me.isAnonymous&&view.meta?.owner===me.uid;
  const deviceKey='hf043:owner_device';
  const getDevice=()=>{const old=safeStorage.get(deviceKey);if(C.roomOK(old))return old;const id=C.random();safeStorage.set(deviceKey,id);return id;};
  let device;
  const actorFor=(role)=>isOwner()&&C.operatingRoles.includes(role)?C.ownerActor(role,device??=getDevice()):member?.role===role?me?.uid:null;
  const primary=(role,actor=actorFor(role))=>!!actor&&view.primary?.[role]===actor;
  const roleAccess=()=>view.meta?.open===true&&!!actorFor(rolePage);
  const isManager=()=>isOwner()||!!me&&!me.isAnonymous&&view.staffMine?.accepted===true&&view.staffMine.invitedBy===view.meta?.owner;
  const ownerRoom=()=>!!room&&!usingLocal&&isManager()&&view.meta.open;
  const leaderCloud=()=>rolePage==='leader'&&!!room&&!usingLocal&&!!me&&!me.isAnonymous;
  const parentActivity=()=>{if(embedded)window.parent.postMessage({type:'hf-role-activity'},location.origin);};
  const changingRoom=()=>{if(recordingSnapshot||workspace?.hasActive())throw Error('先完成並保存目前量測，再更換房間或登入狀態。');};
  const active=()=>view.control&&C.activePhases.includes(view.control.phase);
  const option=(val,label)=>new Option(label,val);
  const phase=()=>view.control?.phase;
  const net=()=>connected&&!usingLocal;
  const safeStorage={get(k){try{return localStorage.getItem(k);}catch{return null;}},set(k,x){try{localStorage.setItem(k,x);}catch{}}};
  const stamps=()=>F.serverTimestamp();
  const titles={side:'完成模型、相機與角度校驗，依指示錄製側面。',front:'完成模型、相機與角度校驗，依指示錄製正面。',
    emg:'依頁面檔名操作 FlexVolt。錄製、結束及備份由操作員回報。',data:'核對匯入來源與品質，保存本機批次結果。',
    helper:'核對料盒、場地與現場分工。',observer:'查看已發布的工作與進度。'};
  const cfg=window.HFCloudConfig;
  const usable=cfg&&['apiKey','authDomain','databaseURL','projectId','appId'].every(k=>typeof cfg[k]==='string'&&cfg[k]&&!cfg[k].includes('YOUR_'));
  panel.innerHTML='<details id="cloudOpen"><summary>即時實驗控制中心</summary><p id="cloudConnection" role="status"></p>'+
    '<p>房間只同步研究代號、工作設定及狀態。獨立的取放時間仍按影像與 EMG 的同步事件驗證。</p>'+
    '<div id="cloudForms"><div id="cloudCredentials"><label>負責人 Firebase 帳號<input id="cloudEmail" type="email" autocomplete="username"></label>'+
    '<label>密碼<input id="cloudPassword" type="password" autocomplete="current-password"></label><button type="button" id="cloudLogin">負責人登入</button></div>'+
    '<button type="button" id="cloudResume" hidden>繼續上次實驗</button><label>房間代碼<input id="cloudRoom" type="text" spellcheck="false" autocomplete="off"></label><label>加入角色<select id="cloudRole"></select></label>'+
    '<div class="buttons"><button type="button" id="cloudJoin">提出加入或開啟房間</button><button id="cloudStaffAccept" type="button" class="secondary" hidden>接受共同管理邀請</button><button type="button" id="cloudLeave" class="secondary" hidden>離開工作區</button><button type="button" id="cloudLogout" class="secondary">登出</button><button type="button" id="cloudLocal" class="secondary">切換本機／JSON 備援</button></div>'+
    '<div id="cloudCreate"><label>協作方式<select id="cloudCreateCollaboration"></select></label><label>房間量測模式<select id="cloudMode"></select></label><button type="button" id="cloudNew">建立房間</button></div></div>'+
    '<section id="cloudRoomView" hidden><h3 id="cloudRoomTitle"></h3><p id="cloudTask"></p><p id="cloudPlan"></p><p id="cloudVersions"></p><p id="cloudAwait"></p><p id="cloudModeStatus"></p>'+
    '<div id="cloudNames"></div><div id="cloudDevices"></div><details id="cloudDiagnostics" data-pro-only><summary>設定識別與稽核</summary><p id="cloudStamp"></p><p id="cloudRows"></p></details>'+
    '<div id="cloudOperator" hidden><button type="button" id="cloudPrepare">確認設定並回報就緒</button><div id="cloudRoutineReports" class="buttons"></div><details class="cloudAdvanced"><summary>個別回報與異常處理</summary><div class="buttons"><button type="button" data-report="ack">接收並確認版本</button><button type="button" data-report="ready">我的設備已準備</button><button type="button" data-report="recording">回報錄製開始</button><button type="button" data-report="ended">回報錄製結束</button><button type="button" data-report="saved">確認本機檔案已保存</button><button type="button" data-report="backed">確認另行備份完成</button><button type="button" data-report="fault">回報異常</button><button type="button" data-report="review">回報需複核</button></div></details></div>'+
    '<div id="cloudLeader" hidden><label>房間協作方式<select id="cloudCollaboration"></select></label><p id="cloudCollaborationHint"></p><details id="cloudTeam"><summary>邀請與分配組員</summary><div id="cloudInvitation"></div><div id="cloudMembers"></div></details><p id="cloudProgress"></p>'+
    '<div id="cloudRoleSwitch" class="buttons"></div><p id="cloudRoleHint" role="status"></p>'+
    '<details id="cloudRecovery"><summary>舊 MVC 房間恢復</summary><p id="cloudRecoveryState"></p><label>對應 FlexVolt 原件<input id="cloudRecoveryFile" type="file" accept=".txt,.csv"></label><label>核對原 session、操作者及原因<textarea id="cloudRecoveryReason"></textarea></label><button type="button" id="cloudArchiveMVC">保存事後證據，封存舊控制</button></details>'+
    '<details id="cloudStaff"><summary>共同負責人與安全交接</summary><label>對方 Firebase UID<input id="cloudStaffId" autocomplete="off"></label><button type="button" id="cloudStaffInvite">邀請共同管理</button><div id="cloudStaffList"></div></details>'+
    '<p>從設定精靈建立並發布。設備確認及準備完成後，再鎖定並宣布開始。</p><div class="buttons"><button type="button" id="cloudStartTeam">核對設備並宣布開始</button><button type="button" id="cloudFinish">完成本次並準備下一次</button><button type="button" id="cloudNext">發布下一預定次</button></div>'+
    '<details id="cloudManagement"><summary>進階階段與異常處理</summary><div class="buttons"><button type="button" id="cloudLock">確認必要設備並鎖定</button><button type="button" id="cloudRedoPlan">發布重測設定</button></div><label>狀態原因（取消或要求重測必填）<select id="cloudReason"></select></label><div class="buttons" id="cloudTransitions"></div></details>'+
    '<div class="buttons"><button type="button" id="cloudBackup">下載雲端管理紀錄</button><button type="button" id="cloudClose">關閉房間</button><button type="button" id="cloudPurge" class="danger">刪除已關閉的房間</button></div></div></section>'+
    '<p id="cloudMessage" role="status"></p><p id="cloudPending"></p><button type="button" id="cloudRetry" class="secondary" hidden>重新同步待傳紀錄</button> <a href="manual-cloud.html">房間與本機備援手冊</a></details>';
  for(const [key,label] of Object.entries(C.roles))by('cloudRole').add(option(key,label));
  for(const id of ['cloudCreateCollaboration','cloudCollaboration']){
    for(const [key,label] of Object.entries(C.collaboration))by(id).add(option(key,label));
    by(id).value='flex';
  }
  for(const [key,label] of Object.entries(M.modes))by('cloudMode').add(option(key,label));
  for(const [key,label] of Object.entries({none:'請選原因',equipment:'設備異常',quality:'品質不符',operator:'操作中斷',setup:'設定錯誤',network:'網路問題',other:'其他（另記本機）'}))by('cloudReason').add(option(key,label));
  by('cloudRole').value=C.roles[rolePage]?rolePage:'observer';
  if(rolePage==='leader'){
    by('cloudRole').closest('label').hidden=true;
    by('cloudJoin').textContent='開啟既有房間';
  }
  by('cloudMode').value=HFPlan.current()?.measurement_mode??'practice';
  by('cloudRoom').value=C.roomOK(urlRoom)?urlRoom:rolePage==='leader'?'':(safeStorage.get(logKey)||'');
  by('cloudCredentials').hidden=rolePage!=='leader';
  by('cloudCreate').hidden=true;
  if(urlRoom)by('cloudOpen').open=true;
  const switchMenu=document.createElement('details');
  switchMenu.className='owner-workspace-menu';
  switchMenu.hidden=true;
  switchMenu.innerHTML='<summary>切換負責人工作區</summary><div class="buttons"></div><p role="status"></p>';
  if(rolePage!=='leader')panel.before(switchMenu);
  for(const [role,label] of Object.entries({leader:'負責人管理',front:'正面攝影',side:'側面攝影',emg:'EMG／MVC',data:'資料整理',helper:'現場實驗協助'})){
    const control=button(switchMenu.querySelector('.buttons'),label,()=>{
      if(embedded){
        window.parent.postMessage({type:'hf-owner-workspace',role,room},location.origin);
        return;
      }
      if(recordingSnapshot||window.HFWizard?.captureBusy?.()||window.HFActiveEMG?.busy?.()){
        switchMenu.querySelector('[role=status]').textContent='此工作區仍在錄製或保存中，請完成後再切換。';return;
      }
      const url=new URL(pageLink('leader',room));
      if(role!=='leader')url.searchParams.set('workspace',role);
      location.assign(url.href);
    });
    if(role===rolePage)control.setAttribute('aria-current','page');
  }
  const error=e=>{
    const detail=e?.message||String(e);
    message('⚠ '+(/permission.?denied/i.test(detail)?'Firebase 拒絕操作。請核對房間權限、主要裝置、版本與目前階段。原始資料可在本機保存。':detail));
  };
  // These guards are also called by the original local recording workflow.
  function localVersionMatches(){
    if(observed?.config.measurement_mode==='practice'||rolePage==='data')return true;
    const p=rolePage==='emg'?window.HFActiveEMG?.plan():window.HFWizard?.plan();
    if(!p||p.measurement_id!==applied?.id||p.cloud_revision!==applied?.rev||p.cloud_hash!==applied?.hash||p.cloud_room!==room)return false;
    try{return C.canonical(C.planPayload(p,M))===C.canonical(observed.config);}catch{return false;}
  }
  function gate(){
    if(!room||usingLocal)return '';
    if(!net())return '雲端已斷線。錄製前須重新連線，或明確切換本機／JSON。';
    if(!roleAccess()||!primary(rolePage))return '等待負責人批准，並指定本角色的主要裝置。';
    if(!observed||!applied||!C.same(view.control,applied)||!C.same(view.control,ackSnapshot)||!localVersionMatches())return '設定尚未更新或未確認。';
    const states=view.reports?.[applied.id]?.[actorFor(rolePage)];
    if(phase()!=='recording'||!states?.ready)return '請先回報準備，等待負責人鎖定並宣布開始。';
    if(states.recording)return '本角色已開始過此量測。若需再錄，請由負責人發布重測。';
    return '';
  }
  window.HFCloud={gate,context:()=>recordingSnapshot??(usingLocal?null:applied),captureStarted:()=>{},
    report:async()=>false,enabled:()=>!!room&&!usingLocal,ownerRoom:()=>false};
  if(!usable){
    by('cloudConnection').textContent='⚠ 雲端尚未設定。可繼續使用本機與 JSON。';
    by('cloudForms').hidden=true;return;
  }
  if(!F){by('cloudConnection').textContent='⚠ 無法載入雲端套件，請使用本機或 JSON。';by('cloudForms').hidden=true;return;}
  try{
    session=F.initializeApp(cfg);auth=F.getAuth(session);db=F.getDatabase(session);
    if(cfg.emulator&&['localhost','127.0.0.1'].includes(location.hostname)&&cfg.projectId.startsWith('demo-')){
      F.connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
      F.connectDatabaseEmulator(db,'127.0.0.1',9000);
    }
  }catch(e){error(e);by('cloudConnection').textContent='⚠ Firebase 設定無法啟用，請使用本機或 JSON。';return;}
  function updateConnection(){
    by('cloudConnection').textContent=usingLocal?'本機／JSON 備援使用中':net()?
      '✓ Firebase 資料庫連線中'+(lastSync?' · 最後收到資料 '+lastSync.toLocaleTimeString('zh-TW'):' · 尚未收到房間資料'):
      '⚠ 資料庫離線或尚未連線。';
  }
  function assertOnline(){if(!net())throw Error('尚未連線，請稍後再試。');}
  const sessionActions=['cloudResume','cloudJoin','cloudNew','cloudLeave','cloudLogout','cloudLocal','cloudClose','cloudPurge'];
  const action=(id,callback)=>{
    const b=by(id), changesSession=sessionActions.includes(id);
    b.onclick=async()=>{
      if(b.disabled||changesSession&&changingSession)return;
      if(changesSession){changingSession=true;render();}
      b.disabled=true;
      try{await callback();}catch(e){error(e);}
      finally{if(changesSession)changingSession=false;b.disabled=false;render();}
    };
  };
  function pageLink(role,id){
    const rel={side:'capture.html?view=side',front:'capture.html?view=front',emg:'tools.html?role=emg',data:'tools.html',observer:'join.html',helper:'helper.html',leader:'leader.html'};
    const u=new URL(rel[role],location.href);u.searchParams.set('room',id);return u.href;
  }
  function inviteLink(id){const u=new URL('join.html',location.href);u.searchParams.set('room',id);return u.href;}
  async function deactivatePresence(){
    if(registeredPresence){try{await F.remove(registeredPresence);}catch{}}
    registeredPresence=null;presence=false;
  }
  async function setPresence(){
    const actor=actorFor(rolePage)??(rolePage==='join'&&!isOwner()&&member?me?.uid:null);
    if(!net()||!room||!actor||!view.meta?.open||presence||presenceToken||(isOwner()&&!primary(rolePage,actor)))return;
    const key=presenceToken=C.random(), ref=path('presence/'+actor+'/'+key);
    try{
      await F.onDisconnect(ref).remove();
      if(!connected||key!==presenceToken)return;
      await F.set(ref,stamps());
      if(key!==presenceToken){await F.remove(ref);return;}
      registeredPresence=ref;presence=true;
    }catch(e){if(net())error(e);}finally{if(key===presenceToken)presenceToken=null;}
  }
  const watched=['meta','control','plans','primary','presence','reports','history','artifacts'];
  function watchRoom(id){
    if(!C.roomOK(id))throw Error('請貼上完整房間代碼（32 個十六進位字元）。');
    if(room!==id){changingRoom();workspace?.reset();}
    switchToken++;const token=switchToken;
    if(net()&&registeredPresence)deactivatePresence();
    presenceToken=null;presence=false;
    unsubs.forEach(fn=>fn());unsubs=[];view={};room=id;member=null;applied=null;ackSnapshot=null;observed=null;usingLocal=false;
    by('cloudRoom').value=id;by('cloudOpen').open=true;
    if(rolePage!=='leader'&&!embedded&&me?.isAnonymous)safeStorage.set(logKey,id);
    const watch=(sub,callback)=>unsubs.push(F.onValue(path(sub),s=>{
      if(token!==switchToken)return;
      if(net())lastSync=new Date();
      callback(s.val());render();
    },e=>{if(token===switchToken&&!['PERMISSION_DENIED','permission-denied'].includes(e.code))error(e);}));
    function updateAccess(){
      if(approved||(!member&&!isManager()))return;
      approved=true;
      watched.filter(k=>k!=='meta').forEach(k=>watch(k,v=>{view[k]=v;observe();if(k==='primary'||k==='plans'){setPresence();scheduleFlush();}}));
      if(isManager()){watch('members',v=>view.members=v);watch('requests',v=>view.requests=v);}
      setPresence();flush();
    }
    approved=false;
    let staffWatching=false;
    if(!me.isAnonymous)watch('staff/'+me.uid,v=>{view.staffMine=v;updateAccess();});
    watch('meta',v=>{
      view.meta=v;updateAccess();setPresence();
      if(!staffWatching&&isOwner()){
        staffWatching=true;watch('staff',items=>view.staff=items);
        if(rolePage==='leader'&&safeStorage.get(recentKey(me.uid))!==id)remember(id,me.uid).catch(error);
      }
    });
    watch('members/'+me.uid,v=>{
      const was=member;member=v;
      if(v){updateAccess();setPresence();flush();F.get(path('meta',id)).then(s=>{if(token===switchToken){view.meta=s.val();setPresence();render();}}).catch(()=>{});}
      else if(was){presence=false;applied=null;ackSnapshot=null;observed=null;view={};approved=false;message('⚠ 此裝置的房間權限已撤銷。原始資料仍在本機。');}
    });
    watch('requests/'+me.uid,v=>view.request=v);
    render();
  }
  async function observe(){
    const c=view.control, entry=view.plans?.[c?.id], target=switchToken;
    if(!c||!entry||!net())return;
    try{
      if(entry.rev!==c.rev||entry.hash!==c.hash||await C.digest(entry.config)!==c.hash)throw Error('伺服器的設定內容與版本不符。');
      if(target!==switchToken||!C.same(c,view.control))return;
      observed={control:c,config:entry.config}; M.validate(entry.config);
      window.HFCloud.planView=()=>observed?{...observed.config,id:observed.control.id,room}:null;
      if(roleAccess()&&C.operatingRoles.includes(rolePage)&&!C.same(c,applied)&&!recordingSnapshot){
        if(entry.config.measurement_mode==='practice'||rolePage==='data'){
          applied=snapshotOf();
        }else{
          if(applyTask)return;
          const api=rolePage==='emg'?window.HFActiveEMG:window.HFWizard;
          if(!api?.applyCloud)return;
          if(rolePage!=='emg'&&!M.names(entry.config)[rolePage])return;
          const settings={...entry.config,cloud_room:room,measurement_id:c.id,cloud_revision:c.rev,cloud_hash:c.hash};
          applyTask=api.applyCloud(settings);
          try{await applyTask;}finally{
            applyTask=null;
            if(target!==switchToken||!C.same(c,view.control))queueMicrotask(observe);
          }
          if(target!==switchToken||!C.same(c,view.control))return;
          applied=snapshotOf();
        }
        if(view.reports?.[c.id]?.[actorFor(rolePage)]?.ack)ackSnapshot=applied;
      }
      const actor=actorFor(rolePage);
      if(applied&&C.same(c,applied)&&actor&&primary(rolePage,actor)&&!view.reports?.[c.id]?.[actor]?.received&&registeringReceipt!==c.id){
        registeringReceipt=c.id;
        report('received',applied).catch(e=>{if(net())error(e);}).finally(()=>{if(registeringReceipt===c.id)registeringReceipt=null;});
      }
      lastSync=new Date();render();
    }catch(e){if(net())error(e);}
  }
  F.onValue(F.ref(db,'.info/connected'),s=>{
    connected=s.val()===true;
    if(connected){setPresence();observe();flush();}
    else{presenceToken=null;presence=false;registeredPresence=null;}
    render();
  });
  const recentKey=uid=>'hf043:recent_owner:'+uid;
  async function loadRecent(user){
    const stored=safeStorage.get(recentKey(user.uid));
    if(me?.uid!==user.uid)return;
    recentRoom=C.roomOK(stored)?stored:null;
    render();
    try{
      const remote=(await F.get(F.ref(db,'ownerRecent/'+user.uid))).val()?.room;
      if(me?.uid===user.uid&&!room&&C.roomOK(remote)){recentRoom=remote;render();}
    }catch{}
  }
  async function remember(id,uid){
    recentRoom=id;safeStorage.set(recentKey(uid),id);
    if(rolePage==='leader'){
      const link=new URL(location.href);link.searchParams.set('room',id);history.replaceState(null,'',link);
    }
    try{await F.set(F.ref(db,'ownerRecent/'+uid),{room:id,at:stamps()});}
    catch(e){if(room===id)message('⚠ 房間已開啟。最近使用紀錄目前只存於本瀏覽器。'+e.message);}
  }
  F.onAuthStateChanged(auth,user=>{
    me=user;
    if(!user){userid=null;room='';view={};recentRoom=null;unsubs.forEach(fn=>fn());unsubs=[];render();return;}
    if(user.uid!==userid){
      userid=user.uid;
      const requested=new URL(location.href).searchParams.get('room');
      const id=C.roomOK(requested)?requested:rolePage==='leader'?null:by('cloudRoom').value.trim();
      if(C.roomOK(id)&&room!==id)watchRoom(id);
      if(rolePage==='leader'&&!user.isAnonymous)loadRecent(user);
    }
    render();
  });
  async function audit(action,target,id=room){await F.set(path('audit/'+C.random(),id),{at:stamps(),action,target});}
  async function openOwned(id){
    if(room!==id)changingRoom();
    if(!me||me.isAnonymous)throw Error('請先登入負責人帳號。');
    if(!connected)throw Error('尚未連線，請稍後再試。');
    const uid=me.uid;
    const meta=(await F.get(path('meta',id)).catch(()=>null))?.val();
    const staffMine=meta?.owner!==uid?(await F.get(path('staff/'+uid,id)).catch(()=>null))?.val():null;
    if(me?.uid!==uid)throw Error('登入身分已變更，請重新開啟。');
    if(meta?.owner!==uid&&(!staffMine?.accepted||staffMine.invitedBy!==meta?.owner)){
      if(staffMine?.accepted===false){by('cloudStaffAccept').hidden=false;message('已發現共同管理邀請，請明確接受。');return;}
      throw Error('找不到此帳號可管理的房間。請核對房間代碼。');
    }
    if(room!==id)watchRoom(id);
    usingLocal=false;view.meta=meta;view.staffMine=staffMine;
    if(meta.owner===uid)await remember(id,uid);
    else{const link=new URL(location.href);link.searchParams.set('room',id);history.replaceState(null,'',link);}
    message('✓ 已開啟原有實驗房間。');
    return meta;
  }
  action('cloudResume',()=>openOwned(recentRoom));
  action('cloudStaffAccept',async()=>{
    assertOnline();if(!me||me.isAnonymous)throw Error('請使用持續身分登入。');
    const tid=by('cloudRoom').value.trim();if(!C.roomOK(tid))throw Error('請輸入有效房間代碼。');
    await F.update(path('staff/'+me.uid,tid),{accepted:true});
    by('cloudStaffAccept').hidden=true;await openOwned(tid);
  });
  action('cloudStaffInvite',async()=>{
    assertOnline();if(!isOwner()||active())throw Error('須由原負責人在量測鎖定前管理邀請。');
    const uid=by('cloudStaffId').value.trim();
    if(!/^[\w-]{1,128}$/.test(uid)||uid===me.uid)throw Error('請輸入對方的 Firebase UID。');
    await F.set(path('staff/'+uid),{invitedBy:me.uid,accepted:false,at:stamps()});
    await audit('staff_invite',uid);message('已發出邀請，對方需以自己的非匿名帳號接受。');
  });
  action('cloudLogin',async()=>{
    const user=await F.signInWithEmailAndPassword(auth,by('cloudEmail').value.trim(),by('cloudPassword').value);
    by('cloudPassword').value='';me=user.user;message('✓ 已向 Firebase 驗證負責人帳號。');
  });
  action('cloudNew',async()=>{
    assertOnline();changingRoom();if(!me||me.isAnonymous)throw Error('請先用持續身分的 Firebase 帳號登入。');
    message('正在建立房間…');
    const id=C.random();
    await F.set(F.ref(db,'rooms/'+id+'/meta'),{owner:me.uid,mode:by('cloudMode').value,open:true,at:stamps(),collaboration:by('cloudCreateCollaboration').value});
    await openOwned(id);await audit('create',me.uid,id);message('✓ 伺服器已建立房間。');
  });
  by('cloudCollaboration').onchange=async()=>{
    try{
      assertOnline();
      if(!isOwner())throw Error('只有房間負責人可更新協作方式。');
      await F.update(path('meta'),{collaboration:by('cloudCollaboration').value});
      message('✓ Firebase 已確認協作方式。');
    }catch(e){error(e);render();}
  };
  action('cloudJoin',async()=>{
    const id=by('cloudRoom').value.trim().toLowerCase();
    if(id!==room)changingRoom();
    if(!C.roomOK(id))throw Error('房間代碼須為 32 個十六進位字元。');
    if(rolePage==='leader')return openOwned(id);
    if(!me)me=(await F.signInAnonymously(auth)).user;
    usingLocal=false;
    if(room!==id)watchRoom(id);
    assertOnline();
    const result=await F.get(path('meta',id)).then(s=>s.val()).catch(()=>null);
    if(result?.owner===me.uid){view.meta=result;message('✓ 以負責人身分開啟。');return;}
    const approval=await F.get(path('members/'+me.uid)).then(s=>s.val()).catch(()=>null);
    if(approval){member=approval;await setPresence();message('✓ 此裝置已批准。');return;}
    const existing=await F.get(path('requests/'+me.uid)).then(s=>s.val());
    if(!existing)await F.set(path('requests/'+me.uid),{role:by('cloudRole').value,at:stamps()});
    message('✓ 伺服器已收到加入請求。等待負責人批准。');
  });
  action('cloudLeave',async()=>{
    changingRoom();
    if(connected)await deactivatePresence();
    location.assign(new URL('index.html',location.href).href);
  });
  action('cloudLogout',async()=>{
    changingRoom();workspace?.reset();
    if(connected)await deactivatePresence();
    const link=new URL(location.href);link.searchParams.delete('room');history.replaceState(null,'',link);
    await F.signOut(auth);userid=null;by('cloudRoom').value='';safeStorage.set(logKey,'');message('已登出。');
  });
  action('cloudLocal',async()=>{
    changingRoom();workspace?.reset();
    if(usingLocal){usingLocal=false;F.goOnline(db);setPresence();observe();flush();message('已恢復雲端模式，等待伺服器回應。');return;}
    if(connected)await deactivatePresence();
    usingLocal=true;
    message('已切換本機／JSON。請用原有流程選擇本次設定；與負責人核對試次及重測，以免重複收案。');
  });
  async function publish(config,expectedRoom=room){
    if(!expectedRoom||expectedRoom!==room)throw Error('目前房間已變更，請重新確認設定。');
    assertOnline();if(!ownerRoom())throw Error('需要開啟由你負責、仍啟用的房間。');
    if(publishing)throw Error('正在等待本次發布結果。');
    publishing=true;
    try{
    if(!config||view.meta.mode!==config.measurement_mode)throw Error('先建立與房間相同量測模式的本機設定。');
    if(config.measurement_mode==='formal'&&!config.clearance?.passed)throw Error('正式模式須先匯入及確認本次品質證據。');
    if(view.control&&!C.terminal.includes(phase()))throw Error('先完成、要求重測或取消當次量測。');
    const roomId=room, original=view.control;
    if(original){const last=original;const marker=path('history/'+last.id+'/'+last.phase,roomId);if(!(await F.get(marker)).exists())await F.set(marker,{at:stamps(),step:last.step,reason:last.reason});}
    const configSafe=C.planPayload(config,M), hash=await C.digest(configSafe), id=C.random(), rev=(original?.rev??0)+1;
    await F.set(path('plans/'+id,roomId),{rev,hash,config:configSafe,at:stamps()});
    const result=await F.runTransaction(path('control',roomId),old=>{
      if(old!==null&&(!original||!C.same(old,original)||old.step!==original.step))return;
      return {id,rev,hash,phase:'published',step:0,reason:'none',at:stamps()};
    },{applyLocally:false});
    if(!result.committed)throw Error('另一裝置已更新房間。未覆寫既有量測。');
    await F.set(path('history/'+id+'/published',roomId),{at:stamps(),step:0,reason:'none'});
    await F.set(path('timeline/'+id+'/0',roomId),{at:stamps(),phase:'published',reason:'none'});
    message('✓ 伺服器已發布第 '+rev+' 版。');
    return {room:roomId,id,rev,hash};
    }finally{publishing=false;render();}
  }
  window.HFCloud.publish=publish;
  window.HFCloud.ownerRoom=()=>leaderCloud()?room:null;
  action('cloudNext',()=>{
    if(phase()!=='complete')throw Error('本次完成後才能發布下一個預定試次。');
    const p=observed.config;
    if(p.measurement_mode==='mvc'&&(p.mvc_round===3||p.mvc_grouping==='series')){
      const muscle=p.muscle==='AD'?'UT':'AD';
      const next={...p,muscle,mvc_round:1,mvc_attempt:1};
      if(C.modeProgress(next,view.plans,view.history))throw Error('另一肌群已有蒐集紀錄。請在設定精靈確認下一個量測。');
      return publish(next);
    }
    return publish(C.advancePlan(p));
  });
  action('cloudRedoPlan',()=>{
    if(!['redo','cancelled'].includes(phase()))throw Error('先標記取消或需重測，並保留原因。');
    return publish(C.advancePlan(observed.config,true));
  });
  async function transition(next,current=view.control){
    assertOnline();const roomId=room;
    const reason=next==='archived'?'missing_recording':by('cloudReason').value;
    const destination=C.change(current,next,reason==='none'?'':reason,stamps());
    const result=await F.runTransaction(path('control',roomId),old=>old===null||C.same(old,current)&&old.step===current.step?destination:undefined,{applyLocally:false});
    if(!result.committed)throw Error('設定或階段已更新。請重新核對所有裝置。');
    const historyRef=path('history/'+current.id+'/'+next,roomId);
    if(!(await F.get(historyRef)).exists())await F.set(historyRef,{at:stamps(),step:destination.step,reason:destination.reason});
    await F.set(path('timeline/'+current.id+'/'+destination.step,roomId),{at:stamps(),phase:next,reason:destination.reason});
    by('cloudReason').value='none';message('✓ 伺服器已確認「'+C.states[next]+'」。');
    return {...destination,at:Date.now()};
  }
  action('cloudStartTeam',async()=>{
    const currentRoom=room;
    let state=view.control;
    if(!ownerRoom()||!['published','ready','locked'].includes(state?.phase))throw Error('請先發布並等本次設備確認設定及準備。');
    for(const [previous,next] of [['published','ready'],['ready','locked'],['locked','recording']]){
      if(state.phase!==previous)continue;
      if(currentRoom!==room)throw Error('房間已切換，請回原房間確認設定。');
      state=await transition(next,state);
    }
  });
  action('cloudLock',async()=>{
    const currentRoom=room, current=view.control;
    if(!ownerRoom()||!['published','ready'].includes(current?.phase))throw Error('請先發布並確認本次必要設備。');
    const ready=current.phase==='published'?await transition('ready',current):current;
    if(currentRoom!==room)throw Error('房間已切換，請回原房間確認設定。');
    await transition('locked',ready);
  });
  function missingSaved(p,reports,files){
    return C.requirements(p).filter(role=>{
      const actor=view.primary?.[role], stages=reports?.[actor];
      if(p.measurement_mode!=='mvc')return !stages?.saved;
      if(p.mvc_grouping==='series')return !stages?.saved||['mvc1','mvc2','mvc3','ref','pack'].some(k=>!files?.[actor]?.[k]?.localSaved);
      if(p.mvc_round<3)return !stages?.mvic&&!stages?.saved;
      return !stages?.saved||!stages?.mvic||!files?.[actor]?.ref?.localSaved||!files?.[actor]?.pack?.localSaved;
    });
  }
  action('cloudFinish',async()=>{
    assertOnline();
    const currentRoom=room, initial=view.control, config=observed?.config;
    if(!ownerRoom()||!config||!C.same(initial,observed.control)||!['recording','saving','review'].includes(initial.phase))
      throw Error('請確認本次設定已開始量測，並等必要設備保存。');
    const [reports,files]=await Promise.all(['reports','artifacts'].map(s=>F.get(path(s+'/'+initial.id)).then(x=>x.val())));
    if(room!==currentRoom||!C.same(initial,view.control))throw Error('量測設定已變更，請重新核對。');
    const missing=missingSaved(config,reports,files);
    if(missing.length)throw Error('等候保存與核對：'+missing.map(r=>C.roles[r]).join('、')+'。原始資料請留在來源裝置。');
    let status=initial;
    for(const next of ['saving','review','complete'].slice(['recording','saving','review'].indexOf(initial.phase))){
      if(room!==currentRoom)throw Error('房間已切換，請返回原房間查看進度。');
      status=await transition(next,status);
    }
    message('✓ Firebase 已確認完成本次蒐集。請確認下一次設定後發布。');
    by('cloudNext').focus();
  });
  action('cloudArchiveMVC',async()=>{
    assertOnline();
    const c=view.control,p=observed?.config, actor=view.primary?.emg, roomId=room;
    if(!isOwner()||!p||p.measurement_mode!=='mvc'||!['recording','saving'].includes(c?.phase)||view.reports?.[c.id]?.[actor]?.recording)
      throw Error('這個操作需要房間負責人及一筆缺少個別錄製回報的舊 MVC。');
    const file=by('cloudRecoveryFile').files[0], reason=by('cloudRecoveryReason').value.trim();
    const identified=file?.name.match(/^(P[1-6])_MVC_(AD|UT)_0([1-3])_A(\d\d)\.(txt|csv)$/i);
    if(!reason||!identified||identified[1].toUpperCase()!==p.subject||identified[2].toUpperCase()!==p.muscle||
      +identified[3]!==p.mvc_round||+identified[4]!==p.mvc_attempt)throw Error('原件和本次受測者、肌群、收縮次數或嘗試不同，或未填核對依據。');
    const emg=HFAnalysis.parseEMG(await file.text());
    if((emg.meta.session??emg.meta.session_id??p.session)!==p.session)throw Error('原件貼片與設定不符。');
    const sig=JSON.parse(emg.signature), rms=sig.filters.find(x=>x.type==='RMS')?.params?.windowSize?.value,
      offset=sig.filters.find(x=>x.type==='Offset')?.params?.offset?.value??0;
    if(sig.frequency!==p.processing.frequency||+rms!==p.processing.rms||+offset!==p.processing.offset)throw Error('處理設定與房間量測不符。');
    const source_hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');
    const record={kind:'offline_mvc_recovery',by:me.uid,source_hash,rev:c.rev,hash:c.hash};
    await LabStorage.update('mvc045/recovery/'+roomId+'/'+c.id,previous=>{
      if(previous&&previous.meta.source_hash!==source_hash)throw Error('這筆量測已有另一份事後證據，請核對原件，不可覆寫。');
      return previous??{name:file.name,files:[{name:file.name,data:file}],meta:{...record,room:roomId,id:c.id,
        subject:p.subject,muscle:p.muscle,session:p.session,phase:c.phase,review_status:'pending',reason,observed_utc:new Date().toISOString()}};
    });
    if(roomId!==room||!C.same(c,view.control))throw Error('本機原件已保存；房間已變更，請回原活頁核對。');
    const ref=path('mvcRecoveries/'+c.id);
    const existing=(await F.get(ref)).val();
    if(existing?.source_hash&&existing.source_hash!==source_hash)throw Error('Firebase 有另一份證據。請保留本機原件並聯絡負責人。');
    if(!existing)await F.set(ref,{...record,at:stamps()});
    await transition('archived',c);
    message('控制狀態已封存。研究原始資料已保存，請在離線 MVC 工作區複核。');
  });
  action('cloudBackup',async()=>{
    assertOnline();if(!isManager())throw Error('需要負責人權限。');
    const data=(await F.get(path())).val();
    HFPlan.download('HF043_房間_'+room+'_管理備份.json',data);message('✓ 已下載管理備份。');
  });
  action('cloudClose',async()=>{
    assertOnline();if(!isOwner())throw Error('需要負責人權限。');
    if(view.control&&!C.terminal.includes(phase()))throw Error('先完成或取消當次量測。');
    const opening=!view.meta.open;await F.update(path('meta'),{open:opening});
    await audit(opening?'reopen':'close',me.uid);
    message('✓ 房間狀態已由伺服器更新。');
  });
  action('cloudPurge',async()=>{
    assertOnline();if(!isOwner()||view.meta.open)throw Error('先關閉房間。');
    if(!confirm('確定已備份管理紀錄並永久刪除這個雲端房間？'))return;
    const id=room,uid=me.uid;workspace?.reset();await F.remove(path());
    if(recentRoom===id){recentRoom=null;safeStorage.set(recentKey(uid),'');await F.remove(F.ref(db,'ownerRecent/'+uid));}
    room='';view={};unsubs.forEach(fn=>fn());unsubs=[];safeStorage.set(logKey,'');message('已刪除雲端房間。');
  });
  async function send(item){
    const actor=item.actor??item.uid;
    const suffix=item.slot?'artifacts/'+item.snapshot.id+'/'+actor+'/'+item.slot+'/'+item.stage:
      'reports/'+item.snapshot.id+'/'+actor+'/'+item.stage;
    const ref=path(suffix,item.snapshot.room);
    const data={rev:item.snapshot.rev,hash:item.snapshot.hash,role:item.role,at:stamps()};
    if(item.slot)Object.assign(data,{file:item.file},item.proof);
    try{
      if(item.slot||['mvic','saved'].includes(item.stage)&&view.plans?.[item.snapshot.id]?.config?.measurement_mode==='mvc'){
        const result=await F.runTransaction(ref,old=>old===null?data:undefined,{applyLocally:false});
        if(!result.committed)throw Error('已有保存紀錄，正在核對原紀錄。');
      }else await F.set(ref,data);
    }
    catch(e){
      const existing=await F.get(ref).then(s=>s.val()).catch(()=>null);
      if(existing?.rev!==item.snapshot.rev||existing.hash!==item.snapshot.hash||existing.role!==item.role||(item.slot&&(existing.file!==item.file||existing.first!==item.proof?.first||existing.second!==item.proof?.second||existing.attempt!==item.proof?.attempt)))throw e;
    }
    await queue.delete(item.key);
    if(!item.slot&&item.stage==='saved'&&item.role==='emg'&&view.plans?.[item.snapshot.id]?.config?.measurement_mode==='mvc')
      window.HFCollect?.retry?.();
    if(!item.slot&&['mvic','saved'].includes(item.stage)&&item.role===rolePage&&recordingSnapshot?.id===item.snapshot.id){
      recordingSnapshot=null;parentActivity();observe();
    }
    if(item.stage==='ack'&&item.role===rolePage&&room===item.snapshot.room&&me?.uid===item.uid&&C.same(view.control,item.snapshot))ackSnapshot=item.snapshot;
  }
  function scheduleFlush(){clearTimeout(flushTimer);flushTimer=setTimeout(()=>flush(),180);}
  async function flush(){
    if(!room||!net()||(!member&&!isOwner())||flushing)return;
    flushing=true;
    try{
      const rows=(await queue.list()).filter(x=>x.uid===me.uid&&x.snapshot.room===room).sort((a,b)=>{
        const rank=x=>x.slot?5+HFPlan.cloudFileStates().indexOf(x.stage)/10:C.reportOrder.indexOf(x.stage)+(C.reportOrder.indexOf(x.stage)>=5?1:0);
        return rank(a)-rank(b)||a.queued-b.queued;
      });
      let count=0,blocked=0;
      for(const item of rows){
        if(!net()||room!==item.snapshot.room||me?.uid!==item.uid)break;
        if(actorFor(item.role)!==(item.actor??item.uid)||!primary(item.role)||view.plans?.[item.snapshot.id]?.hash!==item.snapshot.hash){blocked++;continue;}
        try{await send(item);if(item.stage==='ended'&&item.role==='emg')window.HFCollect?.seal(item.snapshot);count++;}catch(e){blocked++;if(net())error(e);}
      }
      by('cloudRetry').hidden=!blocked;
      by('cloudPending').textContent=(count?'✓ 已確認 '+count+' 項待同步紀錄。 ':'')+(blocked?'⚠ '+blocked+' 項待同步或權限不符。保留於此裝置。':'');
    }catch(e){error(e);}
    finally{flushing=false;render();}
  }
  async function report(stage,snap=recordingSnapshot??applied,{strict=false,beforeStart=false}={}){
    const actor=actorFor(rolePage);
    if(!snap||!room||snap.room!==room||usingLocal||!me||!actor||!primary(rolePage,actor))return false;
    if(['received','ack','ready','recording','review','passed','withdrawn'].includes(stage))assertOnline();
    if(stage==='ack'&&(!applied||!C.same(view.control,applied)||!localVersionMatches()))throw Error('先收到並套用同一份已發布設定。');
    if(stage==='ready'&&['side','front'].includes(rolePage)&&observed?.config.measurement_mode!=='practice'){const reason=window.HFWizard?.cloudReady();if(reason)throw Error(reason);}
    if(stage==='ready'&&(!C.same(view.control,ackSnapshot)||!C.same(view.control,applied)||!localVersionMatches()))throw Error('先確認目前設定版本。');
    if(stage==='recording'&&gate())throw Error(gate());
    if(stage==='recording'){recordingSnapshot=snap;parentActivity();}
    const item={snapshot:snap,stage,role:rolePage,uid:me.uid,actor,queued:Date.now(),key:[room,snap.id,actor,stage].join('/')};
    await queue.save(item);
    if(net()){
      try{
        await send(item);
        if(rolePage==='emg'&&stage==='recording')window.HFCollect?.arm(view.plans?.[snap.id]?.config,snap);
        if(rolePage==='emg'&&stage==='ended')window.HFCollect?.seal(snap);
        if(stage!=='received')message('✓ 伺服器已確認「'+C.status[stage]+'」。');}
      catch(e){
        if(beforeStart&&stage==='recording'){
          await queue.delete(item.key);
          if(recordingSnapshot?.id===snap.id){recordingSnapshot=null;parentActivity();}
          message('⚠ Firebase 尚未允許開始計時。'+e.message);
        }else{
          message('⚠ 伺服器尚未接受，已保存在此裝置。'+e.message);by('cloudRetry').hidden=false;
        }
        if(strict)throw e;return false;
      }
    }else {by('cloudRetry').hidden=false;message('⚠ 資料庫離線，回報已存在本機等待同步。');if(strict)throw Error('Firebase 離線，回報已在此裝置等待同步。');}
    return true;
  }
  window.HFCloud.report=report;
  action('cloudPrepare',async()=>{
    if(!applied||!C.same(view.control,applied))throw Error('目前設定仍未同步，請等頁面確認版本。');
    const snap={...applied};
    if(!C.same(snap,ackSnapshot)&&!await report('ack',snap,{strict:true}))throw Error('目前裝置未獲授權確認版本。');
    if(rolePage!=='data'&&!await report('ready',snap,{strict:true}))throw Error('目前裝置未獲授權回報準備。');
  });
  action('cloudRetry',async()=>{assertOnline();await flush();});
  function roomFileRecords(p){
    if(!observed)return [];
    const payload=C.planPayload(p,M);
    const ids=p.measurement_mode==='mvc'?Object.keys(view.plans??{}).filter(id=>sameMVC(payload,view.plans[id].config)):[observed.control.id];
    const results=[];
    for(const id of ids)for(const [actor,slots] of Object.entries(view.artifacts?.[id]??{}))
      for(const [slot,states] of Object.entries(slots))for(const [status,record] of Object.entries(states))
        results.push({slot,status,file:record.file,mine:actor===actorFor(record.role),role:record.role});
    return results;
  }
  function sameMVC(a,b){
    if(a?.measurement_mode!=='mvc'||b?.measurement_mode!=='mvc')return false;
    const group=({mvc_round,mvc_attempt,...p})=>C.canonical(p);
    return group(a)===group(b);
  }
  async function sendFile(snap,slot,file,stage,proof){
    const actor=actorFor(rolePage);
    if(!snap||snap.room!==room||!me||usingLocal||!actor||!primary(rolePage,actor))throw Error('此裝置沒有對應房間及角色的主要裝置權限。');
    if(!/^[A-Za-z0-9_-]{1,94}\.(?:txt|zip|json)$/.test(file)||!Object.hasOwn(HFPlan.fileLabels,stage))throw Error('檔名或保存狀態不符合雲端格式。');
    const item={snapshot:snap,stage,slot,file,...(proof?{proof}:{}),role:rolePage,uid:me.uid,actor,queued:Date.now(),key:[room,snap.id,actor,slot,stage].join('/')};
    await queue.save(item);
    if(!net()){by('cloudRetry').hidden=false;throw Error('Firebase 離線，紀錄已留在此裝置等待重送。');}
    try{await send(item);}catch(e){by('cloudRetry').hidden=false;throw e;}
  }
  window.HFCloud.seriesStarted=p=>{
    const actor=actorFor('emg'), previous=view.reports?.[p.measurement_id]?.[actor]?.recording;
    return !!(rolePage==='emg'&&primary('emg',actor)&&p.cloud_room===room&&phase()==='recording'&&
      view.control?.id===p.measurement_id&&previous?.rev===p.cloud_revision&&previous.hash===p.cloud_hash);
  };
  async function syncSeries(p,sets,bundle,records,actor){
    const snap={room,id:p.measurement_id,rev:p.cloud_revision,hash:p.cloud_hash};
    if(!view.reports?.[snap.id]?.[actor]?.recording)throw Error('缺少整組 EMG 錄製回報。請保留本機收縮，並用既有原件事後核對。');
    const complete=!!bundle&&sets.every(Boolean), errors=[];
    async function attempt(fn){
      try{if(await fn()===false)throw Error('Firebase 未接受回報');}
      catch(e){errors.push(e.message);}
    }
    if(complete&&!view.reports?.[snap.id]?.[actor]?.ended)await attempt(()=>report('ended',snap,{strict:true}));
    for(const entry of sets.filter(Boolean)){
      const slot='mvc'+entry.trial;
      for(const status of HFPlan.cloudFileStates())
        if(records.some(r=>r.slot===slot&&r.file===entry.canonical&&r.status===status))
          await attempt(()=>sendFile(snap,slot,entry.canonical,status,{attempt:entry.attempt}));
    }
    if(complete){
      for(const [slot,file] of [['ref',M.names(p).ref],['pack',M.names(p).pack]])
        for(const status of HFPlan.cloudFileStates())
          if(records.some(r=>r.slot===slot&&r.file===file&&r.status===status))await attempt(()=>sendFile(snap,slot,file,status));
      await attempt(()=>report('saved',snap,{strict:true}));
      for(const [evidence,stage] of [['manualBackup','backed'],['receiverVerified','collected']])
        if(records.some(r=>r.slot==='pack'&&r.status===evidence))await attempt(()=>report(stage,snap,{strict:true}));
    }
    if(errors.length)throw Error([...new Set(errors)].join('；'));
  }
  window.HFCloud.syncMVC=async(p,sets,bundle)=>{
    if(!p.measurement_id)return;
    if(p.cloud_room!==room||usingLocal)throw Error('請開啟原房間後重新同步。');
    const payload=C.planPayload(p,M), actor=actorFor('emg');
    if(rolePage!=='emg'||!primary('emg',actor))throw Error('請使用此房間的 EMG 主要裝置同步。');
    const records=HFPlan.fileRecords(p), stages=HFPlan.cloudFileStates(), proof={};
    if(p.mvc_grouping==='series')return syncSeries(p,sets,bundle,records,actor);
    for(const entry of sets.filter(Boolean)){
      const candidates=Object.entries(view.plans??{}).filter(([id,r])=>sameMVC(payload,r.config)&&
        r.config.mvc_round===entry.trial&&r.config.mvc_attempt===entry.attempt&&view.reports?.[id]?.[actor]?.recording&&
        !view.history?.[id]?.redo&&!view.history?.[id]?.cancelled&&
        (!entry.measure||entry.measure.id===id&&C.same({id,...r},entry.measure)&&entry.measure.room===room));
      if(candidates.length!==1)throw Error('第 '+entry.trial+' 次缺少唯一的雲端錄製或設定紀錄。請負責人核對房間、版本及當時的 EMG 主要裝置。');
      const [id,r]=candidates[0];
      const snap={room,id,rev:r.rev,hash:r.hash};
      if(!view.reports?.[id]?.[actor]?.ended&&(!await report('ended',snap,{strict:true})||!net()))throw Error('第 '+entry.trial+' 次錄製結束未獲 Firebase 確認。請檢查連線或權限後重送。');
      const slot='mvc'+entry.trial;
      await sendFile(snap,slot,entry.canonical,'localSaved');
      for(const stage of stages.filter(x=>x!=='localSaved'))
        if(records.some(r=>r.slot===slot&&r.file===entry.canonical&&r.status===stage))await sendFile(snap,slot,entry.canonical,stage);
      if(!await report('mvic',snap,{strict:true})||!net())throw Error('第 '+entry.trial+' 次有效收縮未獲 Firebase 確認。請檢查連線或權限後重送。');
      if(entry.trial<3)proof[entry.trial===1?'first':'second']=id;
      if(entry.trial!==3||!bundle)continue;
      const names=M.names(p);
      for(const [kind,file] of [['ref',names.ref],['pack',names.pack]])
        for(const stage of stages)
          if(records.some(r=>r.slot===kind&&r.file===file&&r.status===stage))await sendFile(snap,kind,file,stage,kind==='pack'&&stage==='localSaved'?proof:undefined);
      if(!await report('saved',snap,{strict:true})||!net())throw Error('三次 MVC 整包未獲 Firebase 接受。請核對版本、權限及房間階段後重送。');
      for(const [evidence,stage] of [['manualBackup','backed'],['receiverVerified','collected']])
        if(records.some(r=>r.slot==='pack'&&r.file===names.pack&&r.status===evidence)&&(!await report(stage,snap,{strict:true})||!net()))
          throw Error(HFPlan.fileLabels[evidence]+'的回報尚未獲 Firebase 接受。');
    }
  };
  window.addEventListener('hf-file-evidence',e=>{
    const {plan,slot,file,status,publish}=e.detail;
    render();
    if(publish&&plan.measurement_id&&plan.cloud_room===room&&C.operatingRoles.includes(rolePage)){
      const snap={room,id:plan.measurement_id,rev:plan.cloud_revision,hash:plan.cloud_hash};
      sendFile(snap,slot,file,status).catch(error);
    }
  });
  window.addEventListener('storage',e=>{if(e.key==='hf044:file-status')render();});
  window.HFCloud.receiverIdentity=()=>room&&me?{room,user:me,actor:actorFor(rolePage)}:null;
  window.HFCloud.captureStarted=()=>{const snap=applied;if(snap&&!usingLocal&&snap.room===room){recordingSnapshot=snap;parentActivity();report('recording',snap).catch(error);}};
  window.HFCloud.context=()=>recordingSnapshot??(usingLocal?null:applied);
  window.HFCloud.captureActive=()=>!!recordingSnapshot;
  window.addEventListener('hf-collection-receipt',event=>{
    const {meta:m,verified}=event.detail??{};
    if(verified&&m?.role===rolePage&&m?.room===room){
      const snapshot={room:m.room,id:m.id,rev:m.rev,hash:m.hash};
      const p=view.plans?.[m.id]?.config;
      if(!p||!C.same({id:m.id,...view.plans[m.id]},snapshot))return;
      const slot=p.measurement_mode==='mvc'?(m.name.endsWith('.zip')?'pack':'mvc'+p.mvc_round):rolePage;
      HFPlan.noteFile({...p,cloud_room:room},slot,m.name,'receiverVerified',{publish:false});
      async function syncReceipt(){
        try{await sendFile(snapshot,slot,m.name,'receiverVerified');}catch(e){error(e);}
        if(p.measurement_mode==='mvc'&&slot!=='pack')return;
        if(rolePage==='emg'&&p.measurement_mode!=='mvc')await report('saved',snapshot);
        await report('collected',snapshot);
      }
      syncReceipt().catch(error);
    }
  });
  panel.querySelectorAll('[data-report]').forEach(b=>b.onclick=()=>report(b.dataset.report).catch(error));
  function button(host,label,fn){
    const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;
    b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){error(e);}finally{b.disabled=false;}};
    host.append(b);return b;
  }
  async function claim(role,replace=false){
    assertOnline();
    if(!ownerRoom()||active())throw Error('量測設定已鎖定，不能更換主要裝置。');
    const roomId=room, actor=actorFor(role), previous=view.primary?.[role]??null;
    const result=await F.runTransaction(path('primary/'+role,roomId),old=>old===null&&previous===null||old===previous&&replace?actor:undefined,{applyLocally:false});
    if(!result.committed)throw Error('主要裝置已變更，請重新核對。');
    await audit('owner_role',actor,roomId);
  }
  async function openWorkspace(role){
    if(!workspace||!isOwner()||!ownerRoom())throw Error('目前未以房間負責人身分開啟。');
    workspace.assertCanSwitch(role);
    if(role==='leader'){workspace.hide();renderRoleSwitch();return;}
    if(![...C.operatingRoles,'helper'].includes(role))return;
    if(C.operatingRoles.includes(role)&&!view.primary?.[role]&&!active()&&net()){
      try{await claim(role);}catch(e){
        const existing=(await F.get(path('primary/'+role))).val();
        if(!existing)throw e;
      }
    }
    const link=new URL(pageLink(role,room));link.searchParams.set('embedded','1');
    workspace.open(room,role,link.href);renderRoleSwitch();
  }
  window.addEventListener('message',event=>{
    const d=event.data;
    if(event.origin===location.origin&&d?.type==='hf-owner-workspace'&&d.room===room&&workspace?.owns(event.source))
      openWorkspace(d.role).catch(e=>{
        error(e);
        event.source.postMessage({type:'hf-owner-switch-error',room,message:e.message},location.origin);
      });
    if(embedded&&event.source===window.parent&&event.origin===location.origin&&d?.type==='hf-owner-switch-error'&&d.room===room)
      switchMenu.querySelector('[role=status]').textContent=d.message;
  });
  function renderRoleSwitch(){
    if(!workspace)return;
    const list=by('cloudRoleSwitch');list.replaceChildren();
    button(list,'負責人管理',()=>openWorkspace('leader')).setAttribute('aria-pressed',String(!workspace.selected()));
    for(const role of [...C.operatingRoles,'helper']){
      const label=role==='emg'?'EMG／MVC':C.roles[role];
      const control=button(list,label,()=>openWorkspace(role));
      control.setAttribute('aria-pressed',String(workspace.selected()===role));
    }
    const selected=workspace.selected(), assigned=selected&&view.primary?.[selected];
    const hint=by('cloudRoleHint');hint.textContent=selected==='helper'?'依房間目前發布的試次核對場地。':selected?(primary(selected)?'此瀏覽器是這個角色的主要裝置。':'此角色目前由其他裝置執行。可查看設定。'):
      '可在同一瀏覽器開啟兼任角色。切換時保留原工作頁，正在量測的工作頁會維持顯示。';
    if(selected&&isOwner()&&!primary(selected)&&assigned&&!active()&&net())button(hint,'指定此瀏覽器執行這個角色',()=>claim(selected,true));
  }
  function publishDashboard(manage,c,p){
    if(!document.getElementById('dashboard'))return;
    const required=p?C.requirements(p):[], reports=view.reports?.[c?.id]??{}, roster=required.map(role=>({role,actor:view.primary?.[role]}));
    const count=predicate=>roster.filter(predicate).length;
    const current=actor=>reports[actor]??{};
    const warnings=[];
    if(room&&!net())warnings.push('房間連線中斷，保留本機原始檔。');
    if(room&&net()&&c&&['published','ready'].includes(c.phase)){
      const pending=roster.filter(x=>!current(x.actor).ack).map(x=>C.roles[x.role]);
      if(pending.length)warnings.push('尚未確認版本：'+pending.join('、'));
    }
    for(const {role,actor} of roster)if(current(actor).fault)warnings.push(C.roles[role]+'回報異常，請核對。');
    if(c?.phase==='review')warnings.push('目前試次待品質複核。');
    const info={room,plan:p,roles:manage,rev:c?.rev,phase:c?.phase,mode:view.meta?.mode,required:required.length,connected:net(),
      assigned:required.length,online:count(x=>x.actor&&view.presence?.[x.actor]),ready:count(x=>current(x.actor).ready),
      fileSaved:count(x=>current(x.actor).saved||p?.measurement_mode==='mvc'&&p.mvc_round<3&&current(x.actor).mvic),collectedNow:count(x=>current(x.actor).collected),warnings,
      ...C.formalProgress(view.plans,view.reports,view.history)};
    const fingerprint=JSON.stringify(info);
    window.HFCloud.dashboardView=()=>info;
    if(panel.dataset.dashboard!==fingerprint){panel.dataset.dashboard=fingerprint;window.dispatchEvent(new CustomEvent('hf-dashboard',{detail:info}));}
  }
  function renderStaff(){
    by('cloudStaff').hidden=!isOwner();
    by('cloudClose').hidden=!isOwner();
    const list=by('cloudStaffList');list.replaceChildren();
    if(!isOwner())return;
    const uid=document.createElement('p');uid.textContent='你的 Firebase UID '+me.uid;list.append(uid);
    for(const [peer,staff] of Object.entries(view.staff??{})){
      const line=document.createElement('div');line.className='file-entry';line.textContent=peer+' · '+(staff.accepted?'已接受':'等待接受');list.append(line);
      button(line,'撤回共同管理',async()=>{await F.remove(path('staff/'+peer));await audit('staff_revoke',peer);}).disabled=active();
      if(staff.accepted&&staff.invitedBy===me.uid)button(line,'交接房間所有權',async()=>{
        assertOnline();changingRoom();if(!isOwner()||active())throw Error('量測鎖定期間不可交接。');
        if(!confirm('交接後，只有接任者可管理房間所有權。確定繼續？'))return;
        const id=room, uid=me.uid, ticket=C.random();
        await F.set(path('handoffLog/'+ticket,id),{from:uid,to:peer,at:stamps()});
        const result=await F.runTransaction(path('meta',id),old=>old?.owner===uid?{...old,owner:peer,handoff:ticket}:undefined,{applyLocally:false});
        if(!result.committed)throw Error('伺服器尚未接受權限交接。');
        workspace?.reset();unsubs.forEach(fn=>fn());unsubs=[];room='';view={};
        message('✓ 伺服器已完成房間所有權交接。');render();
      }).disabled=active();
    }
  }
  function render(){
    updateConnection();
    const helperPlan=rolePage==='helper'&&observed?.config;
    if(helperPlan)window.dispatchEvent(new CustomEvent('hf-helper-plan',{detail:{...helperPlan,id:observed.control.id,room}}));
    const owner=isManager(), cloudAvailable=!!room&&!usingLocal&&view.meta?.open===true&&(owner||!!member);
    for(const node of document.querySelectorAll('[data-cloud-json]')){
      node.classList.toggle('cloud-fallback',cloudAvailable);
      if(cloudAvailable&&!node.dataset.cloudMode)node.open=false;
      if(!cloudAvailable&&node.dataset.cloudMode)node.open=true;
      node.dataset.cloudMode=cloudAvailable?'cloud':'';
      node.querySelector('summary').textContent=cloudAvailable?'離線備援／進階功能':'匯入本機 JSON 設定';
    }
    window.HFLeaderCloudUI?.({cloud:leaderCloud(),publishing:publishing||changingSession});
    by('cloudResume').hidden=rolePage!=='leader'||!me||me.isAnonymous||!recentRoom||recentRoom===room;
    for(const id of sessionActions)by(id).disabled=changingSession||(id==='cloudResume'&&!connected);
    by('cloudCredentials').hidden=rolePage!=='leader'||!!me&&!me.isAnonymous;
    by('cloudCreate').hidden=!me||me.isAnonymous||rolePage!=='leader';
    by('cloudLogout').hidden=!me;
    by('cloudLeave').hidden=embedded||!member||isOwner();
    by('cloudLocal').textContent=usingLocal?'恢復房間同步':'切換本機／JSON 備援';
    by('cloudRoomView').hidden=!room;
    switchMenu.hidden=rolePage==='leader'||!isOwner()||!view.meta?.open||usingLocal;
    if(!room){by('cloudPending').textContent='';}
    if(!room){if(rolePage==='leader')publishDashboard(false,null,null);return;}
    const c=view.control, p=C.same(c,observed?.control)&&c?observed.config:null;
    if(rolePage==='leader')publishDashboard(owner,c,p);
    if(me&&panel.dataset.receiverIdentity!==[room,me.uid,actorFor(rolePage)].join('/')){
      panel.dataset.receiverIdentity=[room,me.uid,actorFor(rolePage)].join('/');
      window.dispatchEvent(new Event('hf-receiver-identity'));
    }
    by('cloudRoomTitle').textContent='房間 '+room+' · '+(owner?((isOwner()?'負責人':'共同負責人')+(C.roles[rolePage]?'／'+C.roles[rolePage]:'')):member?C.roles[member.role]:'等待批准或連線');
    by('cloudTask').textContent=owner&&rolePage==='leader'?'安排本次量測及設備分工。':titles[owner?rolePage:member?.role]||'確認房間代碼並送出加入請求。';
    by('cloudPlan').textContent=p?HFPlan.label(p)+' · '+p.settings_id+' · '+(p.condition?M.key(p):p.task??p.muscle??'')+
      (p.condition?' · 料盒 '+p.height+'／'+p.tilt+'°':'')+
      (p.mvc_grouping==='series'?' · 整組 MVC（三次收縮）':p.mvc_round?' · 第 '+p.mvc_round+' 次 MVC，嘗試 A'+M.pad(p.mvc_attempt):'')+
      (p.measurement_mode==='pilot'?' · '+M.pilot[p.task][0]:''):'尚未發布設定';
    const modeCount=p&&C.modeProgress(p,view.plans,view.history);
    by('cloudStamp').textContent=c?'量測 ID '+c.id+' · 設定雜湊 '+c.hash+' · 階段更新 '+new Date(c.at).toLocaleString('zh-TW'):'';
    by('cloudRows').textContent='此房間保存 '+Object.keys(view.plans??{}).length+' 筆不可變設定。';
    const mvcSaved=p?.mvc_grouping==='series'?['mvc1','mvc2','mvc3'].filter(k=>view.artifacts?.[c?.id]?.[view.primary?.emg]?.[k]?.localSaved).length:p?.measurement_mode==='mvc'?new Set(Object.entries(view.plans??{}).filter(([id,r])=>
      sameMVC(p,r.config)&&!view.history?.[id]?.redo&&!view.history?.[id]?.cancelled&&
      Object.values(view.reports?.[id]??{}).some(s=>s.mvic||s.saved)).map(([,r])=>r.config.mvc_round)).size:0;
    by('cloudModeStatus').textContent=p?.measurement_mode==='pilot'?'本次貼片前測資料已蒐集 '+modeCount+'／'+p.tasks.length+' 項':
      p?.measurement_mode==='mvc'?'本肌群有效收縮已同步 '+mvcSaved+'／3 次 · '+(p.mvc_grouping==='series'?(c.phase==='complete'?'本組已結案':'本組待正式結案'):'負責人已完成蒐集 '+modeCount+'／3 次。'):'';
    by('cloudVersions').textContent='本機版本 '+(applied?.rev??'尚未接收')+' · 雲端版本 '+(c?.rev??'尚未發布')+
      ' · '+(c?C.states[c.phase]:'草稿')+(c&&rolePage!=='leader'&&!C.same(c,applied)?' ⚠ 設定尚未更新':'');
    by('cloudOperator').hidden=!roleAccess()||!C.operatingRoles.includes(rolePage);
    const mine=view.reports?.[c?.id]?.[actorFor(rolePage)]??{};
    by('cloudPrepare').hidden=mine.ready||rolePage==='data'&&mine.ack||!['published','ready'].includes(c?.phase);
    by('cloudPrepare').disabled=!net()||!primary(rolePage)||!applied||!C.same(c,applied);
    if(window.HFWizard&&C.same(c,applied))window.HFWizard.controls?.();
    const routine=by('cloudRoutineReports'), manual=panel.querySelector('#cloudOperator .cloudAdvanced .buttons');
    for(const b of panel.querySelectorAll('[data-report]')){
      const key=b.dataset.report;
      const target=rolePage==='emg'&&['recording','ended'].includes(key)&&p?.measurement_mode!=='mvc'?routine:manual;
      if(b.parentElement!==target)target.append(b);b.hidden=rolePage==='data'?!['ack','review'].includes(key):key==='review';
      if(p?.measurement_mode==='mvc'&&(['saved','backed'].includes(key)||p.mvc_grouping==='series'&&key==='ended'))b.hidden=true;
      if(['side','front'].includes(rolePage)&&['recording','ended'].includes(key)&&p?.measurement_mode!=='practice')b.hidden=true;
      b.disabled=!primary(rolePage)||!!mine[key]||(key==='ack'&&(!applied||!C.same(c,applied)))||(!net()&&['ack','ready','recording','review'].includes(key))||(key==='ready'&&(!mine.ack||!view.presence?.[actorFor(rolePage)]))||(key==='recording'&&!!gate())||
        (key==='ended'&&!mine.recording)||(key==='saved'&&!mine.ended)||(key==='backed'&&!mine.saved);
    }
    const statuses=by('cloudDevices');
    const lines=[], required=C.requirements(p??{measurement_mode:view.meta?.mode??'formal'});
    for(const r of [...C.operatingRoles,'helper']){
      const helper=r==='helper'?Object.entries(view.members??{}).find(([id,m])=>m.role==='helper'&&view.presence?.[id])?.[0]:undefined;
      const uid=view.primary?.[r]||helper;
      const online=net()&&uid&&!!view.presence?.[uid]&&Object.keys(view.presence[uid]).length>0, events=view.reports?.[c?.id]?.[uid]??{};
      const stages=Object.keys(C.status).filter(k=>events[k]).map(k=>C.status[k]+(['ack','received'].includes(k)?' v'+events[k].rev:'')).join('、');
      lines.push({r,text:C.roles[r]+' · '+(!required.includes(r)&&!uid?'本次不需要':!uid?'尚未分配 · 負責人可兼任':online?'✓ 已連線':required.includes(r)?'⚠ 已離線':'未連線（非本次必要）')+
        (r==='emg'?' · 操作員回報':'')+(uid?.startsWith('@')?' · 負責人兼任':'')+(stages?' · '+stages:uid?' · 尚未接收設定':'')});
    }
    statuses.replaceChildren(...lines.map(x=>{const p=document.createElement('p');p.textContent=x.text;return p;}));
    const pending=stage=>required.filter(r=>{const a=view.primary?.[r];return !a||!view.presence?.[a]||!view.reports?.[c?.id]?.[a]?.[stage];}).map(r=>C.roles[r]).join('、');
    by('cloudAwait').textContent=c&&['published','ready'].includes(c.phase)?!net()?'離線，無法核對裝置狀態。':
      '待確認版本：'+(pending('ack')||'無')+' · 待準備：'+(pending('ready')||'無'):'';
    if(p&&['recording','saving','review'].includes(c.phase)){
      const waiting=missingSaved(p,view.reports?.[c.id],view.artifacts?.[c.id]);
      by('cloudAwait').textContent=!net()?'目前離線，無法核對雲端保存。':waiting.length?
        '等候保存與核對：'+waiting.map(r=>C.roles[r]).join('、'):'必要資料已保存，負責人可完成本次蒐集。';
    }
    if(p){
      const scoped={...p,cloud_room:room}, remote=roomFileRecords(p);
      const key=JSON.stringify([c.id,HFPlan.fileRecords(scoped),remote]);
      if(by('cloudNames').dataset.key!==key){
        HFNaming.render(by('cloudNames'),scoped,new Set(),remote);by('cloudNames').dataset.key=key;
      }
    }
    if(!p){by('cloudNames').replaceChildren();delete by('cloudNames').dataset.key;}
    by('cloudLeader').hidden=!owner||rolePage!=='leader';
    if(!owner||rolePage!=='leader'){
      if(rolePage==='join'&&member&&member.role!=='observer'&&view.meta?.open&&net()&&!redirecting){
        redirecting=true;
        location.replace(pageLink(member.role,room));
      }
      return;
    }
    renderRoleSwitch();
    if(!workspaceBooted&&requestedRole&&isOwner()&&net()){
      workspaceBooted=true;openWorkspace(requestedRole).catch(error);
    }
    renderStaff();
    const collaboration=view.meta?.collaboration??'flex';
    by('cloudCollaboration').value=collaboration;
    by('cloudCollaboration').disabled=!isOwner()||!net();
    by('cloudCollaborationHint').textContent={
      solo:'直接切換工作區，必要的設備仍各自確認。既有組員權限可在下方管理。',
      flex:'未分配的工作可由負責人兼任，組員按需要加入。',
      team:'可指派組員並核對設備狀態，僅當次必要設備列入放行。'
    }[collaboration];
    if(by('cloudTeam').dataset.mode!==collaboration){
      by('cloudTeam').dataset.mode=collaboration;by('cloudTeam').open=collaboration!=='solo';
    }
    if(by('cloudInvitation').dataset.room!==room){
      const node=by('cloudInvitation');node.replaceChildren();node.dataset.room=room;
      const a=document.createElement('a');a.href=inviteLink(room);a.textContent='加入房間的連結';
      const img=document.createElement('img');img.alt='本房間的 QR Code';img.width=180;img.height=180;
      node.append(a,document.createElement('br'),img);
      F.QRCode.toDataURL(a.href,{width:180,margin:2}).then(u=>img.src=u).catch(error);
      button(node,'複製房間網址',()=>HFNaming.copy(a.href));
      button(node,'複製房間代碼',()=>HFNaming.copy(room));
    }
    const members=by('cloudMembers');members.replaceChildren();
    const peer=(uid,role)=>{const line=document.createElement('div');line.className='file-entry';const label=document.createElement('strong');
      label.textContent=C.roles[role]+' · 裝置 '+uid.slice(-8);line.append(label);members.append(line);return line;};
    for(const [uid,r] of Object.entries(view.requests??{})){
      const line=peer(uid,r.role);
      button(line,'批准'+(!view.primary?.[r.role]&&C.operatingRoles.includes(r.role)?'並指定主要裝置':''),async()=>{
        assertOnline();
        await F.set(path('members/'+uid),{role:r.role,at:stamps()});
        if(!view.primary?.[r.role]&&C.operatingRoles.includes(r.role))await F.runTransaction(path('primary/'+r.role),old=>old===null?uid:undefined,{applyLocally:false});
        await F.remove(path('requests/'+uid));await audit('approve',uid);
      }).disabled=active();
      button(line,'拒絕',async()=>{await F.remove(path('requests/'+uid));await audit('decline',uid);});
    }
    for(const [uid,r] of Object.entries(view.members??{})){
      const line=peer(uid,r.role), top=view.primary?.[r.role]===uid;
      line.append(top?' · 主要裝置':' · 已批准');
      if(!top&&C.operatingRoles.includes(r.role))button(line,'指定主要裝置',async()=>{await F.set(path('primary/'+r.role),uid);await audit('primary',uid);}).disabled=active();
      button(line,'移除',async()=>{
        if(top)await F.remove(path('primary/'+r.role));
        await F.remove(path('presence/'+uid));await F.remove(path('members/'+uid));await audit('remove',uid);
      }).disabled=active();
    }
    const pSummary=C.formalProgress(view.plans,view.reports,view.history);
    const info={...pSummary,mode:view.meta?.mode,count:modeCount??0,total:p?.tasks?.length??0,phase:phase()};
    window.HFCloud.progressView=()=>info;
    const progressKey=JSON.stringify(info);
    if(panel.dataset.progress!==progressKey){panel.dataset.progress=progressKey;window.dispatchEvent(new CustomEvent('hf-progress',{detail:info}));}
    by('cloudProgress').textContent=view.meta?.mode==='formal'?'資料蒐集 '+pSummary.collected+'／180 · 待複核 '+pSummary.review+' · 正式分析合格 '+pSummary.eligible+'／180':'此房間僅包含 '+M.labelMode(view.meta?.mode);
    const transitions=by('cloudTransitions');transitions.replaceChildren();
    const labels={ready:'核對全部準備',locked:'鎖定設定',recording:'宣布開始',saving:'等候各設備保存',
      review:'送品質複核',complete:'完成本次蒐集',redo:'要求重測',paused:'暫停',published:'恢復等待',cancelled:'取消本次'};
    for(const phase of (C.sequence[c?.phase]??[]).filter(p=>p!=='archived'))button(transitions,labels[phase],()=>transition(phase)).disabled=!net();
    by('cloudRecovery').hidden=!(isOwner()&&p?.measurement_mode==='mvc'&&['recording','saving'].includes(c?.phase)&&!view.reports?.[c.id]?.[view.primary?.emg]?.recording);
    by('cloudRecoveryState').textContent='目前已宣布開始，EMG 缺少個別回報。封存流程會保留舊歷史與實際原件，品質仍須人工核對。';
    by('cloudStartTeam').hidden=!['published','ready','locked'].includes(c?.phase);
    by('cloudStartTeam').disabled=!net()||!p;
    by('cloudLock').hidden=!['published','ready'].includes(c?.phase);
    by('cloudLock').disabled=!net()||!p;
    by('cloudFinish').hidden=!['recording','saving','review'].includes(c?.phase);
    by('cloudFinish').disabled=!net()||!p;
    by('cloudClose').textContent=view.meta?.open?'關閉房間':'重新開啟房間';
    by('cloudPurge').hidden=!isOwner()||view.meta?.open!==false;
    by('cloudNext').textContent=p?.measurement_mode==='mvc'&&(p.mvc_round===3||p.mvc_grouping==='series')?'發布另一肌群設定':'發布下一預定次';
    by('cloudNext').disabled=publishing||c?.phase!=='complete';
    by('cloudRedoPlan').disabled=!['redo','cancelled'].includes(c?.phase);
  }
  render();
})();

