'use strict';
(function(){
  const M=HFModes,A=HFAnalysis,by=id=>document.getElementById(id);
  let plan=HFPlan.current('pilot'), files=[], key=null, traces=null, syncResult=null, syncPoints={};
  const viewTask=()=>M.pilot[plan?.task]?.[0]??'';
  const draftKey=()=>key?'hf042:pilot:'+key:null;
  const fields=['outcome','problem','action','reviewer','syncEvidence','segmentEvidence','setupEvidence'];
  async function load(p){
    if(p.measurement_mode!=='pilot')throw Error('請匯入第二階段前測設定。');
    plan=p;key=M.unique(p);files=[];if(by('pilotSyncChannel')){by('pilotSyncChannel').replaceChildren(...p.channels.map((m,i)=>new Option('CH'+(i+1)+' '+(m==='AD'?'前三角肌':'上斜方肌'),i+1)));by('pilotSyncChannel').value=p.channels.indexOf('UT')+1;by('pilotSyncChannel').onchange=()=>{delete syncPoints.emg1;delete syncPoints.emg2;delete syncPoints.emg3;syncResult=null;draft();renderEvidence();};}
    const prior=await LabStorage.get(key+'/pilot_evidence').catch(()=>null);
    files=prior?.files||[];syncPoints={};syncResult=null;traces=null;
    by('pilotSyncPanel').hidden=!['sync','export'].includes(p.task);
    by('pilotPlanState').textContent='✓ '+HFPlan.label(p)+' · '+viewTask();
    by('pilotForm').hidden=false;by('tasks').replaceChildren();
    let draft={};try{draft=JSON.parse(localStorage.getItem(draftKey()))??{};}catch{}
    for(const id of fields)by(id).value=draft[id]??'';
    for(const id of p.tasks){
      const l=document.createElement('label'),input=document.createElement('input');
      l.className='check';input.type='checkbox';input.id='accept_'+id;input.checked=draft[input.id]??false;
      l.append(input,document.createTextNode(M.pilot[id][0]));by('tasks').append(l);
    }
    syncResult=draft.syncResult??null;syncPoints=draft.syncPoints??{};await renderEvidence();showFiles();HFNaming.render(by('pilotNames'),p,HFPlan.acquired(p));
    const rows=HFPlan.progress().filter(r=>r.measurement_mode==='pilot'&&r.session===p.session);
    by('pilotProgress').textContent=rows.length?rows.map(r=>(M.pilot[r.task]?.[0]||r.view)+' '+r.state).join(' · '):'本裝置尚未建立前測進度';
  }
  function showFiles(){by('evidenceFiles').textContent=files.map(f=>f.name+'（'+f.data.size+' bytes）').join(' · ')||'尚未保存證據';}
  function draft(){
    if(!key)return;
    const data=Object.fromEntries(fields.map(id=>[id,by(id).value]));
    for(const id of plan.tasks)data['accept_'+id]=by('accept_'+id).checked;
    localStorage.setItem(draftKey(),JSON.stringify({...data,syncResult,syncPoints}));return data;
  }
  by('pilotForm').oninput=draft;
  by('evidence').onchange=async()=>{
    try{
      if(!plan)throw Error('先載入前測設定');
      syncResult=null;syncPoints={};
      for(const file of by('evidence').files){
        const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
        if(files.some(f=>f.sha256===digest))continue;
        files.push({name:file.name,data:file,sha256:digest});
      }
      await LabStorage.save({id:key+'/pilot_evidence',name:viewTask(),files,meta:{version:'0.4.2',measurement_mode:'pilot',config:plan}});
      await renderEvidence();showFiles();by('pilotMessage').textContent='✓ 證據已存於此裝置。';
    }catch(e){by('pilotMessage').textContent='⚠ '+e.message+'，請保留原始檔。';}
  };
  by('savePilot').onclick=async()=>{
    try{
      const data=draft();
      if(!plan||!data.reviewer.trim()||!data.outcome)throw Error('請選前測結果、填複核人。');
      if(data.outcome==='pass'&&(!files.length||!data['accept_'+plan.task]))throw Error('通過前測前，請保存本項證據並勾選已驗收。');
      if(data.outcome!=='pass'&&(!data.problem.trim()||!data.action.trim()))throw Error('請記錄問題與改善措施。');
      if(data.outcome==='pass'&&(['sync','export'].includes(plan.task)&&!syncResult?.pass||
        ['zones','condition','export'].includes(plan.task)&&!data.segmentEvidence.trim()))throw Error('請填本項同步或分段的複核結果。');
      const extracted=[];
      for(const f of files.filter(x=>x.name.endsWith('.json'))){
        let j;try{j=JSON.parse(await f.data.text());}catch{continue;}
        if(j.measurement_mode==='pilot'&&(j.session===plan.session||j.config?.session===plan.session))
          extracted.push({source:f.name,calibration:j.calibration??j.angle_validation??null,summary:j.summary??null,data:j});
      }
      if(data.outcome==='pass'&&['cal_side','cal_front'].includes(plan.task)&&!extracted.some(r=>r.calibration?.pass))throw Error('角度前測需要匯入同貼片並通過的量角器校驗 JSON。');
      const report={kind:'pilot_result',version:'0.4.2',measurement_mode:'pilot',pilot_stage:2,plan,recorded_utc:new Date().toISOString(),
        reviewer:data.reviewer,accepted:data.outcome==='pass',result:data,sync_validation:syncResult,extracted,evidence:files.map(({name,sha256})=>({name,sha256}))};
      const name=M.names(plan).report, path=M.path(plan,'驗收');
      const output=[{name:path+'/'+name,data:JSON.stringify(report,null,2)},...files.map((f,i)=>({name:path+'/原始證據/'+(i+1)+'/'+f.name,data:f.data}))];
      const blob=await LabStorage.zip(output), zipName=M.key(plan)+'_驗收.zip';
      await LabStorage.save({zip:blob,id:key+'/pilot_result/'+report.recorded_utc,name,files:output,meta:{version:'0.4.2',measurement_mode:'pilot',config:plan}});
      HFPlan.record(plan,data.outcome==='pass'?'已通過':data.outcome==='retake'?'需重測':'需改善','pilot',name);
      HFPlan.noteFile(plan,'report',name,'localSaved');
      HFPlan.noteFile(plan,'report_zip',zipName,'localSaved',{publish:false});
      const link=document.createElement('a'),url=URL.createObjectURL(blob);
      link.href=url;link.download=zipName;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
      HFPlan.noteFile(plan,'report_zip',zipName,'downloadStarted',{publish:false});
      by('pilotMessage').textContent='✓ 前測結果與原始證據已存入瀏覽器，並已觸發 ZIP 下載。請確認下載檔後交給負責人。';
      by('pilotProgress').textContent=viewTask()+' '+(data.outcome==='pass'?'已通過':'待改善或重測');
      HFNaming.render(by('pilotNames'),plan,HFPlan.acquired(plan));
    }catch(e){by('pilotMessage').textContent='⚠ '+e.message;}
  };
  async function renderEvidence(){
    if(by('pilotSyncPanel').hidden)return;
    const host=by('pilotTraces');host.replaceChildren();
    const candidates={side:[],front:[],emg:[]};
    for(const file of files){
      if(!/\.zip$/i.test(file.name))continue;
      try{
        const entries=await LabStorage.unzip(file.data), lookup=new Map(entries.map(x=>[x.name,x.data]));
        for(const part of entries.filter(x=>/\.json$/i.test(x.name))){
          let j;try{j=JSON.parse(await part.data.text());}catch{continue;}
          const c=j.config??j;
          if(HFModes.classify(j)!=='pilot'||HFModes.unique(c)!==HFModes.unique(plan))continue;
          const root=part.name.slice(0,part.name.lastIndexOf('/')+1);
          if(j.kind==='emg_binding'){
            const raw=lookup.get(root+j.filename);
            if(!raw)continue;
            const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await raw.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
            if(j.sha256===sha)candidates.emg.push(A.parseEMG(await raw.text()));
          }else if(j.config&&['front','side'].includes(c.view)&&lookup.has(root+'frames.csv')){
            candidates[c.view].push(A.csv(await lookup.get(root+'frames.csv').text()));
          }
        }
      }catch{}
    }
    if(Object.values(candidates).some(x=>x.length!==1)){by('pilotSyncMessage').textContent='同次設定須各一份側面、正面、綁定 EMG。請核對名稱及貼片，避免重複匯入。';traces=null;return;}
    traces=Object.fromEntries(Object.entries(candidates).map(([k,[v]])=>[k,v]));
    for(const [role,label] of [['side','側面角度'],['front','正面角度'],['emg','FlexVolt Processed']]){
      const div=document.createElement('div');div.className='trace-panel';host.append(div);
      let ch=plan.channels.indexOf('UT')+1;
      if(role==='emg'&&by('pilotSyncChannel'))ch=+by('pilotSyncChannel').value||ch;
      const points=role==='emg'?traces.emg.rows.map(r=>[r[0],r[ch+2]]):traces[role].filter(r=>r.quality==='valid').map(r=>[+r.epoch_ms,A.num(r.angle_deg)]);
      HFChart(div,label,points,{onPick:t=>{
        syncPoints[role+by('pilotSyncEvent').value]=t;
        by('pilotSyncConfirm').checked=false;syncResult=null;draft();
        by('pilotSyncMessage').textContent='已選 '+Object.keys(syncPoints).length+'／9 個事件位置，請在各曲線補齊。';
      }});
    }
    if(syncResult)by('pilotSyncMessage').textContent='上次已驗證。側面 '+syncResult.side.residual.toFixed(1)+' ms，正面 '+syncResult.front.residual.toFixed(1)+' ms。';
  }
  by('pilotSyncCheck').onclick=()=>{
    try{
      if(!traces)throw Error('先匯入同次正側面及配對 EMG');
      const reason=by('pilotSyncReason').value.trim(),who=by('reviewer').value.trim(), confirmed=by('pilotSyncConfirm').checked;
      if(!reason)throw Error('請填三個事件的判讀依據');
      const align=role=>A.syncModel({operator:who,confirmed,event1:reason,event2:reason,event3:reason,
        x1:syncPoints[role+1],x2:syncPoints[role+2],x3:syncPoints[role+3],y1:syncPoints.emg1,y2:syncPoints.emg2,y3:syncPoints.emg3},plan.limits);
      const side=align('side'),front=align('front');
      for(const [name,m] of [['side',side],['front',front]]){
        const timestamps=new Set(traces[name].filter(r=>r.quality==='valid').map(r=>+r.epoch_ms));
        if([m.x1,m.x2,m.x3].some(t=>!timestamps.has(t))||[m.y1,m.y2,m.y3].some(t=>traces.emg.rows[A.lower(traces.emg.rows,t)]?.[0]!==t))throw Error('同步事件必須位於各裝置可用的實際影格或樣本。');
      }
      syncResult={side,front,pass:side.pass&&front.pass,operator:who,at:new Date().toISOString()};
      const msg=(syncResult.pass?'✓ 通過':'⚠ 需改善')+' · 側面 '+side.residual.toFixed(1)+' ms · 正面 '+front.residual.toFixed(1)+' ms';
      by('pilotSyncMessage').textContent=msg;by('syncEvidence').value=msg;draft();
    }catch(e){by('pilotSyncMessage').textContent='⚠ '+e.message;}
  };
  HFPlan.importer(by('pilotPlan'),by('pilotPlanState'),load);
  if(plan)load(plan);
})();

