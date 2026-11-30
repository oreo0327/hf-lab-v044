'use strict';
const A=HFAnalysis,E=id=>document.getElementById(id);let inspected=null;
const message=(id,e)=>E(id).textContent=e instanceof Error?'錯誤：'+e.message:typeof e==='string'?e:JSON.stringify(e,null,2);
const save=(name,data,type='application/json')=>{let url=URL.createObjectURL(data instanceof Blob?data:new Blob([typeof data==='string'?data:JSON.stringify(data,null,2)],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);};
const getContext=()=>{const plan=window.HFActiveEMG?.plan();if(!plan)throw Error('先載入本次量測設定。');let c={version:plan.version,measurement_mode:plan.measurement_mode,date:plan.date,task:plan.task,pilot_stage:plan.pilot_stage,subject:E('who').value,session:E('session').value.trim(),side:E('side').value,channels:E('channels').value.split(',')};if(!HFAnalysis.sessionOK(c.session))throw Error('請填 session（英數字、底線或減號）');return c;};
async function hash(f){if(!crypto.subtle)throw Error('SHA-256 需要 localhost 或 HTTPS');return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');}
function electrode(){let c=getContext(),checks=Object.fromEntries([...E('electrodes').querySelectorAll('input')].map(x=>[x.dataset.check,x.checked])),notes=E('electrodeNotes').value.trim();return {kind:'electrode_check',...c,checks,notes,confirmed:Object.values(checks).every(Boolean)&&!!notes,created_utc:new Date().toISOString()};}
async function archiveEvidence(plan,kind,record,raw){
  const name=HFModes.names(plan)[kind]??HFModes.key(plan)+'_'+kind+'.json';
  const dir=HFModes.path(plan,'訊號品質'), data=JSON.stringify(record,null,2);
  const files=[{name:dir+'/'+name,data}];
  if(raw)files.push({name:dir+'/原始波形/'+raw.name,data:raw});
  const id=HFModes.unique(plan)+'/'+kind+'/'+record.created_utc;
  try{await LabStorage.save({id,name,files,meta:{version:'0.4.2',measurement_mode:plan.measurement_mode,config:plan}});}
  catch{
    save(name,record);HFPlan.noteFile(plan,kind,name,'downloadStarted');
    HFNaming.render(E('emgNames'),plan,HFPlan.acquired(plan));
    throw Error('瀏覽器保存失敗，已觸發品質 JSON 下載。請保存並核對下載檔及原始波形。');
  }
  HFPlan.noteFile(plan,kind,name,'localSaved');
  save(name,record);
  HFPlan.noteFile(plan,kind,name,'downloadStarted');
  HFPlan.record(plan,'已取得',kind,name);
  HFNaming.render(E('emgNames'),plan,HFPlan.acquired(plan));
  return name;
}
E('saveElectrode').onclick=async()=>{
  try{
    const plan=HFActiveEMG.plan(), result=electrode();
    if(!result.confirmed)throw Error('請完成五項確認及位置、操作者紀錄');
    await archiveEvidence(plan,'electrode',result);
    message('electrodeStatus','✓ 已保存在此瀏覽器，並已觸發電極紀錄下載。');
  }catch(e){message('electrodeStatus',e);}
};
function wave(e,ch){let rows=e.rows,n=rows.length,step=Math.max(1,Math.floor(n/1200)),pts=[];for(let i=0;i<n;i+=step)pts.push(rows[i]);let lo=Math.min(...pts.map(x=>x[ch+2])),hi=Math.max(...pts.map(x=>x[ch+2]));return `<svg viewBox="0 0 1000 180" role="img" aria-label="CH${ch} Processed 波形"><polyline fill="none" stroke="#007a7b" stroke-width="1.5" points="${pts.map(r=>`${20+960*(r[0]-rows[0][0])/Math.max(1,rows.at(-1)[0]-rows[0][0])},${145-110*(r[ch+2]-lo)/Math.max(.001,hi-lo)}`).join(' ')}"/><text x="20" y="18">CH${ch} Processed ${lo.toFixed(1)}–${hi.toFixed(1)} µV</text><text x="20" y="174">${rows[0][0]} ms → ${rows.at(-1)[0]} ms</text></svg>`;}
E('mvcInputs').innerHTML=[1,2,3].map(i=>`<div class="trialcard"><h3>第 ${i} 次</h3><input id="mvcFile${i}" type="file" accept=".txt,.csv"><div id="mvcWave${i}"></div><details><summary>進階：檢查原始記錄時間</summary><div class="fields"><label>最大維持開始 ms<input id="mvcStart${i}" type="number" step="any"></label><label>最大維持結束 ms<input id="mvcEnd${i}" type="number" step="any"></label></div></details><pre id="mvcAudit${i}"></pre></div>`).join('');
function mvcPlot(i,x){const ch=+E("mvcChannel").value;HFChart(E("mvcWave"+i),"最大維持區間 · 請拖曳選取",x.emg.rows.map(r=>[r[0],r[ch+2]]),{onRange:(start,end)=>{E("mvcStart"+i).value=start;E("mvcEnd"+i).value=end;}});}
const mvcFiles=new Map();for(let i=1;i<=3;i++)E('mvcFile'+i).onchange=async()=>{try{let f=E('mvcFile'+i).files[0];mvcFiles.delete(i);E('mvcStart'+i).value='';E('mvcEnd'+i).value='';E('mvcWave'+i).replaceChildren();let e=A.parseEMG(await f.text());mvcFiles.set(i,{emg:e,file:f,sha256:await hash(f)});mvcPlot(i,mvcFiles.get(i));message('mvcAudit'+i,'✓ 已讀取 '+e.audit.usable+' 筆。請拖曳波形選取最大維持區間。');}catch(e){message('mvcAudit'+i,e);}};
E('mvcChannel').onchange=()=>{for(let [i,x]of mvcFiles)mvcPlot(i,x);};
E('computeMVC').onclick=async()=>{try{if(!E('mvcSameSession').checked)throw Error('請確認三次 MVC 的同次貼片與通道');let c=getContext(),trials=[1,2,3].map(i=>{let x=mvcFiles.get(i);if(!x)throw Error('請讀取三份 MVC');return {...x,source:x.file.name,start:A.num(E('mvcStart'+i).value),end:A.num(E('mvcEnd'+i).value)};});if(new Set(trials.map(x=>x.sha256)).size!==3)throw Error('三次 MVC 檔案內容重複');let ref=A.mvc(trials,c,+E('mvcChannel').value);ref.version='0.4.1';ref.confirmed=true;ref.operator=E('mvcOperator').value.trim();if(!ref.operator)throw Error('請填確認人');const dir=c.subject+'/'+c.session+'/MVC/CH'+ref.channel+'/';const raw=trials.map((x,i)=>({name:dir+'MVIC'+(i+1)+'/'+x.file.name,data:x.file}));raw.push({name:dir+'reference.json',data:JSON.stringify(ref,null,2)});message('mvcResult','✓ '+ref.muscle+' 參考值 '+ref.value.toFixed(2)+' µV，已保留三份原始檔與維持區間。');save(c.subject+'_'+c.session+'_CH'+ref.channel+'_mvc.zip',await LabStorage.zip(raw),'application/zip');}catch(e){message('mvcResult',e);}};
function showCandidates(){if(!inspected)throw Error('先解析 EMG');let cut=A.num(E('candidateThreshold').value);const ch=+E('inspectChannel').value, rising=A.candidates(inspected,ch,{threshold:cut});message('candidateResult','找到 '+rising.events.length+' 個訊號候選，需對照原始影片判讀。');HFChart(E('wave'),'肌電波形（µV）',inspected.rows.map(r=>[r[0],r[ch+2]]),{hints:rising.events.map(x=>x.time),onRange:(a,b)=>{const prefix=E('qualityRange').value;E(prefix+'Start').value=a;E(prefix+'End').value=b;}});}
E('inspectFile').onchange=()=>{inspected=null;E('wave').replaceChildren();E('audit').textContent='請重新讀取所選的資料。';['baselineStart','baselineEnd','contractStart','contractEnd','utStart','utEnd'].forEach(id=>E(id).value='');};
E('inspect').onclick=async()=>{try{let f=E('inspectFile').files[0];if(!f)throw Error('請選擇 TXT');inspected=A.parseEMG(await f.text());E('wave').innerHTML=wave(inspected,+E('inspectChannel').value);message('audit','✓ '+f.name+' · '+inspected.audit.usable+' 筆可用樣本 · 覆蓋 '+inspected.audit.coverage_pct.toFixed(1)+'%');showCandidates();}catch(e){inspected=null;message('audit',e);}};
E('findCandidates').onclick=()=>{try{showCandidates();}catch(e){message('candidateResult',e);}};
E('inspectChannel').onchange=()=>{if(inspected){E('wave').innerHTML=wave(inspected,+E('inspectChannel').value);showCandidates();}};
E('checkQuality').onclick=async()=>{
  try{
    const plan=window.HFActiveEMG?.plan(), c=getContext();
    if(!inspected)throw Error('先讀取本次肌電波形。');
    const operator=E('qualityOperator').value.trim();
    if(!operator||!E('noiseCheck').checked)throw Error('請填確認人並核對雜訊、接線及動作反應。');
    const interval=k=>[A.num(E(k+'Start').value),A.num(E(k+'End').value)];
    const q=A.independentSignal(inspected,{baseline:interval('baseline'),AD:interval('contract'),UT:interval('ut')},c.channels,plan.limits,
      {ratioMin:+E('ratioMin').value,baselineLimit:+E('baselineMax').value});
    const file=E('inspectFile').files[0];
    const result={...c,kind:'signal_quality',condition:plan.condition??null,operator,noise_confirmed:true,channel_map:c.channels,
      signature:inspected.signature,source:file.name,source_sha256:await hash(file),created_utc:new Date().toISOString(),...q};
    message('qualityResult',(q.pass?'✓ 時間與平坦訊號檢查通過':'⚠ 時間不可靠或訊號平坦')+
      '。基線幅值與收縮比值只供提醒。'+q.channels.map(ch=>'\n'+(ch.muscle==='AD'?'前三角肌':'上斜方肌')+
      '（CH'+ch.channel+'）：基線 '+(ch.quiet?.toFixed(1)??'—')+' µV、收縮 '+(ch.processed?.toFixed(1)??'—')+' µV、比值 '+(ch.ratio?.toFixed(2)??'—')).join(''));
    await archiveEvidence(plan,'quality',result,file);
  }catch(e){message('qualityResult',e);}
};
const unzip=LabStorage.unzip;
function plannedTrials(rows){let result=[];for(let p=1;p<=6;p++)for(let c=1;c<=6;c++)for(let r=1;r<=5;r++){let rs=rows.filter(x=>x.subject==='P'+p&&x.condition==='C'+c&&x.trial===r),attempts=[...new Set(rs.map(x=>x.attempt))];result.push({subject:'P'+p,condition:'C'+c,trial:r,attempts:attempts.join('|'),complete_attempts:attempts.filter(a=>rs.filter(x=>x.attempt===a).length===2).join('|'),status:!rs.length?'missing':attempts.length>1?'multiple_attempts_manual_selection':rs.length!==2?'incomplete':'recorded',review_required:!rs.length||attempts.length>1||rs.length!==2||rs.some(x=>x.review_required)});}return result;}
