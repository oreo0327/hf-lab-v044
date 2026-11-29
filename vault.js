'use strict';
(function(){
  const M=HFModes;let archive=[], kinds=[], pendingDrop=[];
  const host=E('archivePreview'), reject=E('legacyClass'), category=E('batchCategory'), accepts=E('legacyConfirm');
  if(!host)return;
  const normalScan=E('scan').onclick, normalExport=E('runBatch').onclick;
  const mark=(file,kind,stage)=>({name:file.name,file,kind,stage});
  async function identify(file,depth=0){
    const name=file.name;
    if(name.toLowerCase().endsWith('.json')){
      const j=JSON.parse(await file.text());
      const kind=M.classify(j);
      return kind==='legacy'?{kind,plan:null}:{kind,plan:j.config??j.plan??j,stage:j.pilot_stage};
    }
    if(name.toLowerCase().endsWith('.zip')&&depth<2){
      const entries=await unzip(file), found=[];
      for(const item of entries.filter(x=>/\.json$/i.test(x.name)&&!/(audit|checksums|settings|sha256|progress)\.json$/i.test(x.name))){
        try{found.push(await identify({name:item.name,text:()=>item.data.text()},depth+1));}catch{}
      }
      const detected=[...new Set(found.map(x=>x.kind).filter(k=>k!=='legacy'))];
      if(detected.length>1)return {kind:'mixed'};
      return found.find(x=>x.kind!=='legacy')??{kind:'legacy'};
    }
    return {kind:'legacy'};
  }
  function show(){
    host.replaceChildren();
    const heading=document.createElement('h3');heading.textContent='匯入來源與類別';host.append(heading);
    for(const r of archive){
      const details=document.createElement('details');
      const summary=document.createElement('summary');
      summary.textContent=r.name+' · '+(r.kind==='legacy'?'⚠ 類別待確認':r.kind==='mixed'?'⚠ 混合類別，需拆包':M.labelMode(r.kind));
      details.append(summary);
      const info=document.createElement('p');info.textContent=(r.plan?.session?'本次貼片 '+r.plan.session+' · ':'')+r.file.size+' bytes';
      details.append(info);
      if(/\.(txt|csv)$/i.test(r.name)){
        const button=document.createElement('button');button.type='button';button.textContent='預覽';
        button.onclick=async()=>{
          if(details.querySelector('.trace-panel'))return;
          const box=document.createElement('div');box.className='trace-panel';details.append(box);
          try{
            const e=A.parseEMG(await r.file.text());
            info.textContent+=' · '+e.audit.usable+' 筆可用樣本 · 整檔覆蓋 '+e.audit.coverage_pct.toFixed(1)+'%';
            HFChart(box,'FlexVolt 訊號（µV）',e.rows.map(x=>[x[0],x[3]]),{hints:A.candidates(e,1).events.map(x=>x.time)});
          }catch{const pre=document.createElement('pre');pre.textContent=(await r.file.slice(0,4000).text()).slice(0,4000);box.append(pre);}
        };
        details.append(button);
      }else if(r.name.endsWith('.zip')){
        const button=document.createElement('button');button.textContent='查看內含檔案與品質';button.type='button';
        button.onclick=async()=>{
          if(details.querySelector('ul'))return;
          const list=document.createElement('ul');
          try{
            const entries=await unzip(r.file);
            for(const item of entries.slice(0,500)){
              const li=document.createElement('li');li.textContent=item.name;list.append(li);
              if(item.name.endsWith('practice_quality.json')){
                const j=JSON.parse(await item.data.text());li.textContent+=' · 兩次取放 · '+(j.timing?.severe?'⚠ 第一個取放需重測':'✓ 無重大異常');
              }
            }
          }catch(e){const li=document.createElement('li');li.textContent=e.message;list.append(li);}
          details.append(list);
        };details.append(button);
      }
      host.append(details);
    }
    kinds=[...new Set(archive.map(x=>x.kind))];
    E('runBatch').disabled=!archive.length||kinds.includes('mixed');
  }
  async function scan(){
    if(category.value==='formal'){
      host.replaceChildren();await normalScan();return;
    }
    archive=[];
    const files=[...E('batchFolder').files,...E('batchFiles').files,...pendingDrop];
    
    for(const file of files){
      try{
        const id=await identify(file);
        
        archive.push({...mark(file,id.kind,id.stage),...id});
      }catch(e){archive.push({...mark(file,'legacy'),error:e.message});}
    }
    // Path prefixes from an exported mode directory are hints, not proof for an unlabelled file.
    const known=archive.filter(r=>r.kind===category.value&&r.plan);
    for(const r of archive.filter(r=>r.kind==='legacy')){
      const matches=known.filter(x=>{
        try{return Object.values(M.names(x.plan)).flat().includes(r.name);}catch{return false;}
      });
      if(matches.length===1&&category.value!=='formal'){
        r.suggested=matches[0].plan;
        r.stage=matches[0].stage;
      }
    }
    show();
    message('batchResult',archive.length?'✓ 已讀取 '+archive.length+' 個來源。先確認歷史檔案類別，或選所需類別匯出。':'請加入檔案或資料夾。');
  }
  E('scan').onclick=scan;
  category.onchange=()=>{
    E('legacyBlock').hidden=category.value==='formal';
    E('formalFilters').hidden=category.value!=='formal';
    E('batchCards').replaceChildren();host.replaceChildren();
    E('runBatch').disabled=true;E('batchResult').textContent='選擇檔案後按「讀取並建立試次清單」。';
    accepts.checked=false;
  };
  const query=new URLSearchParams(location.search).get('category');
  if(['pilot','mvc','practice'].includes(query))category.value=query;
  category.onchange();
  E('runBatch').onclick=async()=>{
    if(category.value==='formal'){await normalExport();return;}
    try{
      if(!archive.length)throw Error('請先讀取來源');
      const mode=category.value, out=[], index=[];
      const unidentified=archive.filter(x=>x.kind==='legacy');
      if(unidentified.length&&(!accepts.checked||!reject.value))throw Error('有舊資料無模式標記。請明確確認類別，或另外匯入。');
      for(const [i,r] of archive.entries()){
        const kind=r.kind==='legacy'?reject.value:r.kind, inferred=r.plan??r.suggested;
        if(kind!==mode)continue;
        const stage=kind==='pilot'?(r.stage===2||inferred?.pilot_stage===2?'Pilot2':'Pilot1'):'';
        const root=[M.folders[kind],stage,inferred?.subject||'未標受測者',inferred?.session||'待確認貼片',inferred?.date||'日期未確認','來源'+(i+1)].filter(Boolean).join('/');
        const sha256=await hash(r.file);
        out.push({name:root+'/'+r.name,data:r.file});
        index.push({original:r.name,measurement_mode:kind,pilot_stage:stage,assigned_by_operator:r.kind==='legacy',
          archived_path:root+'/'+r.name,sha256,plan:inferred??null});
      }
      if(!index.length)throw Error('目前類別沒有可匯出的資料。');
      out.push({name:M.folders[mode]+'/來源索引.json',data:JSON.stringify({version:'0.4.2',measurement_mode:mode,items:index,operator:E('legacyOperator').value.trim(),exported_utc:new Date().toISOString()},null,2)});
      if(unidentified.length&&!E('legacyOperator').value.trim())throw Error('歸類舊資料需填確認人。');
      const files=out;
      const savedAt=new Date().toISOString();
      await LabStorage.save({id:'archive/'+mode+'/'+savedAt,name:mode,files,meta:{version:'0.4.2',measurement_mode:mode}});
      save(M.folders[mode]+'_分類.zip',await LabStorage.zip(files),'application/zip');
      message('batchResult','✓ 已匯出 '+index.length+' 個原始來源及 SHA-256 分類索引。');
    }catch(e){message('batchResult',e);}
  };
  const drop=E('dropFiles');drop.ondragover=e=>{e.preventDefault();drop.classList.add('dropping');};
  drop.ondragleave=()=>drop.classList.remove('dropping');
  function readEntry(entry,path=''){
    if(entry.isFile)return new Promise((resolve,reject)=>entry.file(file=>{
      Object.defineProperty(file,'hfRelativePath',{value:path+file.name});resolve([file]);
    },reject));
    if(entry.isDirectory)return new Promise((resolve,reject)=>{
      const reader=entry.createReader(),all=[];
      const run=()=>reader.readEntries(async entries=>{
        if(!entries.length){resolve(all);return;}
        try{for(const child of entries)all.push(...await readEntry(child,path+entry.name+'/'));run();}catch(e){reject(e);}
      },reject);run();
    });
    return Promise.resolve([]);
  }
  drop.ondrop=async e=>{
    e.preventDefault();drop.classList.remove('dropping');
    try{
      const raw=[...e.dataTransfer.files],entries=[...e.dataTransfer.items].map(x=>x.webkitGetAsEntry?.()).filter(Boolean);
      pendingDrop=entries.length?(await Promise.all(entries.map(x=>readEntry(x)))).flat():raw;
      window.HFDropped=pendingDrop;drop.textContent='已加入 '+pendingDrop.length+' 份拖入檔案。可再按讀取。';
      await scan();
    }catch(e){message('batchResult',e);}
  };
  E('clearDrop').onclick=()=>{pendingDrop=[];window.HFDropped=[];drop.textContent='將檔案或資料夾拖到此處';};
  E('recoverArchives').onclick=async()=>{
    try{
      const mode=category.value, records=[];
      for(const id of await LabStorage.list()){const r=await LabStorage.get(id);if(r?.meta?.measurement_mode===mode)records.push(r);}
      if(!records.length)throw Error('此裝置沒有已保存的 '+M.labelMode(mode)+' 資料。');
      const files=records.flatMap((r,i)=>r.files.map((f,j)=>({...f,name:M.folders[mode]+'/紀錄'+(i+1)+'/來源'+(j+1)+'/'+f.name})));
      save(M.folders[mode]+'_本機備份.zip',await LabStorage.zip(files),'application/zip');
    }catch(e){message('batchResult',e);}
  };
})();

