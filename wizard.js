'use strict';
(function(){
  const select=(s)=>document.querySelector(s), A=HFAnalysis;
  const original=$('start').closest('section'), setup=$('config').closest('section'), camera=$('cameraBox').closest('section');
  const validation=$('validationPanel'), archive=$('zipExport').closest('section'), main=select('main');
  const cameraBox=$('cameraBox'), metrics=select('.metrics'), qualityGrid=select('.qualitygrid');
  const zonesPanel=document.createElement('section'), reviewPanel=document.createElement('section');
  const headings=['實驗資料確認','相機架設','角度校驗','區域設定','同步及正式錄製','品質確認','資料下載'];
  const steps=[setup,camera,validation,zonesPanel,original,reviewPanel,archive];
  const params=new URLSearchParams(location.search),view=params.get('view')==='front'?'front':'side';
  const quick=params.get('quick')==='1'&&!HFCloudState.roomOK(params.get('room'));
  
  const plans=document.createElement('div');
  plans.innerHTML='<details data-cloud-json open><summary>匯入本機 JSON 設定</summary><label class="plan-select">開啟負責人提供的實驗設定<input id="capturePlan" type="file" accept=".json"></label></details><p id="capturePlanState" role="status">尚未載入設定</p>';
  setup.prepend(plans);setup.querySelector('.sectionhead').hidden=true;
  $('config').hidden=true;setup.querySelector('details').hidden=true;
  
  $('session04').closest('label').hidden=true;
  setup.querySelector('.filepreview').querySelector('small').textContent='本次影片與肌電的檔名';
  camera.prepend($('load').parentElement,$('modelStatus'));
  const zoneBar=select('.zonebar'), viewCal=$('viewCal');
  zonesPanel.append(zoneBar.previousElementSibling,zoneBar,$('clearZones').parentElement,$('calStatus'));
  // The baseline button is needed before angular sampling. Keep it by the camera.
  const framing=document.createElement('button');framing.type='button';framing.className='secondary';framing.textContent='顯示相機定位框';framing.setAttribute('aria-pressed','false');
  framing.onclick=()=>{
    const shown=cameraBox.classList.toggle('studio-framing');framing.textContent=shown?'關閉相機定位框':'顯示相機定位框';framing.setAttribute('aria-pressed',String(shown));
  };
  camera.append(viewCal,framing);camera.querySelector('.sectionhead')?.querySelector('#ready')?.setAttribute('hidden','');
  original.append(metrics,qualityGrid);
  const controlsBar=document.createElement('nav');controlsBar.className='wizard-nav';controlsBar.setAttribute('aria-label','量測步驟');
  controlsBar.innerHTML='<p id="stepProgress" aria-live="polite"></p><h2 id="stepTitle"></h2><p id="stepHelp"></p><p id="stepGate" role="status"></p><div class="buttons"><button id="previousStep" class="secondary">上一步</button><button id="nextStep">下一步</button></div>';
  main.querySelector('.guide').hidden=true;
  const baseline=document.createElement('label');baseline.className='check';
  baseline.innerHTML='<input type="checkbox" id="quickBaseline"> 已與 EMG 操作者確認本條件的 10 秒靜坐基線已保存。';
  $('start').parentElement.before(baseline);baseline.hidden=true;
  baseline.onchange=controls;
  main.prepend(controlsBar);
  controlsBar.append($('status'));
  original.after(reviewPanel);
  validation.after(zonesPanel);
  const review=document.createElement('div');
  review.innerHTML='<p id="reviewSummary"></p><p id="reviewTiming"></p><label class="check"><input id="reviewAck" type="checkbox"> 我已看過品質結果與異常記錄</label><button id="retake" class="secondary">建立下一個重測編號</button>';
  reviewPanel.append(review);
  original.querySelector('h2').textContent='這次取放與共同事件';
  camera.querySelector('h2').textContent='相機與基準視角';
  archive.querySelector('h2').textContent='保存本次資料';
  const guide=document.createElement('p');guide.className='record-identity';original.prepend(guide);
  const sound=document.createElement('label');
  sound.className='check';sound.innerHTML='<input id="soundCue" type="checkbox"> 取放完成時播放語音';
  original.prepend(sound);
  const independent=document.createElement('button');
  independent.type='button';independent.textContent='標記獨立驗證事件';
  independent.onclick=()=>{
    if(run?.syncStage!=='await_arm'||run.validationMarked)return;
    mark('sync_validation_hint',null,performance.now(),'操作者按鈕提示');
    run.validationMarked=true;controls();refresh();
  };
  $('sync').after(independent);
  const originalSync=$('sync').onclick;
  $('sync').onclick=()=>{
    if(run?.syncStage==='await_arm'&&!run.validationMarked){
      status('⚠ 請先完成並標記獨立驗證事件，再開始取放。');return;
    }
    originalSync();
  };
  $('syncHelp').innerHTML='<strong>依同一口令做三個共同事件</strong><p>FlexVolt 和兩支手機都開始錄製後，做前同步事件。停頓後做一次可辨識的獨立事件並按標記，回到起點後啟用取放。兩次取放結束，再做後同步事件。</p><p>先確認同一動作在兩支影片和肌電上都容易辨識。按鈕只提供附近位置，整理人員仍須看片和波形。</p>';
  let step=0, plan=null,reportId=null,releaseOK=false;
  let autoPending=false;
  const baselineKey=p=>[p.subject,p.session,p.date,p.condition].join('/');
  const checkedBaselines=new Set();
  const nameForRun=r=>filename(r)+'.zip';
  const fileState=(r,s)=>r?.plan&&HFPlan.fileRecords(r.plan).some(f=>f.slot===view&&f.file===nameForRun(r)&&f.status===s);
  const resumeKey=()=>plan?'hf042:capture:'+HFModes.unique(plan)+'/'+view:null;
  const names=document.createElement('div');setup.append(names);const historyJump=document.createElement('button');historyJump.type='button';historyJump.className='secondary';historyJump.textContent='恢復或下載已保存的量測';setup.append(historyJump);historyJump.onclick=()=>show(6);
  const skipCal=document.createElement('button');skipCal.type='button';skipCal.className='secondary';skipCal.textContent='跳過三角度校驗，繼續拍攝';validation.prepend(skipCal);
  skipCal.onclick=()=>{
    if(!confirm('略過 0°、45°、90° 校驗？仍會保存影片、角度與時間戳，但此次角度未驗證，不能直接納入正式分析。'))return;
    if(!HFCapture04.skip()){status('⚠ 先確認相機、基準視角及實驗設定；團隊同步或專用校驗任務不可跳過。');return;}
    show(3);
  };
  const calDownload=document.createElement('button');calDownload.type='button';calDownload.textContent='保存校驗紀錄';validation.append(calDownload);
  function renderNames(){HFNaming.render(names,plan,plan?HFPlan.acquired(plan):new Set());}
  calDownload.onclick=async()=>{try{const result=HFCapture04.snapshot();if(!result||!plan)throw Error('先完成三個姿勢及角度校驗。');const name=HFModes.names(plan).calibration??HFModes.names(plan)['cal_'+view]??HFModes.key(plan)+'_CAL_'+view.toUpperCase()+'.json';const data={version:'0.4.2',measurement_mode:plan.measurement_mode,session:plan.session,config:plan,view,calibration:result,recorded_utc:new Date().toISOString()};await LabStorage.save({id:HFModes.unique(plan)+'/cal_'+view,name,files:[{name,data:JSON.stringify(data)}],meta:data});const slot=HFModes.names(plan).calibration?'calibration':'cal_'+view;HFPlan.noteFile(plan,slot,name,'localSaved');HFPlan.download(name,data);HFPlan.noteFile(plan,slot,name,'downloadStarted');HFPlan.record(plan,result.pass?'已取得':'需複核','cal_'+view,name);if(plan.measurement_id&&['cal_side','cal_front'].includes(plan.task)){const snapshot=window.HFCloud?.context();if(snapshot)window.HFCloud.report('ended',snapshot).then(()=>window.HFCloud.report('saved',snapshot)).catch(()=>{});}renderNames();status('✓ 已保存校驗原始紀錄。');}catch(e){status('⚠ '+e.message);$('validation04').textContent='⚠ '+e.message;}};
  async function apply(p,fromCloud=false){
    if(!fromCloud&&window.HFCloud?.enabled())throw Error('房間已啟用。請接收雲端設定，或切換本機／JSON 備援再匯入。');
    if(run||stopping) throw Error('請先停止錄製。');
    if(p.measurement_mode==='practice')throw Error('練習請開啟練習工作台，使用模擬資料。');
    if(p.measurement_mode==='mvc'||!HFModes.names(p)[view])throw Error('本次工作不需這個視角，請依設定檔所列工作分配。');
    const cleared=await HFEvidence.ready(p);if(p.measurement_mode==='formal'&&(!cleared||p.version!=='0.4.3'))throw Error('正式量測需使用新版設定與符合本貼片的放行證據。');
    if(!fromCloud&&window.HFCloud?.enabled())throw Error('此工作頁已由房間提供設定。');
    const old=plan;
    await HFPlan.hydrateFiles(p);
    plan=p;releaseOK=cleared;
    baseline.hidden=!quick||p.measurement_mode!=='formal';
    nextTrial.hidden=!quick||p.measurement_mode!=='formal';
    $('quickBaseline').checked=checkedBaselines.has(baselineKey(p));
    for(const [key,value] of Object.entries({subject:p.subject,hand:A.arm(p.subject),view,height:p.height??'',tilt:p.tilt??'',
      trial:p.trial??'',attempt:p.attempt,session04:p.session,mode:view==='side'?'auto':'manual',autoStop:'no',saveVideo:'yes',...p.capture})) $(key).value=value;
    const needsReset=!old||old.subject!==p.subject||old.session!==p.session||old.settings_id!==p.settings_id||
      JSON.stringify(old.limits)!==JSON.stringify(p.limits)||JSON.stringify(old.capture)!==JSON.stringify(p.capture);
    if(needsReset){generation++;invalidate();}else if(old.condition!==p.condition){zones={};renderZones();}
    guide.textContent=window.HFPlan.label(p);
    $('capturePlanState').textContent='✓ '+guide.textContent+' · '+(view==='side'?'側面':'正面');
    renderNames();refreshHistory();controls();refresh();
  }
  window.HFPlan.importer($('capturePlan'),$('capturePlanState'),apply);
  const details=[
    ['選取本次設定檔，核對人員與料盒','同一份設定可讓兩台手機與肌電使用同一試次。核對貼片紀錄與料盒，資料不同時請負責人重發。'],
    ['固定手機，載入模型，開啟後置相機','開啟定位框檢查肩、肘、髖與手腕是否持續入鏡。側面垂直操作平面，正面朝向受測者。定位框只協助架設，仍要量角器校驗。若權限被拒，從瀏覽器設定重新允許相機。'],
    ['量角器讀值與三個靜止姿勢','本機錄製可選擇跳過三角度校驗；未校驗資料僅供前測、探索與複核。若進行校驗，每個姿勢按取樣後先等倒數，保持至少兩秒。'],
    ['設定手腕起點、取料和放料區','側面依序按位置，再點相機畫面。三區不可重疊。正面可依口令人工標記兩次取放，分析時使用側面時間。'],
    ['跟口令標記前同步、獨立事件及後同步','錄影期間保持這頁在前景。背景切換、相機中斷或畫面停滯都應檢查並保留原始試次。'],
    ['核對取放數與品質警示','異常時先保留本次檔案。若需要重測，由負責人統一發送新的重測設定給所有人。'],
    ['下載與核對已儲存的資料','先用 ZIP。空間不足或 ZIP 建立失敗時，在「單獨匯出」保存 CSV、紀錄及原始影片。瀏覽器存檔各自獨立。']
  ];
  function gate(){
    switch(step){
      case 0:return plan?'':window.HFCloud?.enabled()?'等待房間發布適用於本視角的設定。':'請先選取負責人提供的實驗設定。';
      case 1:return !session?'先載入姿勢模型。':!stream?'先開啟相機。':!viewRef?'請確認鏡頭方向與基準姿勢。':'';
      case 2:return window.HFCapture04.error(cfg());
      case 3:return view==='side'?LabAuto.validateZones(zones):'';
      case 4:return run||stopping?'錄製或存檔中，請等待。':!last?.files?'請完成一筆錄製，或照畫面提示保存已錄資料。':'';
      case 5:return $('reviewAck').checked?'':'請先確認品質結果。';
      default:return '';
    }
  }
  function refresh(){
    const error=gate(), active=!!run||stopping||window.HFCapture04.active();
    if(step===0)$('stepHelp').textContent=quick?'核對本機受測者與試次。換受測者或設備時返回實驗設定。':window.HFCloud?.enabled()?'核對房間自動帶入的受測者、條件、試次及檔名，並在即時實驗控制中心確認版本。':details[0].join('。');
    skipCal.hidden=!HFCapture04.skipAllowed();skipCal.disabled=active||!stream||!viewRef||!validPreview();
    $('previousStep').disabled=step===0||active;
    $('nextStep').hidden=step===steps.length-1||step===2&&['cal_side','cal_front'].includes(plan?.task);
    $('nextStep').disabled=!!error||active;
    $('nextStep').textContent=quick?({0:'確認設定並準備設備',1:'前往角度校驗',2:'前往區域設定',3:'前往錄製',4:'查看品質結果',5:'核對品質並前往下載'}[step]??'下一步'):'下一步';
    if(quick&&!active&&!error&&[1,2,3].includes(step)&&!autoPending){
      autoPending=true;const at=step;
      queueMicrotask(()=>{autoPending=false;if(step===at&&!gate()&&!run&&!stopping)show(at+1);});
    }
    confirmDownload.disabled=!last?.plan||!fileState(last,'downloadStarted');
    nextTrial.disabled=!last?.plan||!$('reviewAck').checked||!(last.saved||fileState(last,'downloadConfirmed'));
    $('stepGate').textContent=error?'⚠ '+error:step>=2&&step<=4&&HFCapture04.skipped()?'⚠ 未校驗錄製：原始資料可保存，正式分析不放行':step===6?'✓ 請核對下載完成':'✓ 本步驟已就緒';
    independent.disabled=run?.syncStage!=='await_arm'||run.validationMarked||stopping;
    if(last?.meta&&!stopping){
      const first=reportId!==last.id;
      reportId=last.id;
      if(first)$('reviewAck').checked=false;
      $('reviewSummary').textContent=(last.meta.review_required?'⚠ 需複核':'✓ 手機端檢查完成')+' · 完成 '+last.meta.complete_cycles+' / 2 次取放 · '+(last.saved?'已寫入瀏覽器':'尚未寫入瀏覽器，請立即下載');
      $('reviewTiming').textContent=(last.meta.frame_quality||[]).map(q=>'第 '+q.cycle+' 次 · 有效 '+q.valid_pct.toFixed(0)+'% · 時間覆蓋 '+q.time_coverage_pct.toFixed(0)+'% · 最大間隔 '+q.max_gap_ms.toFixed(0)+' ms · 推論 '+q.inferred_fps.toFixed(1)+' 張／秒').join('｜');
      if(first&&last.plan) try{HFPlan.record(last.plan,last.meta.review_required?'需複核':'缺少其他設備資料',view);}catch{}
    }
  }
  const show=index=>{
    step=index;if(resumeKey())try{localStorage.setItem(resumeKey(),JSON.stringify({step,date:new Date().toISOString()}));}catch{}
    steps.forEach((p,i)=>p.hidden=i!==step);
    if(plan&&[ 'cal_side','cal_front' ].includes(plan.task)&&step===2){$('nextStep').hidden=true;}
    if(step>=1 && step<=4) steps[step].prepend(cameraBox);
    $('stepProgress').textContent='步驟 '+(step+1)+'／'+steps.length+' · '+(view==='side'?'側面攝影':'正面攝影');
    $('stepTitle').textContent=headings[step];
    $('stepHelp').textContent=details[step].join('。');
    refresh();controlsBar.scrollIntoView({block:'start'});
  };
  $('previousStep').onclick=()=>show(step-1);
  $('nextStep').onclick=()=>{if(!gate())show(step+1);};
  $('reviewAck').onchange=refresh;
  $('retake').onclick=()=>{
    if(window.HFCloud?.enabled()){$('reviewTiming').textContent='請由負責人在房間發布重測，讓所有裝置使用同一量測 ID。';return;}
    if(!plan)return;
    if(last&&!last.saved&&!last.recovered){$('reviewTiming').textContent='⚠ 本機儲存失敗，請先從下一步下載本次資料，再建立重測。';return;}
    if(plan.attempt>=99){$('reviewTiming').textContent='重測編號已達上限。';return;}
    try{
      const next={...HFModes.nextAttempt(plan,HFPlan.progress()),updated_utc:new Date().toISOString()};
      HFPlan.record(plan,'需重測',view);HFPlan.savePlan(next);
      HFPlan.download(HFModes.key(next)+'_plan.json',next);
      apply(next).then(()=>{last=null;show(0);}).catch(e=>{$('reviewTiming').textContent='⚠ '+e.message;});
    }catch(e){$('reviewTiming').textContent='⚠ '+e.message;}
  };
  const previousStart=$('start').onclick;
  $('start').onclick=()=>{
    if(last?.cfg&&plan&&HFModes.unique(last.cfg)===HFModes.unique(plan)){
      status('⚠ 此次錄製已存在。請下載原檔並使用新的重測編號。');return;
    }
    const plannedKey=plan&&HFModes.key(plan);
    if(HFPlan.progress().some(p=>p.key===plannedKey&&p.measurement_mode===plan.measurement_mode&&p.session===plan.session&&p.date===plan.date&&p.view===view&&p.state!=='量測中')){
      status('⚠ 此編號已有記錄。請改用新重測編號。');return;
    }
    if(quick&&plan?.measurement_mode==='formal'&&!$('quickBaseline').checked){status('請先確認本條件的靜坐基線已保存。');$('quickBaseline').focus();return;}
    if(quick&&plan?.measurement_mode==='formal')checkedBaselines.add(baselineKey(plan));
    previousStart();
    if(run){
      if(quick&&plan.measurement_mode==='formal')run.quickBaselineConfirmed=$('quickBaseline').checked;
      try{HFPlan.record(plan,'量測中',view);}catch{}
    }
  };
  const confirmDownload=document.createElement('button');confirmDownload.type='button';confirmDownload.textContent='確認 ZIP 已取得';
  const nextTrial=document.createElement('button');nextTrial.type='button';nextTrial.textContent='下一試次';nextTrial.hidden=!quick;
  $('zipExport').parentElement.append(confirmDownload,nextTrial);
  confirmDownload.onclick=()=>{
    if(!last?.plan||!fileState(last,'downloadStarted'))return;
    HFPlan.noteFile(last.plan,view,nameForRun(last),'downloadConfirmed');
    last.recovered=true;refresh();status('已記錄人工確認取得。');
  };
  nextTrial.onclick=async()=>{
    if(!quick||plan?.measurement_mode!=='formal'||!last?.plan||!$('reviewAck').checked||!(last.saved||fileState(last,'downloadConfirmed')))return;
    try{
      const next=HFCloudState.advancePlan(plan);
      if(!await HFEvidence.ready(next))throw Error('下一試次需重新核對放行證據。');
      HFPlan.savePlan(next);await apply(next);last=null;show(0);
    }catch(e){$('result').textContent=e.message;}
  };
  window.HFWizard={update:refresh,plan:()=>plan,released:()=>releaseOK,
    recordingSaved:()=>{if(quick&&step===4&&last?.files)show(5);},
    applyCloud:p=>apply(p,true),controls,captureBusy:()=>!!run||stopping||window.HFCapture04.active(),refreshNames:renderNames,cloudReady:()=>!session?'請載入模型':!stream?'請開啟相機':!viewRef?'請先確認基準視角':['cal_side','cal_front'].includes(plan?.task)?'':readyError(),downloaded:(name,recordedPlan)=>{if(recordedPlan){HFPlan.noteFile(recordedPlan,view,name,'downloadStarted');renderNames();}},cue:cycle=>{
    if(plan?.measurement_mode!=='formal'&&$('soundCue').checked&&'speechSynthesis' in window){
      const msg=new SpeechSynthesisUtterance('第 '+cycle+' 次取放完成');msg.lang='zh-TW';speechSynthesis.speak(msg);
    }
  }};
  const exportLog=document.createElement('button');exportLog.textContent='下載此手機進度';exportLog.onclick=()=>HFPlan.download('HF041_'+view+'_進度.json',{kind:'hf_progress',records:HFPlan.progress()});archive.append(exportLog);
  const roomRequested=HFCloudState.roomOK(new URLSearchParams(location.search).get("room"));
  const stored=roomRequested?null:HFPlan.current();
  if(stored)apply(stored).then(()=>{const remembered=JSON.parse(localStorage.getItem(resumeKey()));if(remembered?.step>0)$('capturePlanState').textContent+=' · 上次已到第 '+(remembered.step+1)+' 步。重新開相機與確認畫面後可繼續；已保存紀錄可從步驟七下載。';}).catch(e=>{$('capturePlanState').textContent='⚠ '+e.message;});
  for(const [where,kind] of [[camera,'camera'],[zonesPanel,'zones']]){const b=document.createElement('details');b.innerHTML='<summary>看正確操作示意</summary>';const pic=document.createElement('div');b.append(pic);where.append(b);HFGuides.render(pic,kind);}
  show(0);
})();

