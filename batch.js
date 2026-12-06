'use strict';
const mergeState={version:'0.4.2',trials:{}};
const decisions=JSON.parse(localStorage.getItem('hf043:trial_selection')||'{}'),reviewHistory=JSON.parse(localStorage.getItem('hf043:review_history')||'{}');
let lastAttempts=[];
function rememberReview(id,entry){const rows=reviewHistory[id]??=[];const last=rows.at(-1);if(!last||last.reviewed_utc!==entry.reviewed_utc||last.blocked!==entry.blocked)rows.push(entry);localStorage.setItem('hf043:review_history',JSON.stringify(reviewHistory));}
for(const [button,action] of [['switchAttempt','choose'],['revokeAttempt','revoke']])E(button).onclick=()=>{try{const a=lastAttempts.find(r=>r.trial_id===E('chosenAttempt').value),operator=E('selectionOperator').value.trim(),reason=E('selectionReason').value.trim();if(!a||!operator||!reason)throw Error('請先產生稽核、選嘗試並填操作者與原因。');if(action==='choose'&&!a.formal_eligible)throw Error('不可改選不合格結果。');(decisions[A.plannedKey?.(a)??[a.subject,a.condition,'R'+HFModes.pad(a.trial)].join('_')]??=[]).push({id:a.trial_id,action,operator,reason,at:new Date().toISOString()});localStorage.setItem('hf043:trial_selection',JSON.stringify(decisions));if(action==='revoke'&&a.measurement_id&&window.HFCloud?.enabled())window.HFCloud.report('withdrawn',{room:a.cloud_room,id:a.measurement_id,rev:a.cloud_revision,hash:a.cloud_hash}).catch(()=>{});E('selectionResult').textContent='✓ 已記錄，請重新匯出總表。';}catch(e){E('selectionResult').textContent='⚠ '+e.message;}};
try{const saved=JSON.parse(localStorage.getItem('hf042:merge_settings'));if(saved?.version===mergeState.version)mergeState.trials=saved.trials??{};}catch{}
let batchFiles=new Map(),batchGroups=[],scanIssues=[],conflicts=[],batchOrigins=[],sourceIdentities=new Map(),usedSourceHashes=new Map();
const basename=p=>p.split('/').at(-1);
const issue=(key,error,source='')=>({key,error,source});
const groupKey=p=>[p.study_id??'hf-lab',p.cloud_room??'local',p.measurement_id??'legacy',p.subject,p.session,p.date,A.identity(p)].join('/');
const sourceChoices=JSON.parse(localStorage.getItem('hf045:source_choices')||'{}');
const fileMode=data=>HFModes.classify(data);
E('scan').onclick=async()=>{
  E('scan').disabled=true;E('runBatch').disabled=true;
  try{
    batchFiles=new Map();batchGroups=[];scanIssues=[];conflicts=[];batchOrigins=[];sourceIdentities=new Map();usedSourceHashes=new Map();
    E('batchCards').replaceChildren();
    const inputs=[...E('batchFolder').files,...E('batchFiles').files,...(window.HFDropped??[])];
    if(!inputs.length)throw Error('請先選檔案或資料夾');
    const index=new Map(), bindings=[], emgs=[], refs=[], electrodes=[], qualities=[], baselines=[];
    const mvcEvents=[...((await LabStorage.get(HFMVCBatch.ID+'project'))?.data?.events??[])];
    const group=p=>{
      const id=groupKey(p);
      if(!index.has(id))index.set(id,{id,key:A.identity(p),ctx:p,side:[],front:[]});
      return index.get(id);
    };
    function add(path,file){
      const base=path;let i=1;
      while(batchFiles.has(path))path='Duplicates/'+(++i)+'/'+base;
      if(path!==base)scanIssues.push(issue('','重複路徑，原件保留',base));
      batchFiles.set(path,file);
    }
    const getHash=async f=>{
      if(!usedSourceHashes.has(f))usedSourceHashes.set(f,await hash(f));
      return usedSourceHashes.get(f);
    };
    async function expand(file,prefix,depth=0){
      for(const entry of await LabStorage.openZip(file)){
        const item={name:entry.name,data:await entry.read()};
        const path=prefix+'/'+item.name;
        if(depth<2&&/\.zip$/i.test(item.name)){
          try{await expand(item.data,path,depth+1);}catch(e){scanIssues.push(issue('',e.message,path));add(path,item.data);}
        }else add(path,item.data);
      }
    }
    for(const f of inputs){
      const path=f.webkitRelativePath||f.hfRelativePath||f.name;
      try{
        if(/\.zip$/i.test(f.name)){
          batchOrigins.push({path,bytes:f.size,sha256:await getHash(f)});
          let prefix=path,i=1;while([...batchFiles.keys()].some(x=>x.startsWith(prefix+'/')))prefix=path+'_duplicate_'+(++i);
          if(prefix!==path)scanIssues.push(issue('','重複 ZIP 來源',path));
          await expand(f,prefix);
        }else add(path,f);
      }catch(e){scanIssues.push(issue('',e.message,path));add('Unreadable/'+path,f);}
    }
    for(const [path,file] of batchFiles){
      const name=basename(path);
      let key='';
      try{
        if(name==='meta.json'||/_meta\.json$/i.test(name)){
          const meta=JSON.parse(await file.text()), prefix=path.slice(0,-'meta.json'.length);
          const mode=fileMode(meta), c=meta.config;
          if(mode!=='formal'){
            scanIssues.push(issue('',mode==='legacy'?'舊版無模式，請於其他類別明確歸檔':'是'+HFModes.labelMode(mode)+'，正式流程不配對',path));
            continue;
          }
          key=A.identity(c);const g=group(c);
          if(!['side','front'].includes(c.view))throw Error('拍攝方向無效');
          const expected=HFModes.names(c)[c.view], archiveName=path.split('/').find(p=>/^P[1-6]_C[1-6]_R\d\d_A\d\d_(SIDE|FRONT)\.zip$/i.test(p));
          if(archiveName&&archiveName.toUpperCase()!==expected.toUpperCase())throw Error('手機 ZIP 檔名與量測紀錄衝突，請確認來源');
          if(name!=='meta.json'&&name!==expected.replace('.zip','_meta.json'))throw Error('單獨匯出的 metadata 檔名與內容衝突');
          const frames=batchFiles.get(prefix+'frames.csv'),summary=batchFiles.get(prefix+'summary.csv');
          if(!frames||!summary)throw Error('缺少影格或摘要檔');
          const v={path,meta,frameSource:frames,summarySource:summary,frames:A.csv(await frames.text()),summary:A.csv(await summary.text()),
            video:batchFiles.get(prefix+'video.mp4')||batchFiles.get(prefix+'video.webm')||batchFiles.get(prefix.replace(/_$/,'')+'.mp4')||batchFiles.get(prefix.replace(/_$/,'')+'.webm')};
          g[c.view].push(v);
          for(const p of batchFiles.keys())if(p.startsWith(prefix))sourceIdentities.set(p,{ctx:c,role:c.view,leaf:p.slice(prefix.length)});
        }else if(/(?:\.txt|\.csv)$/i.test(name)&&!path.includes('/MVIC')&&!path.includes('/未合格/')&&!path.includes('/原始檔名/')){
          if(!/_emg\.(txt|csv)$/i.test(name)){
            if(/\.txt$/i.test(name)&&!path.includes('/03_MVC/')&&!/_BASELINE\.txt$/i.test(name))scanIssues.push(issue('','未提供正式肌電標準檔名與明確配對；請回 EMG 頁核對後建立副本，舊前測另存',path));
            continue;
          }
          try{
            const id=A.filename(name);
            if(id.role==='EMG')emgs.push({path,name,file,id});
          }catch{scanIssues.push(issue('','肌電檔名缺少正式識別，需人工核對；舊前測請另行歸檔',path));}
        }else if(/\.json$/i.test(name)){
          const data=JSON.parse(await file.text()),mode=fileMode(data);
          if(data.kind==='emg_binding'){
            if(mode!=='formal'){scanIssues.push(issue('','其他模式或舊版綁定不納入正式分析',path));continue;}
            key=A.identity(data);group(data);bindings.push({data,path,id:groupKey(data)});
          }else if(data.method==='maximum_of_3_selected_hold_500ms_processed_means'){
            if(mode==='mvc')refs.push({data,path});
            else scanIssues.push(issue('','MVC 缺少新版獨立量測標記或是模擬資料',path));
          }else if(data.kind==='offline_mvc_archive'){
            mvcEvents.push(...HFMVCBatch.referenceEvents(data));
          }else if(data.kind==='electrode_check'&&['formal','pilot'].includes(mode))electrodes.push({data,path});
          else if(data.kind==='signal_quality'&&['formal','pilot'].includes(mode))qualities.push({data,path});
          else if(data.kind==='condition_baseline'&&mode==='formal')baselines.push({data,path});
        }
      }catch(e){scanIssues.push(issue(key,e.message,path));}
    }
    for(const item of emgs)item.sha256=await getHash(item.file);
    async function choose(g,role,list,fingerprint){
      if(!list.length)throw Error('缺少來源：'+role);
      const distinct=new Map();
      for(const x of list){
        const sha=await fingerprint(x);
        const found=distinct.get(sha);
        if(found)found.alternatives.push(x.path);
        else distinct.set(sha,{...x,alternatives:[x.path],content_digest:sha});
      }
      if(distinct.size===1)return [...distinct.values()][0];
      const key=g.id+'/'+role, options=[...distinct.values()], previous=sourceChoices[key];
      const selected=distinct.get(previous?.sha);
      if(selected)return {...selected,source_selection:previous};
      conflicts.push({key,trial:g.key,role,options});
      throw Error('同一身份有不同內容：'+role+'。請比對原檔後指定來源。');
    }
    const digestEntry=e=>getHash(batchFiles.get(e.path));
    const viewDigest=async v=>(await Promise.all([batchFiles.get(v.path),v.frameSource,v.summarySource,v.video].filter(Boolean).map(getHash))).join('+');
    for(const g of index.values()){
      try{
        const binding=await choose(g,'EMG 配對',bindings.filter(b=>b.id===g.id),digestEntry);
        const matching=emgs.filter(e=>e.id.key===g.key&&e.name===binding.data.filename&&e.sha256===binding.data.sha256);
        const emgSource=await choose(g,'EMG 原檔',matching,e=>e.sha256);
        const side=await choose(g,'側面',g.side,viewDigest);
        const front=await choose(g,'正面',g.front,viewDigest);
        const ctx=binding.data,emg=A.parseEMG(await emgSource.file.text()),emgHash=emgSource.sha256;
        HFModes.validate({...ctx,kind:'hf_experiment_plan'});
        A.checkView(side,'side',ctx);A.checkView(front,'front',ctx);
        const related=x=>(!x.data.study_id||x.data.study_id===(ctx.study_id??'hf-lab'))&&x.data.subject===ctx.subject&&x.data.session===ctx.session;
        const eOptions=electrodes.filter(related), qOptions=qualities.filter(related);
        const ed=eOptions.length?[await choose(g,'電極紀錄',eOptions,digestEntry)]:[];
        const qs=qOptions.length?[await choose(g,'訊號品質',qOptions,digestEntry)]:[];
        for(const item of await HFMVCBatch.localReferences(ctx)){
          const name='本機核定MVC/'+item.name;
          if(!batchFiles.has(name)){
            batchFiles.set(name,item.data instanceof Blob?item.data:new Blob([item.data]));
            if(/_REF\.json$/.test(name))refs.push({path:name,data:JSON.parse(item.data)});
          }
        }
        const options=refs.filter(related), ownRefs=[];
        for(const muscle of ['AD','UT']){
          const candidates=options.filter(r=>r.data.muscle===muscle);
          if(!candidates.length)continue;
          const channel=ctx.channels.indexOf(muscle)+1;
          try{
            const available=candidates.filter(r=>!HFMVCBatch.referenceHold(r.data,mvcEvents));
            if(!available.length)throw Error('參考已撤銷或已有新版，請匯入目前有效的原始證據並重新分析');
            const ref=await choose(g,'MVC '+muscle,available,digestEntry);
            ref.data={...ref.data,reference_id:ref.data.reference_id??'legacy-sha256:'+ref.content_digest};
            await verifyMVCSource(ref,batchFiles,getHash);
            ownRefs.push(ref);
          }catch(error){
            scanIssues.push(issue(g.key,'MVC '+muscle+' · '+error.message,candidates.map(r=>r.path).join(' | ')));
            ownRefs.push({data:{channel,muscle,quality_hold:error.message}});
            for(const r of candidates){
              const prefix=r.path.slice(0,r.path.lastIndexOf('/')+1);
              for(const path of batchFiles.keys())if(path.startsWith(prefix))sourceIdentities.set(path,{ctx,role:'MVC_'+muscle,leaf:path.slice(prefix.length)});
            }
          }
        }
        let baseline=null;
        const baselineOptions=baselines.filter(x=>related(x)&&x.data.condition===ctx.condition&&x.data.date===ctx.date);
        if(baselineOptions.length){
          const record=await choose(g,'條件基線',baselineOptions,digestEntry), p=record.data;
          const dir=record.path.slice(0,record.path.lastIndexOf('/')+1), raw=batchFiles.get(dir+p.filename);
          if(!p.confirmed||!p.operator||!p.reason||p.side!==ctx.side||p.channels?.join()!==ctx.channels.join()||
            !raw||p.sha256!==await getHash(raw))throw Error('條件基線來源或貼片證據不符');
          const signal=A.parseEMG(await raw.text());
          if(signal.signature!==emg.signature)throw Error('條件基線與作業肌電的處理設定不同');
          if(signal.audit.clock==='epoch_ms'&&emg.audit.clock==='epoch_ms'&&signal.audit.end>=emg.audit.start)
            throw Error('條件基線應在正式量測前完成');
          A.conditionBaseline(signal,p.start,p.end,ctx.limits);
          baseline={...record,data:{...p,source_id:'sha256:'+p.sha256},rawPath:dir+p.filename};
        }
        const reserved=ownRefs.flatMap(x=>x.data.trials?.map(r=>r.sha256)??[]);
        if(new Set(reserved).size!==reserved.length||reserved.includes(emgHash))throw Error('MVC 重複使用同一原始錄製或與作業檔相同');
        sourceIdentities.set(emgSource.path,{ctx,role:'EMG',leaf:emgSource.name});
        sourceIdentities.set(binding.path,{ctx,role:'EMG',leaf:basename(binding.path)});
        const originalPrefix=emgSource.path.slice(0,-emgSource.name.length)+'原始檔名/';
        for(const path of batchFiles.keys())if(path.startsWith(originalPrefix))sourceIdentities.set(path,{ctx,role:'EMG',leaf:'原始檔名/'+basename(path)});
        for(const rec of [...ed,...qs])sourceIdentities.set(rec.path,{ctx,role:'品質',leaf:basename(rec.path)});
        for(const r of ownRefs.filter(r=>r.path)){
          const prefix=r.path.slice(0,r.path.lastIndexOf('/')+1);
          for(const path of batchFiles.keys())if(path.startsWith(prefix))sourceIdentities.set(path,{ctx:r.data,role:'MVC_'+r.data.muscle,leaf:path.slice(prefix.length)});
        }
        batchGroups.push({id:g.id,key:g.key,side,front,emg,emgHash,emgSource,binding,context:ctx,
          refs:ownRefs,electrode:ed[0],qualities:qs,baseline});
      }catch(e){scanIssues.push(issue(g.key,e.message,[...g.side,...g.front,...bindings.filter(b=>b.id===g.id)].map(x=>x.path).join(' | ')));}
    }
    for(const e of emgs)if(!batchGroups.some(g=>g.emgSource.alternatives.includes(e.path)))scanIssues.push(issue(e.id.key,'肌電尚無一致的正式配對資料，請確認拍攝資料及原始檔雜湊',e.path));
    const uses=new Map();
    for(const g of batchGroups)uses.set(g.emgHash,(uses.get(g.emgHash)??[]).concat(g));
    batchGroups=batchGroups.filter(g=>{
      const matches=uses.get(g.emgHash);if(matches.length===1)return true;
      scanIssues.push(issue(g.key,'同一原始肌電綁定多個試次，下列來源需人工核對',matches.map(x=>x.emgSource.path).join(' | ')));
      return false;
    });
    E('scopeKey').replaceChildren(...batchGroups.map(g=>new Option(g.key+' · '+g.context.session+' · '+g.context.date,g.id)));
    E('exportScope').onchange=()=>{
      const all=E('exportScope').value;
      const choices=all==='condition'?[...new Set(batchGroups.map(g=>g.context.subject+'/'+g.context.condition))].map(x=>new Option(x,x)):all==='subject'?[...new Set(batchGroups.map(g=>g.context.subject))].map(x=>new Option(x,x)):
        batchGroups.map(g=>new Option(g.key+' · '+g.context.session+' · '+g.context.date,g.id));
      E('scopeKey').replaceChildren(...choices);E('scopeKey').disabled=all==='all'||all==='analysis';
    };
    E('exportScope').onchange();
    renderBatch();
    renderConflicts();
    message('batchResult','✓ 找到 '+batchGroups.length+' 組可複核資料，'+scanIssues.length+' 項來源需處理。'+
      (scanIssues.length?'\n'+scanIssues.map(i=>[i.key,i.error,i.source].filter(Boolean).join(' · ')).join('\n'):''));
    E('runBatch').disabled=!batchFiles.size;
  }catch(e){message('batchResult',e);}
  finally{E('scan').disabled=false;}
};

function renderConflicts(){
  for(const conflict of conflicts){
    const section=document.createElement('details'), title=document.createElement('summary');
    title.textContent=conflict.trial+' · '+conflict.role+' 來源衝突';section.append(title);
    for(const option of conflict.options){
      const item=document.createElement('p');
      item.textContent=option.alternatives.join('、')+' · SHA-256 '+option.content_digest+
        (option.meta?.start_epoch_ms?' · 影像原始起點 '+option.meta.start_epoch_ms+' ms':'');
      const original=batchFiles.get(option.path), rawLink=document.createElement('button');
      item.textContent+=' · '+original.size+' bytes';
      if(option.id?.role==='EMG')original.text().then(value=>{const e=A.parseEMG(value);item.textContent+=' · 原始 '+e.audit.start+'～'+e.audit.end+' ms · 最大缺樣 '+e.audit.max_missing_ms+' ms';}).catch(e=>{item.textContent+=' · '+e.message;});
      rawLink.type='button';rawLink.textContent='下載原件比較';
      rawLink.onclick=()=>save(basename(option.path),original,original.type);
      section.append(item,rawLink);
    }
    const select=document.createElement('select');select.setAttribute('aria-label','選擇已核對的來源');
    for(const option of conflict.options)select.add(new Option(option.path,option.content_digest));section.append(select);
    const who=control(section,'核對人'),why=control(section,'選擇理由'),button=document.createElement('button');
    button.textContent='保存來源選擇並重新掃描';
    button.onclick=()=>{
      if(!who.value.trim()||!why.value.trim()){message('batchResult','需要核對人與來源選擇理由');return;}
      sourceChoices[conflict.key]={sha:select.value,operator:who.value.trim(),reason:why.value.trim(),at:new Date().toISOString()};
      localStorage.setItem('hf045:source_choices',JSON.stringify(sourceChoices));E('scan').click();
    };
    section.append(button);E('batchCards').prepend(section);
  }
}
function control(host,text,type='text',value=''){
  const l=document.createElement('label'), input=document.createElement('input');input.type=type;
  if(type==='checkbox')input.checked=!!value;else input.value=value??'';
  if(type==='checkbox'){l.className='check';l.append(input,document.createTextNode(text));}else{l.textContent=text;l.append(input);}
  host.append(l);return input;
}
function renderBatch(){
  for(const g of batchGroups)if(g.videoURL)URL.revokeObjectURL(g.videoURL);
  E('batchCards').replaceChildren();
  for(const g of batchGroups){
    const saved=mergeState.trials[g.id], values=saved?.sha256===g.emgHash&&saved.side_run===g.side.meta.run_id&&saved.front_run===g.front.meta.run_id?structuredClone(saved):{};
    values.sha256=g.emgHash;values.side_run=g.side.meta.run_id;values.front_run=g.front.meta.run_id;
    values.points??={};values.correction??={};
    const card=document.createElement('details');card.className='trialcard';
    const title=document.createElement('summary');title.textContent=g.key+' · '+g.context.date+' · 貼片 '+g.context.session;card.append(title);
    const expl=document.createElement('p');expl.textContent='先選要標記的事件，再從每條曲線各點一次。細線是候選，請對照影片及肌電確認。第三個事件只驗證前後兩點的校正效果。';card.append(expl);
    const roles=['side','front','emg'], selected=document.createElement('select');selected.setAttribute('aria-label','目前要標記的事件');
    for(const [i,t] of [[1,'前同步'],[3,'獨立驗證'],[2,'後同步']])selected.add(new Option(t,''+i));
    card.append(selected);
    const note=document.createElement('p');note.setAttribute('role','status');
    const describe=()=>{note.textContent=[1,3,2].map(n=>({1:'前同步',3:'獨立驗證',2:'後同步'})[n]+' '+roles.filter(v=>Number.isFinite(values.points[v+n])).length+'／3').join(' · ');};
    card.append(note);describe();
    const operator=control(card,'確認人','text',values.operator);
    const descriptions={};
    for(const [i,t] of [[1,'前同步事件或辨識依據'],[3,'獨立驗證事件或辨識依據'],[2,'後同步事件或辨識依據']])
      descriptions[i]=control(card,t,'text',values['event'+i]);
    const confirm=control(card,'我已核對三份資料中的同一物理事件','checkbox',values.confirmed);
    const traces={};const plots=document.createElement('div');card.insertBefore(plots,operator.parentElement);
    const check=document.createElement('button');check.textContent='檢查同步結果';
    const state=document.createElement('p');state.setAttribute('role','status');const comparison=document.createElement('div');card.append(check,state,comparison);
    const correction=document.createElement('details');correction.innerHTML='<summary>看側面影片與複核分段</summary><p>側面取放時間是分析起訖。程式用手腕進放料區代表放料。若需要修正，拖曳側面圖選取每次取放範圍，留下原因。</p>';
    const clip=document.createElement('video');clip.className='review-video';clip.controls=true;clip.preload='metadata';clip.playsInline=true;
    if(g.side.video){g.videoURL=URL.createObjectURL(g.side.video);clip.src=g.videoURL;correction.append(clip);}
    const initial=document.createElement('p');
    const origin=g.side.meta.start_epoch_ms??+g.side.frames[0].epoch_ms;
    initial.textContent=g.side.summary.map(r=>A.num(r.start_epoch_ms)===null?'第 '+r.cycle+' 次未辨識':'第 '+r.cycle+' 次 '+((+r.start_epoch_ms-origin)/1000).toFixed(2)+'–'+((+r.end_epoch_ms-origin)/1000).toFixed(2)+' 秒').join(' · ');
    correction.append(initial);
    const reviewBox=document.createElement('details');reviewBox.innerHTML='<summary>保留人工品質複核</summary><p>重大缺陷請選保留複核或重測。修改區間後也要記下理由，原始警示仍會保留。</p>';
    values.review??={};
    const verdict=document.createElement('select');verdict.setAttribute('aria-label','複核結果');
    for(const [value,label] of [['','尚未複核'],['confirmed','已確認，保留原警示'],['keep_review','保留待複核'],['retake','需要重測']])verdict.add(new Option(label,value));
    verdict.value=values.review.decision??'';reviewBox.append(verdict);
    const reviewWho=control(reviewBox,'品質複核人','text',values.review.operator),reviewWhy=control(reviewBox,'品質複核原因','text',values.review.reason);card.append(reviewBox);
    const sourceVerified=control(card,'已對照影片／原始事件與配對紀錄，核對來源警示','checkbox',values.review.sourceVerified);
    const revise=control(correction,'使用人工修正區間','checkbox',values.correction.enabled);
    const corrWho=control(correction,'修正人','text',values.correction.operator), reason=control(correction,'修正原因','text',values.correction.reason);
    const cSelect=document.createElement('select');cSelect.setAttribute('aria-label','要修正的取放');cSelect.add(new Option('第 1 次取放','1'));cSelect.add(new Option('第 2 次取放','2'));
    const corrStatus=document.createElement('p');corrStatus.setAttribute('role','status');
    const describeCorrection=()=>{corrStatus.textContent=[1,2].map(i=>{const range=values.correction[i];return '第 '+i+' 次 '+(range?range.map(t=>((t-origin)/1000).toFixed(2)).join('–')+' 秒':'未選修正');}).join(' · ');};
    correction.append(cSelect,corrStatus);describeCorrection();card.append(correction);
    const graphLabel={side:'側面肩部投影角（°）',front:'正面肩部投影角（°）',emg:'肌電 Processed（µV）'};
    for(const role of roles){
      const host=document.createElement('div');host.className='trace-panel';
      const list=document.createElement('select');list.setAttribute('aria-label',graphLabel[role]+'候選');
      const button=document.createElement('button');button.textContent='選到目前事件';button.disabled=true;
      let pick;
      button.onclick=()=>{const t=+list.value;if(!list.value)return;const sorted=points.filter(x=>Number.isFinite(x[0])&&Number.isFinite(x[1]));const best=sorted.reduce((a,b)=>Math.abs(b[0]-t)<Math.abs(a[0]-t)?b:a,sorted[0]);if(best)pick?.(best[0]);};
      const points=role==='emg'?g.emg.rows.map(r=>[r[0],r[2+1+g.context.channels.indexOf('UT')]]):
        g[role].frames.filter(r=>r.quality==='valid').map(r=>[+r.epoch_ms,A.num(r.angle_deg)]);
      traces[role]=points;
      const hints=role==='emg'?A.candidates(g.emg,1+g.context.channels.indexOf('UT')).events.map(x=>x.time):
        angleCandidates(points,(g[role].meta.sync_events||[]).map(r=>+r.epoch_ms).filter(Number.isFinite));
      list.add(new Option('候選位置（選用）',''));
      const zero=points[0]?.[0]??0;
      for(const t of hints)list.add(new Option(((t-zero)/1000).toFixed(2)+' 秒',''+t));
      list.onchange=()=>button.disabled=!list.value;
      const set=t=>{if(!Number.isFinite(t))return;values.points[role+selected.value]=t;confirm.checked=false;state.textContent='';comparison.replaceChildren();describe();readCard();};
      pick=set;
      HFChart(host,graphLabel[role],points,{hints,onPick:set,onRange:(a,b)=>{
        if(role!=='side'||!correction.open||!revise.checked)return;
        values.correction[cSelect.value]=[a,b];describeCorrection();readCard();
      }});
      host.append(list,button);plots.append(host);
    }
    const seek=document.createElement('label');seek.textContent='影片查看秒數（從錄影起點算）';
    const n=document.createElement('input');n.type='number';n.min='0';n.step='.01';seek.append(n);
    if(g.side.video){const jump=document.createElement('button');jump.textContent='跳到影片位置';
      jump.onclick=()=>{if(n.value!==''&&+n.value>=0&&Number.isFinite(clip.duration)&&+n.value<=clip.duration)clip.currentTime=+n.value;
        else corrStatus.textContent='請等待影片載入，並輸入影片內的秒數。';};
      correction.append(seek,jump);}
    card.oninput=()=>{if(!confirm.checked)state.textContent='';readCard();};
    check.onclick=()=>{
      try{
        const d=readCard(),p=A.limits(g.side.meta.config.quality_limits);
        const sm=A.syncModel(d.sideToEmg,p),fm=A.syncModel(d.frontToEmg,p);
        state.textContent=[['側面',sm],['正面',fm]].map(([v,m])=>v+' '+(m.pass?'✓ 通過':'⚠ 超過門檻')+
          ' · 前／後原始偏移 '+m.offset_before_ms.toFixed(1)+'／'+m.offset_after_ms.toFixed(1)+' ms · 斜率 '+m.slope.toFixed(7)+
          ' · 漂移 '+m.drift_ppm.toFixed(1)+' ppm · 第三事件校正時間 '+((m.corrected3-g.emg.audit.start)/1000).toFixed(3)+
          ' 秒（EMG 起點） · 殘差 '+m.residual.toFixed(1)+' ms').join('｜');
        comparison.replaceChildren();
        const heading=document.createElement('h4');heading.textContent='共同時間軸（從前同步起算）';comparison.append(heading);
        const domain=[sm.y1,sm.y2];
        for(const role of roles){const box=document.createElement('div');box.className='trace-panel';comparison.append(box);
          const map=role==='side'?sm.map:role==='front'?fm.map:t=>t;
          HFChart(box,graphLabel[role],traces[role].map(([t,v])=>[map(t),v]),{domain,hints:[sm.y1,sm.y3,sm.y2]});}
      }catch(e){comparison.replaceChildren();state.textContent='⚠ '+e.message;}
    };
    function readCard(){
      Object.assign(values,{operator:operator.value,confirmed:confirm.checked,event1:descriptions[1].value,
        event2:descriptions[2].value,event3:descriptions[3].value});
      Object.assign(values.correction,{enabled:revise.checked,operator:corrWho.value,reason:reason.value});
      const changed=verdict.value!==values.review.decision||reviewWho.value!==values.review.operator||reviewWhy.value!==values.review.reason;
      values.review={decision:verdict.value,operator:reviewWho.value,reason:reviewWhy.value,sourceVerified:sourceVerified.checked,at:changed?new Date().toISOString():values.review.at};
      mergeState.trials[g.id]=values;
      try{localStorage.setItem('hf042:merge_settings',JSON.stringify(mergeState));}catch{}
      const {operator:who,confirmed,event1,event2,event3,points}=values;
      const timing=role=>({operator:who,confirmed,event1,event2,event3,x1:points[role+1],x2:points[role+2],x3:points[role+3],
        y1:points.emg1,y2:points.emg2,y3:points.emg3});
      return {sideToEmg:timing('side'),frontToEmg:timing('front'),review:values.review,correction:revise.checked?{operator:corrWho.value,reason:reason.value,
        cycles:[1,2].map(cycle=>({cycle,start:values.correction[cycle]?.[0],end:values.correction[cycle]?.[1]}))}:null};
    }
    g.read=readCard;
    E('batchCards').append(card);
  }
}
E('loadManifest').onchange=async()=>{
  try{
    const m=JSON.parse(await E('loadManifest').files[0].text());
    if(m.version!=='0.4.2'||!m.trials)throw Error('請使用 v0.4.2 整合設定');
    mergeState.trials=m.trials;renderBatch();
  }catch(e){message('batchResult',e);}
};
E('runBatch').onclick=async()=>{
  E('runBatch').disabled=true;
  try{
    const mode=E('exportScope').value, pick=E('scopeKey').value;
    const included=batchGroups.filter(g=>mode==='trial'?g.id===pick:mode==='subject'?g.context.subject===pick:mode==='condition'?g.context.subject+'/'+g.context.condition===pick:true);
    if(new Set(included.map(g=>g.context.study_id??'hf-lab')).size>1)
      throw Error('本批次包含多個研究代號，請按研究分開匯出，不可混合試次分母。');
    if(['trial','subject','condition'].includes(mode)&&!included.length)throw Error('請選擇可匯出的試次或受測者');
    const keys=new Set(included.map(g=>g.key));
    const errors=scanIssues.filter(e=>!['trial','subject','condition'].includes(mode)||keys.has(e.key));
    const all=[],audit=[],reviews=[],out=[],progress=[],requiredSources=new Set();
    const latestMVCEvents=(await LabStorage.get(HFMVCBatch.ID+'project'))?.data?.events??[];
    for(const g of included){
      const {key,context}=g;
      for(const r of [g.side,g.front,g.emgSource,g.binding,...g.refs,g.electrode,...g.qualities,g.baseline].filter(Boolean))requiredSources.add(r.path);
      if(g.baseline?.rawPath)requiredSources.add(g.baseline.rawPath);
      try{
        const d=g.read();
        const p=A.limits(g.side.meta.config.quality_limits);
        const batch={...g,...d,emgName:g.emgSource.name,emgBinding:g.binding.data,sourceVerified:d.review?.sourceVerified===true,conditionBaseline:g.baseline?.data,
          mvc:g.refs.map(x=>{
            const data=x.data, hold=data.quality_hold??HFMVCBatch.referenceHold(data,latestMVCEvents);
            return hold?{channel:data.channel,muscle:data.muscle,quality_hold:hold}:data;
          }),electrode:g.electrode?.data,signalQuality:g.qualities.map(x=>x.data)};
        let before=[];
        try{before=A.batchTrial({...batch,correction:null});}catch(e){if(!d.correction)throw e;}
        const rows=d.correction?A.batchTrial(batch):before;
        let review=null;
        if(d.review?.operator||d.review?.decision||d.correction){
          const original=before.length?before:[{flags:'source_intervals_unavailable',severe_quality:true,
            original:g.side.summary.map(r=>({cycle:r.cycle,start:r.start_epoch_ms,end:r.end_epoch_ms,flags:r.review_required}))}];
          try{review=A.reviewAudit(d.review,original,rows,!!d.correction);}
          catch(e){const denied={key,id:g.id,requested:d.review,reviewed_utc:d.review?.at,blocked:e.message,original,reviewed:rows,correction:d.correction};reviews.push(denied);rememberReview(g.id,denied);throw e;}
          reviews.push({key,id:g.id,...review});rememberReview(g.id,review);
        }
        rows.forEach(r=>{
          r.trial_id=g.id;
          if(!review)Object.assign(r,A.reviewDecision(r));
          if(review){
            r.original_quality_flags=review.original_flags.join('|');
            r.reviewed_utc=review.reviewed_utc;r.reviewed_by=review.operator;r.review_decision=review.decision;r.needs_retake=review.needs_retake;
            Object.assign(r,A.reviewDecision(r,review));
            if(review.needs_retake)r.flags=[r.flags,'operator_retake'].filter(Boolean).join('|');
          }
        });
        all.push(...rows);
        const side=A.syncModel(d.sideToEmg,p),front=A.syncModel(d.frontToEmg,p);
        audit.push({key,trial_id:g.id,measurement_mode:'formal',context,condition_baseline:g.baseline?.data??null,
          source_selections:Object.fromEntries(Object.entries(sourceChoices).filter(([k])=>k.startsWith(g.id+'/'))),correction:d.correction,sideSync:side,frontSync:front,review,
          emg_full_file:g.emg.audit,emg_intervals:rows.map(r=>({cycle:r.cycle,from:r.start_emg_ms,to:r.end_emg_ms,
            coverage_pct:r.emg_coverage_pct,max_gap_ms:r.emg_max_gap_ms,anomalies:r.emg_interval_anomalies,anchor_anomalies:r.emg_anchor_anomalies})),
          source_paths:[g.side.path,g.front.path,g.emgSource.path,g.binding.path,...g.refs.map(x=>x.path),g.electrode?.path,...g.qualities.map(x=>x.path)].filter(Boolean),
          pose_warning_events:Object.fromEntries(['side','front'].map(v=>[v,g[v].frames.filter(r=>r.warning_codes&&r.warning_codes!=='NA').map(r=>({time_ms:+r.epoch_ms,warning:r.warning_codes}))])),
          original_side_intervals:g.side.summary.map(r=>({cycle:r.cycle,start:r.start_epoch_ms,end:r.end_epoch_ms,review_required:r.review_required}))});
      }catch(e){errors.push(issue(key,e.message,g.emgSource.path));}
    }
    const summary=A.selectAttempts(A.trialMeans(all),decisions);
    const trials=summary.selected;lastAttempts=summary.attempts;
    E('chosenAttempt').replaceChildren(...lastAttempts.map(t=>new Option(t.key+' · '+t.session+' · '+(t.formal_eligible?'合格':'待複核')+(t.selected?' · 已選':'')+(t.revoked?' · 已撤銷':''),t.trial_id)));
    const planned=plannedTrials(all);
    for(const row of planned)if(trials.some(t=>t.subject===row.subject&&t.condition===row.condition&&t.trial===row.trial)){row.status='selected';row.review_required=false;}
    for(const t of lastAttempts){
      const g=included.find(x=>x.id===t.trial_id);
      progress.push({...t,id:HFModes.unique(g.context)+'/analysis',base_key:HFModes.key({...g.context,attempt:1}),
        state:t.needs_retake?'需重測':t.selected?'已完成':'需複核',view:'analysis',time:new Date().toISOString()});
    }
    for(const e of errors){
      for(const row of planned.filter(r=>e.key.startsWith(r.subject+'_'+r.condition+'_R'+HFModes.pad(r.trial)+'_')))
        if(row.status==='missing')row.status='missing_sources';
    }
    const hashes=[],seen=new Map(),names=new Set();
    for(const [path,file] of batchFiles){
      const id=sourceIdentities.get(path);
      if(['trial','subject','condition'].includes(mode)){
        const same=id&&included.some(g=>g.context.subject===id.ctx.subject&&g.context.session===id.ctx.session&&
          (id.ctx.measurement_mode==='mvc'||HFModes.key(g.context)===HFModes.key(id.ctx)&&g.context.date===id.ctx.date));
        if(!same&&!requiredSources.has(path))continue;
      }
      const sha256=usedSourceHashes.get(file)??await hash(file),previous=seen.get(sha256);
      if(previous&&!path.includes('/原始檔名/'))errors.push(issue('','內容雜湊重複（原件保留）',previous+' | '+path));
      else if(!previous)seen.set(sha256,path);
      const archiveName=id?HFModes.path(id.ctx,id.role)+'/'+id.leaf:'待確認來源/'+path;
      let destination=archiveName,j=1;
      while(names.has(destination))destination=archiveName+'__來源'+(++j);
      names.add(destination);
      hashes.push({original_path:path,archived_path:mode==='analysis'?null:destination,bytes:file.size,sha256});
      if(mode!=='analysis')out.push({name:destination,data:file});
    }
    const root='05_Analysis/';
    const json=(name,data)=>out.push({name:root+name+'.json',data:JSON.stringify(data,null,2)});
    const csv=(name,rows,keys)=>out.push({name:root+name+'.csv',data:A.toCSV(rows,keys)});
    const fallback=['key','trial_id','measurement_mode','date','subject','condition','session','trial','attempt','ch1_muscle','ch2_muscle',...A.measurementFields,'review_required','flags'];
    csv('all_cycles',all,all.length?Array.from(new Set(all.flatMap(Object.keys))):[...fallback,'cycle','emg_coverage_pct','emg_max_gap_ms']);
    csv('all_trials',trials,trials.length?Array.from(new Set(trials.flatMap(Object.keys))):[...fallback,'formal_eligible']);
    csv('all_attempts',lastAttempts,lastAttempts.length?Array.from(new Set(lastAttempts.flatMap(Object.keys))):[...fallback,'formal_eligible','selected']);
    json('selection_history',decisions);
    json('source_selections',sourceChoices);
    json('analysis_versions',{application_version:'0.4.6.1',schema_version:'hf-lab-research-1',sop_version:'hf-lab-sop-01',analysis_version:'hf-lab-cycle-2',statistical_version:'hf-lab-r-1'});
    for(const t of trials){const g=included.find(x=>x.id===t.trial_id);const p=g?.context;
      if(p?.measurement_id&&window.HFCloud?.enabled())window.HFCloud.report('passed',{room:p.cloud_room,id:p.measurement_id,rev:p.cloud_revision,hash:p.cloud_hash}).catch(()=>{});}
    csv('planned_trials',planned);csv('missing_trials',planned.filter(x=>/missing|incomplete/.test(x.status)),Object.keys(planned[0]));
    csv('errors',errors,['key','error','source']);json('audit',audit);json('quality_reviews',reviews);json('quality_review_history',Object.fromEntries(included.map(g=>[g.id,reviewHistory[g.id]??[]])));json('merge_settings',mergeState);
    json('progress',{kind:'hf_progress',records:progress});json('source_sha256',{entries:hashes,original_zip:batchOrigins});
    const name=mode==='trial'?included[0].key+'_整包.zip':mode==='subject'?pick+'_正式整包.zip':mode==='analysis'?'HF042_分析總表.zip':'HF042_正式資料整包.zip';
    const combinedBytes=out.reduce((s,f)=>s+(f.data?.size??new TextEncoder().encode(String(f.data)).length),0);
    const chunks=A.splitArchive(out,+E('zipChunk').value*1024**2);E('zipEstimate').textContent='預估 '+(combinedBytes/1024**2).toFixed(1)+' MB，共 '+chunks.length+' 包。';
    let storageFailed=false;
    try{await LabStorage.save({id:'formal/Analysis/'+new Date().toISOString(),name,files:out,meta:{version:'0.4.2',measurement_mode:'formal',reference_ids:[...new Set(all.flatMap(r=>[r.AD_reference_id,r.UT_reference_id]).filter(Boolean))],
      study_id:included[0]?.context?.study_id??'hf-lab',mvc_quality_policy:A.mvcQualityPolicy.version,evidence_summary:{eligible:trials.map(A.plannedKey),reviewed:[...new Set(all.filter(r=>!!r.reviewed_utc).map(A.plannedKey))]}}});HFPlan.importProgress(progress);}
    catch{storageFailed=true;}
    E('zipParts').replaceChildren();
    for(const [i,files] of chunks.entries()){
      const filename=chunks.length===1?name:name.replace(/\.zip$/,'_part'+HFModes.pad(i+1)+'.zip');
      if(chunks.length===1){save(filename,await LabStorage.zip(files),'application/zip');continue;}
      const b=document.createElement('button');b.type='button';b.textContent='下載 '+filename;b.onclick=async()=>{try{save(filename,await LabStorage.zip(files),'application/zip');}catch(e){message('batchResult',e);}};E('zipParts').append(b);
    }
    message('batchResult',(storageFailed?'⚠ 瀏覽器未能另存本機副本，請立即保留 ZIP。':'✓ ')+'已匯出 '+all.length+' 次取放，'+trials.filter(t=>t.formal_eligible).length+' 組可進正式分析，'+errors.length+' 項錯誤或異常紀錄。');
  }catch(e){message('batchResult',e);}
  finally{E('runBatch').disabled=false;}
};

function angleCandidates(points,marks){
  const rates=[];
  for(let i=1;i<points.length;i++){const [t,x]=points[i],[p,y]=points[i-1];if(t>p&&t-p<250&&Number.isFinite(x)&&Number.isFinite(y)){const speed=Math.abs(x-y)*1000/(t-p);if(speed>=20)rates.push({t,speed});}}
  const out=[];
  for(const a of rates.sort((a,b)=>b.speed-a.speed)){if(out.every(t=>Math.abs(t-a.t)>600))out.push(a.t);if(out.length>=16)break;}
  return [...new Set([...marks,...out])].sort((a,b)=>a-b);
}

async function verifyMVCSource(entry,files,getHash){
  const dir=entry.path.slice(0,entry.path.lastIndexOf('/')+1);
  return A.verifyMVCReference(entry.data,(t,kind)=>files.get(dir+(kind==='baseline'?'Baseline/'+t.baseline_evidence.sha256+'.txt':'MVIC'+t.trial+'/'+t.source)),getHash);
}
