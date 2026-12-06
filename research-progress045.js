(() => {
  'use strict';
  const main=document.querySelector('main');
  if(!main||new URLSearchParams(location.search).get('role')==='emg')return;
  const panel=document.createElement('section');
  panel.innerHTML='<h2>研究資料中心</h2><p>以下按研究身份查核目前瀏覽器的資料。雲端及集中接收只顯示實際取得的同步或回執。</p>'+
    '<label>研究代號<input value="hf-lab"></label><button type="button">核對本機資料</button><p role="status"></p><dl></dl><p><a href="mvc-batch.html">查閱與核定 MVC</a></p>';
  main.append(panel);
  const A=HFAnalysis, S=LabStorage, btn=panel.querySelector('button'),status=panel.querySelector('[role=status]'),list=panel.querySelector('dl');
  let receipts=null,cloud=null;
  window.addEventListener('hf-research-receipts',e=>{receipts=e.detail;});
  window.addEventListener('hf-dashboard',e=>{cloud=e.detail;});
  const cell=(k,v)=>{
    const term=document.createElement('dt'), value=document.createElement('dd');
    term.textContent=k;value.textContent=v;list.append(term,value);
  };
  const planned=p=>A.plannedKey(p);
  function formal(p){return p?.measurement_mode==='formal'&&/^P[1-6]$/.test(p.subject)&&/^C[1-6]$/.test(p.condition)&&+p.trial>=1&&+p.trial<=5;}
  btn.onclick=async()=>{
    btn.disabled=true;list.replaceChildren();status.textContent='正在查核本機紀錄…';
    try{
      const study=panel.querySelector('input').value.trim();
      if(!/^[A-Za-z0-9_-]{1,48}$/.test(study))throw Error('請輸入正確的研究代號');
      const local=new Map(), analysis=[];
      for(const id of await S.list()){
        const item=await S.get(id), meta=item?.meta,p=meta?.config;
        if(id.startsWith('formal/Analysis/')&&meta?.evidence_summary&&study===(meta.study_id??'hf-lab'))analysis.push(meta);
        if(!formal(p)||study!==(p.study_id??'hf-lab')||!item.files?.length)continue;
        const scope=[p.study_id??'hf-lab',p.cloud_room??'local',p.subject,p.condition,p.trial,p.attempt,p.session,p.date,p.measurement_id??''].join('/');
        const attempt=local.get(scope)??{planned:planned(p),roles:new Set(),capturedCycles:0};
        if(['side','front'].includes(p.view)&&item.files.some(f=>/(^|\/)frames\.csv$/.test(f.name))){
          attempt.roles.add(p.view);
          if(p.view==='side')attempt.capturedCycles=Math.min(2,meta.complete_cycles??0);
        }
        if(meta.binding?.kind==='emg_binding')attempt.roles.add('emg');
        local.set(scope,attempt);
      }
      const complete=new Map();
      for(const a of local.values())if(a.roles.size===3)complete.set(a.planned,Math.max(a.capturedCycles,complete.get(a.planned)??0));
      const newest=analysis.at(-1), metrics=newest?.evidence_summary;
      const mvc=(await S.get('mvc045/project'))?.data;
      const groups=new Set(mvc?.refs.map(r=>r.mvc_group_id));
      const active=new Set(mvc?.events.filter(e=>e.action==='select'&&e.group.startsWith(study+'/')).map(e=>e.group));
      const approved=new Set();
      for(const g of active){
        const e=mvc.events.findLast(x=>x.group===g&&x.action==='select');
        if(groups.has(g)&&!mvc.events.some(x=>x.action==='revoke'&&x.ref===e.ref)){
          const ref=mvc.refs.find(r=>r.reference_id===e.ref);
          if(ref?.mvc_quality_policy===A.mvcQualityPolicy.version)approved.add(ref.subject+'/'+ref.muscle);
        }
      }
      const sourceKeys=(await S.list()).filter(x=>x.startsWith('mvc045/source/'));
      const uniqueRounds=new Set(mvc?.reviews.filter(r=>r.status==='pass'&&r.group.startsWith(study+'/')).map(r=>[r.subject,r.muscle,r.trial].join('/')));
      const validRoom=study==='hf-lab'&&receipts?.room&&(window.HFCloud?.planView?.()?.room??receipts.room)===receipts.room;
      const backup=new Map();
      if(validRoom)for(const f of receipts.files){
        if(!f.backupAt||f.meta.mode!=='formal')continue;
        const key=[planned(f.meta),f.meta.id,f.meta.session,f.meta.attempt].join('/');
        const b=backup.get(key)??{planned:planned(f.meta),roles:new Set()};
        b.roles.add(f.meta.role); backup.set(key,b);
      }
      cell('MVC 原件與人工複核',sourceKeys.length+' 個不重複原件 · '+uniqueRounds.size+'/36 個本機收縮槽位');
      cell('MVC 已核定參考值',approved.size+'/12（依本機選用紀錄）');
      cell('本機持有正側與 EMG',complete.size+'/180 組 · 側面完整週期 '+[...complete.values()].reduce((a,b)=>a+b,0)+'/360');
      cell('集中端另有實際備份',validRoom?new Set([...backup.values()].filter(x=>x.roles.size===3).map(x=>x.planned)).size+'/180（已查核房間）':'尚未讀取已授權的接收端備份紀錄');
      cell('Firebase 已確認進度',study==='hf-lab'&&cloud?.room&&cloud.mode==='formal'?cloud.collected+'/180（目前房間）':'未取得正式房間同步證據');
      cell('最近一份本機分析',metrics?metrics.reviewed.length+'/180 經複核 · '+metrics.eligible.length+'/180 合格'+
        (newest.reanalysis_required||newest.mvc_quality_policy!==A.mvcQualityPolicy.version?' · 請以目前的 MVC 品質規則重新計算':''):'尚無可核對的新版分析摘要');
      status.textContent='已完成本機核對。不同裝置的研究原件需先匯入或核對接收憑證。';
    }catch(e){status.textContent='無法讀取研究索引：'+e.message;}
    finally{btn.disabled=false;}
  };
})();
