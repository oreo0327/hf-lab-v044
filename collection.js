(() => {
  'use strict';
  const mount=document.getElementById('collection');
  if(!mount)return;
  const q=name=>mount.querySelector(name);
  const params=new URLSearchParams(location.search);
  const role=mount.dataset.role==='camera'?(params.get('view')==='front'?'front':'side'):mount.dataset.role;
  if(mount.hidden&&!(role==='emg'&&params.get('role')==='emg'))return;
  mount.hidden=false;
  const key='hf044:receiver:'+role;
  const CHUNK=4*1024*1024;
  const base=new URL('_hf/',location.href);
  const roomOK=value=>/^[a-f0-9]{32}$/.test(value??'');
  const selectedRoom=()=>q('[data-room]')?.value.trim()||window.HFCloud?.receiverIdentity?.()?.room||params.get('room')||'';
  const readToken=(room=selectedRoom())=>{try{return roomOK(room)?localStorage.getItem(key+':'+room)||'':'';}catch{return '';}};
  const status=(value,kind=value)=>{
    q('[role=status]').textContent=value;
    const scene=q('[data-transfer-scene]');
    const name={pending:'carrying',sending:'transfer',verified:'verified'}[kind];
    if(scene){scene.hidden=!name;if(name&&mount.dataset.state!==kind)scene.src='assets/gohow/'+name+'.png';}
    mount.dataset.state=kind;
  };
  const rows=document.getElementById('receiverRows');
  let busy=false,retryRequested=false,timer,detected=false,opening;
  mount.innerHTML='<details><summary>集中檔案接收（選用）</summary><label>Firebase 房間代碼<input data-room autocomplete="off"></label><label>本角色接收端授權碼<input data-code type="password" autocomplete="off"></label>'+
    '<div class="buttons"><button type="button" data-connect>授權與讀取待傳狀態</button><button type="button" data-forget class="secondary">清除本機授權碼</button></div>'+
    (role==='data'?'<label>既有 MVC 研究 ZIP<input data-mvc-offline type="file" accept=".zip"></label><button data-mvc-send type="button" class="secondary">保存並傳送既有 MVC 封存</button><label>搜尋受測者、條件、模式或檔名<input data-filter type="search"></label><button data-cancel class="secondary">解除待核對的 FlexVolt 監控</button><p data-count></p><label>批次配對確認人<input data-reviewer maxlength="48"></label><label><input type="checkbox" data-reviewed> 已人工核對批次內每一筆作業肌電屬於此試次及貼片</label><button type="button" data-bundle>下載篩選結果 ZIP</button>':'')+
    '<div class="transfer-receipt"><img data-transfer-scene src="assets/gohow/carrying.png" alt="" hidden><p role="status">未啟用集中接收。本機保存與下載照常使用。</p></div></details>';
  async function api(route,{method='GET',body,headers={},timeout=20000,room=selectedRoom()}={}){
    let authentication={};
    if(route!=='health'){
      const identity=window.HFCloud?.receiverIdentity?.();
      let user=identity?.user;
      if(!user)try{user=window.HFFirebase?.getAuth()?.currentUser;}catch{}
      if(!roomOK(room)||!readToken(room))throw Error('需要本房間的接收端授權碼');
      if(!user)throw Error('請從此 HTTPS 網站登入並加入相同 Firebase 房間');
      authentication={'X-HF-Room':room,Authorization:'Bearer '+readToken(room),'X-HF-Firebase-Token':await user.getIdToken()};
      if(identity?.room===room&&identity.actor)authentication['X-HF-Actor']=identity.actor;
    }
    const response=await fetch(new URL(route,base),{method,body,headers:{
      ...headers,...authentication
    },signal:AbortSignal.timeout(timeout),cache:'no-store'});
    if(!response.ok){
      let message;
      try{message=(await response.json()).error;}catch{}
      throw Error(message||'接收端無法處理請求（'+response.status+'）');
    }
    return response;
  }
  const data=(route,args)=>api(route,args).then(r=>r.json());
  const asJson={headers:{'Content-Type':'application/json'},method:'POST'};
  function openDB(){
    return opening??=new Promise((resolve,reject)=>{
      const request=indexedDB.open('hf044-collection',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('pending',{keyPath:'key'});
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>{opening=null;reject(request.error);};
    });
  }
  async function queue(mode,fn){
    const db=await openDB();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('pending',mode),r=fn(tx.objectStore('pending'));
      tx.oncomplete=()=>resolve(r.result);
      tx.onabort=tx.onerror=()=>reject(tx.error??Error('無法寫入本機待傳紀錄'));
    });
  }
  const list=()=>queue('readonly',s=>s.getAll());
  async function health(){
    if(!isSecureContext||location.protocol!=='https:')return false;
    try{
      const checked=await data('health',{timeout:3000});
      return checked.secure===true&&checked.receiver===true&&checked.chunkSize===CHUNK;
    }catch{return false;}
  }
  const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
  const encoded=s=>new TextEncoder().encode(s);
  function metadata(p,snapshot,name){
    return {room:snapshot.room,id:snapshot.id,hash:snapshot.hash,role,mode:p.measurement_mode,subject:p.subject,
      session:p.session,name,condition:p.condition??null,trial:p.trial==null?null:+p.trial,
      attempt:p.measurement_mode==='mvc'?p.mvc_attempt??1:+p.attempt,rev:snapshot.rev};
  }
  async function transfer(item){
    const stored=await LabStorage.get(item.key);
    if(!stored?.files)throw Error('找不到對應的本機資料包，請檢查保存紀錄');
    const {meta}=item;
    const blob=meta.mode==='mvc'&&meta.role==='emg'?stored.zip:
      stored.zip??await LabStorage.zip(LabWorkflow.packageFiles(stored.files,stored.meta.config));
    if(!(blob instanceof Blob))throw Error('找不到已保存的 MVC ZIP，請在 MVC 頁修復保存紀錄。');
    const total=blob.size,chunks=[];
    for(let offset=0;offset<total;offset+=CHUNK)chunks.push(await digest(await blob.slice(offset,offset+CHUNK).arrayBuffer()));
    const id=await digest(encoded(JSON.stringify({meta,total,chunks})));
    let {offset,receipt}=await data('uploads',{...asJson,room:meta.room,body:JSON.stringify({id,meta,total})});
    while(!receipt&&offset<total){
      const part=Math.floor(offset/CHUNK);
      if(offset%CHUNK)throw Error('集中端續傳位置不是完整分塊，請人工核對');
      status('傳送中 '+Math.floor(offset/total*100)+'% · '+meta.name,'sending');
      ({offset,receipt}=await data('uploads/'+id+'/chunk?offset='+offset,{method:'PUT',room:meta.room,body:blob.slice(offset,offset+CHUNK),headers:{'x-hf-sha256':chunks[part]}}));
    }
    if(!receipt)({receipt}=await data('uploads/'+id+'/finish',{...asJson,room:meta.room,body:JSON.stringify({chunks}),timeout:120000}));
    if(!receipt?.verified||receipt.id!==id||receipt.bytes!==total||
      (meta.mode==='mvc'&&receipt.sha256!==await digest(await blob.arrayBuffer()))||(meta.mode==='mvc_offline'&&receipt.sha256!==meta.hash))throw Error('集中端尚未確認檔案完整性');
    await queue('readwrite',s=>s.delete(item.key));
    status('集中端已接收並驗證 SHA-256 · '+meta.name+'。研究品質仍待複核。','verified');
    window.dispatchEvent(new CustomEvent('hf-collection-receipt',{detail:receipt}));
  }
  async function flush(){
    clearTimeout(timer);
    if(busy){retryRequested=true;return;}
    busy=true;
    try{
      const items=(await list()).filter(f=>f.meta.role===role&&f.meta.room===selectedRoom()&&readToken(f.meta.room));
      if(items.length&&!await health())throw Error('接收端暫時無法連線');
      for(const item of items)await transfer(item);
      if(role==='data'&&items.length){
        const update=await data('list');files=update.files;
        window.dispatchEvent(new CustomEvent('hf-research-receipts',{detail:{room:selectedRoom(),files}}));render();
      }
    }catch(e){status('本機已保存，待補傳。'+e.message,'pending');timer=setTimeout(flush,30000);}
    finally{
      busy=false;
      if(retryRequested){retryRequested=false;queueMicrotask(flush);}
    }
  }
  async function saved(record,{defer=false}={}){
    if(!record.saved)return;
    const p=record.cfg;
    if(!readToken(p?.cloud_room))return;
    if(role==='emg'&&(p.measurement_mode!=='mvc'||p.mvc_round!==3&&p.mvc_grouping!=='series'))return;
    if(!p?.measurement_id){status('本機已保存。集中傳送需要已鎖定房間的量測識別。','local');return;}
    try{
      await queue('readwrite',s=>s.put({key:record.id,meta:metadata(p,{room:p.cloud_room,id:p.measurement_id,
        rev:p.cloud_revision,hash:p.cloud_hash},record.name)}));
      status('本機已保存，等待集中傳送。','pending');if(!defer)flush();
    }catch(e){status('本機已保存，但無法建立待傳紀錄。'+e.message,'local');}
  }
  let armRequest;
  async function arm(p,snapshot){
    if(role!=='emg'||!snapshot||!readToken(snapshot.room)||!p)return;
    const names=HFModes.names(p), name=p.measurement_mode==='mvc'?names.mvc?.[(p.mvc_round??1)-1]:names.emg;
    if(!name)return;
    try{
      const promise=data('arm',{...asJson,room:snapshot.room,body:JSON.stringify({meta:metadata(p,snapshot,name)})});
      armRequest={id:snapshot.id,promise};
      await promise;
      status('已綁定這次量測。FlexVolt 仍由操作員開始及停止錄製。','armed');
    }catch(e){status('無法啟用集中監控，請保存 FlexVolt 原始檔。'+e.message,'pending');}
  }
  async function seal(snapshot){
    if(!snapshot||!readToken(snapshot.room))return;
    try{
      if(armRequest?.id===snapshot.id)await armRequest.promise;
      const outcome=await data('seal',{...asJson,room:snapshot.room,body:JSON.stringify({measurement:snapshot.id})});
      if(!outcome.sealed)throw Error('監控證據不足，請保留原件並人工核對');
      status('已收到手動結束確認，等待 FlexVolt 輸出檔案。','pending');
      watchEMG(snapshot.room,snapshot.id,0);
    }catch(e){status('集中收檔待人工核對。'+e.message,'pending');}
  }
  async function watchEMG(room,id,attempt){
    if(attempt>=45)return;
    try{
      const result=await data('watch?measurement='+id,{room});
      if(result.state==='verified'){
        status('集中端已驗證 FlexVolt 原始檔。研究品質仍待複核。','verified');
        window.dispatchEvent(new CustomEvent('hf-collection-receipt',{detail:result.receipt}));
        return;
      }
      if(result.state==='review')status('FlexVolt 收檔待人工複核。'+(result.message??''),'pending');
    }catch(e){status('接收端尚未回應，請保留 FlexVolt 原始資料。'+e.message,'pending');}
    setTimeout(()=>watchEMG(room,id,attempt+1),8000);
  }
  function row(file){
    const line=document.createElement('li');
    line.className='receiver-entry';
    const title=document.createElement('strong');
    title.textContent=file.meta.name;
    const info=document.createElement('p');
    info.textContent=[file.originalName&&'原始檔名 '+file.originalName,file.meta.subject,file.meta.mode,file.meta.session,file.meta.condition,
      file.meta.trial&&'第 '+file.meta.trial+' 次',file.meta.attempt&&'重測編號 '+file.meta.attempt,
      (file.bytes/1048576).toFixed(2)+' MB','SHA-256 已驗證'].filter(Boolean).join(' · ');
    const check=document.createElement('button');
    check.textContent='重新驗證';
    check.onclick=async()=>{try{const r=await data('files/'+file.id+'?verify=1',{timeout:120000});status(r.valid?'SHA-256 相符。':'⚠ 雜湊不一致，請保留原檔並複查。');}catch(e){status(e.message);}};
    const get=document.createElement('button');
    get.textContent='下載原始資料';
    get.onclick=async()=>{
      try{
        const blob=await api('files/'+file.id,{timeout:120000}).then(r=>r.blob());
        const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=file.meta.name;a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      }catch(e){status(e.message);}
    };
    const backup=document.createElement('button');
    backup.textContent=file.backupAt?'再核對備份':'驗證獨立備份';
    backup.onclick=async()=>{
      try{await data('backup',{...asJson,body:JSON.stringify({id:file.id}),timeout:120000});status('備份副本 SHA-256 相符。');backup.textContent='再核對備份';}
      catch(e){status(e.message);}
    };
    line.append(title,info,check,get,backup);
    if(file.meta.role==='emg'&&file.meta.name.endsWith('.txt')){
      const preview=document.createElement('button');preview.textContent='預覽原始 TXT 開頭';
      preview.onclick=async()=>{
        try{
          const response=await api('files/'+file.id);
          const reader=response.body.getReader();
          const first=await reader.read();await reader.cancel();
          const snippet=new TextDecoder().decode(first.value?.slice(0,2300)??new Uint8Array());
          const pre=document.createElement('pre');pre.textContent=snippet;line.append(pre);
        }catch(e){status(e.message);}
      };
      line.append(preview);
    }
    return line;
  }
  let files=[];
  function filtered(){
    const term=q('[data-filter]').value.trim().toLowerCase();
    return files.filter(e=>Object.values(e.meta).join(' ').toLowerCase().includes(term));
  }
  function render(){
    if(!rows)return;
    const matched=filtered(), planned=new Map();
    for(const f of matched){
      if(f.meta.mode!=='formal')continue;
      const id=f.meta.id, roles=planned.get(id)??new Set();roles.add(f.meta.role);planned.set(id,roles);
    }
    q('[data-count]').textContent='篩選 '+matched.length+' 筆檔案 · '+[...planned.values()].filter(r=>r.size<3).length+' 個已有檔案的正式嘗試缺正面、側面或 EMG。';
    rows.replaceChildren(...matched.map(row));
    if(!matched.length){const p=document.createElement('p');p.textContent='這個篩選沒有已驗證檔案。';rows.append(p);}
  }
  async function connect(){
    detected=await health();
    if(!detected){status('這個網址沒有可用的 HTTPS 接收端。可照常本機保存及下載。','local');return;}
    if(!readToken()){status('已找到接收端，請輸入本角色授權碼。','waiting');return;}
    if(role==='data'){
      const room=selectedRoom();
      files=[];render();
      const found=await data('list',{room});
      if(room!==selectedRoom())return;
      files=found.files;
      window.dispatchEvent(new CustomEvent('hf-research-receipts',{detail:{room,files}}));
      render();
      const watch=found.watch?.state;
      if((await list()).some(x=>x.meta.role==='data'&&x.meta.room===room))flush();
      status('集中端有 '+files.length+' 筆驗證檔案。FlexVolt '+({review:'待人工核對',waiting:'等待本次錄製輸出',verified:'已完成驗證'}[watch]||'未啟用監控')+'。');
    }else{
      const device=await data('whoami');
      if(device.role!==role)throw Error('授權碼與本工作頁角色不相符。');
      status('接收端授權已確認。符合本次鎖定識別的原檔會列入集中傳送。','connected');
      flush();
    }
  }
  q('[data-connect]').onclick=async()=>{
    const input=q('[data-code]'), code=input.value.trim();
    if(code){
      if(!/^[a-f0-9]{64}$/.test(code)){status('授權碼格式無效。');return;}
      const room=selectedRoom();
      if(!roomOK(room)){status('請先輸入有效的房間代碼。');return;}
      localStorage.setItem(key+':'+room,code);
      input.value='';
    }
    try{await connect();}catch(e){status(e.message);}
  };
  q('[data-forget]').onclick=()=>{localStorage.removeItem(key+':'+selectedRoom());clearTimeout(timer);status('已清除授權碼。本機原檔和待補傳紀錄仍保留。');};
  if(role==='data'){
    q('[data-mvc-send]').onclick=async()=>{
      try{
        const room=selectedRoom(),file=q('[data-mvc-offline]').files[0];
        if(!file||!readToken(room)||!detected)throw Error('請選已匯出的批次 MVC ZIP，並先核對接收站授權。');
        if(file.size>256*1024**2)throw Error('超過 256 MiB，請分包。');
        const entries=await LabStorage.openZip(file,{maxEntries:512,maxEntryBytes:32*1024**2,maxBytes:256*1024**2});
        const index=entries.find(r=>r.name==='Audit/mvc-index.json');
        const doc=index&&JSON.parse(await (await index.read()).text());
        if(doc?.kind!=='offline_mvc_archive'||!(/^[a-z0-9_-]{1,48}$/i.test(doc.study_id)))throw Error('請選離線 MVC 工作區匯出的完整研究 ZIP。');
        const hash=await LabStorage.sha256(file), name='HF-Lab_MVC_OFFLINE.zip', key='mvc045/collection/'+room+'/'+hash;
        const meta={room,id:hash.slice(0,32),hash,role:'data',mode:'mvc_offline',subject:'STUDY',
          session:doc.study_id,name,condition:null,trial:null,attempt:1,rev:1};
        await LabStorage.save({id:key,name,files:[{name,data:file}],zip:file,meta});
        await queue('readwrite',s=>s.put({key,meta}));
        status('離線 MVC 原檔已存於此瀏覽器，等待集中驗證。','pending');flush();
      }catch(e){status('尚未傳送：'+e.message);}
    };
    q('[data-filter]').oninput=render;
    q('[data-room]').oninput=()=>{files=[];render();status('房間已變更，請重新核對授權。');};
    q('[data-bundle]').onclick=async()=>{
      const button=q('[data-bundle]');button.disabled=true;
      try{
        const selected=filtered(), pickedBytes=selected.reduce((n,f)=>n+f.bytes,0);
        if(!selected.length)throw Error('目前無符合條件的檔案');
        if(pickedBytes>512*1024**2)throw Error('本次超過 512 MB，請依受測者或條件分包');
        const approved=q('[data-reviewed]').checked, operator=q('[data-reviewer]').value.trim();
        if(approved&&!operator)throw Error('請填批次配對確認人');
        const output=[];
        for(const file of selected){
          const blob=await api('files/'+file.id,{timeout:120000}).then(r=>r.blob());
          const parent='RECEIVED/'+file.meta.id+'/';
          output.push({name:parent+file.meta.name,data:blob});
          if(approved&&file.meta.mode==='formal'&&file.researchPlan&&file.signature){
            if(await digest(await blob.arrayBuffer())!==file.sha256)throw Error('EMG SHA-256 異動，停止建立配對');
            const p=file.researchPlan;
            const record={...p,kind:'emg_binding',view:'emg',filename:file.meta.name,original_filename:file.originalName??file.meta.name,
              sha256:file.sha256,original_sha256:file.sha256,signature:file.signature,confirmed:true,operator,
              cloud_room:file.meta.room,measurement_id:file.meta.id,cloud_revision:file.meta.rev,cloud_hash:file.meta.hash,
              created_utc:new Date().toISOString()};
            output.push({name:parent+HFModes.names(p).binding,data:JSON.stringify(record,null,2)});
          }
        }
        const archive=await LabStorage.zip(output), a=document.createElement('a');a.href=URL.createObjectURL(archive);a.download='HF044_RECEIVED.zip';a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),60000);status(approved?'已建立原檔與已確認的正式 EMG 配對包。':'已建立原始檔包，肌電配對尚需確認。');
      }catch(e){status(e.message);}
      finally{button.disabled=false;}
    };
    q('[data-cancel]').onclick=async()=>{
      if(!confirm('解除監控後，請依原始檔及試次紀錄人工核對。確定解除？'))return;
      try{await data('cancel-arm',{...asJson,body:'{}'});await connect();}catch(e){status(e.message);}
    };
  }
  window.HFCollect={saved,arm,seal,retry:flush};
  q('[data-room]').value=params.get('room')??'';
  window.addEventListener('hf-receiver-identity',()=>{if(role!=='data'&&readToken())flush();});
  addEventListener('online',flush);
  const advanced=params.get('receiver')==='1'||/\/receiver\.html$/.test(location.pathname);
  if(advanced)connect().catch(e=>status(e.message));
  else if(readToken())flush();
  q('details').addEventListener('toggle',()=>{if(q('details').open&&readToken())connect().catch(e=>status(e.message));});
})();

