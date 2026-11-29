'use strict';
(function(){
  const emgRole=new URLSearchParams(location.search).get('role')==='emg';
  document.querySelectorAll('main>section[data-role]').forEach(s=>{s.hidden=s.dataset.role!==(emgRole?'emg':'data');});
  if(!emgRole)return;
  const panel=E('emgPlanPanel');
  let plan=null;
  function apply(p){
    const changed=plan&&(plan.subject!==p.subject||plan.session!==p.session||plan.side!==p.side||plan.channels.join()!==p.channels.join());
    if(changed){
      inspected=null;E('inspectFile').value='';E('inspectFile').dispatchEvent(new Event('change'));
      for(let i=1;i<=3;i++){mvcFiles.delete(i);E('mvcFile'+i).value='';E('mvcWave'+i).replaceChildren();E('mvcAudit'+i).textContent='';E('mvcStart'+i).value='';E('mvcEnd'+i).value='';}
      E('mvcSameSession').checked=false;E('mvcResult').textContent='';
      E('electrodes').querySelectorAll('input').forEach(x=>x.checked=false);E('electrodeNotes').value='';
    }
    if(plan&&A.identity(plan)!==A.identity(p)){E('taskEmg').value='';E('emgConfirm').checked=false;E('bindingState').textContent='';}
    plan=p;E('who').value=p.subject;E('session').value=p.session;E('side').value=p.side;E('channels').value=p.channels.join(',');
    E('emgPlanState').textContent='✓ '+HFPlan.label(p);
    E('emgFilename').textContent=A.identity(p)+'_EMG.txt';
  }
  HFPlan.importer(E('emgPlan'),E('emgPlanState'),apply);
  if(HFPlan.current())apply(HFPlan.current());
  ['who','session','side','channels'].forEach(id=>E(id).disabled=true);
  E('bindEmg').onclick=async()=>{
    try{
      if(!plan)throw Error('先開啟實驗設定');
      const f=E('taskEmg').files[0], filename=A.identity(plan)+'_EMG.txt';
      if(!f)throw Error('先選本次正式作業的 FlexVolt 檔');
      if(f.name!==filename)throw Error('原檔應命名 '+filename+'，請核對後另存，不可任意替舊檔補試次。');
      if(!E('emgConfirm').checked||!E('bindOperator').value.trim())throw Error('請填操作員並確認同次錄製。');
      const e=A.parseEMG(await f.text());
      const data={...plan,kind:'emg_binding',view:'emg',filename,sha256:await hash(f),signature:e.signature,
        confirmed:true,operator:E('bindOperator').value.trim(),created_utc:new Date().toISOString()};
      save(A.identity(plan)+'_EMG_binding.json',data);
      HFPlan.record(plan,'缺少其他設備資料','emg');
      E('bindingState').textContent='✓ 已下載配對紀錄，請與原始 TXT 一起交給整理人員。';
    }catch(e){E('bindingState').textContent='⚠ '+e.message;}
  };
  const timer=E('mvcTimer'), runButton=E('mvcTimerStart'), cancel=E('mvcTimerStop');
  let handle=null, started=0, trial=1, phase=0, target=0;
  const stages=[['漸增施力',4],['維持最大收縮',3],['逐漸放鬆',3],['休息',60]];
  const stop=()=>{clearInterval(handle);handle=null;runButton.disabled=false;cancel.disabled=true;E('mvcChannel').disabled=false;};
  const tick=()=>{
    if(document.hidden){stop();timer.textContent='⚠ 頁面離開前景，本次計時停止。休息後重新開始。';return;}
    const now=performance.now();
    while(now>=target){
      phase++;
      if(phase===stages.length){phase=0;trial++;}
      if(trial>3){stop();timer.textContent='✓ 三次計時完成。請核對三份原始檔及每次最大維持區間。';return;}
      target+=stages[phase][1]*1000;
    }
    timer.textContent='第 '+trial+'／3 次 · '+stages[phase][0]+' '+Math.ceil((target-now)/1000)+' 秒';
  };
  runButton.onclick=()=>{if(!plan){timer.textContent='⚠ 先開啟實驗設定。';return;}if(handle)return;
    trial=1;phase=0;started=performance.now();target=started+4000;
    runButton.disabled=true;cancel.disabled=false;E('mvcChannel').disabled=true;handle=setInterval(tick,100);tick();};
  cancel.onclick=()=>{stop();timer.textContent='已停止。重新開始前先完成休息。';};
})();

