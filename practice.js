'use strict';
(function(){
  const M=HFModes,A=HFAnalysis, by=id=>document.getElementById(id);
  const key='hf042:practice_score';
  const plan=HFPlan.current('practice')??{kind:'hf_experiment_plan',version:'0.4.2',measurement_mode:'practice',
    subject:'P3',side:'right',sideConfirmed:true,date:M.dateNow(),session:M.dateNow().replaceAll('-','')+'-P3-PRACTICE',
    channels:['AD','UT'],attempt:1,settings_id:'practice-demo',limits:{...A.defaults,emgMaxGap:20},capture:A.captureDefaults,equipment:'模擬設備'};
  const name=M.names(plan), folder=M.path(plan,'模擬原始檔'), id=M.key(plan);
  const hz=1000, settings={taskName:'rms',hardwareSettings:{frequency:hz,downSampleCount:1},softwareSettings:{rms:{
    filters:[{type:'RMS',params:{windowSize:{value:30}}},{type:'Offset',params:{offset:{value:5}}}]}}};
  function text(shift=0,missing=false){
    const rows=[];
    for(let t=0;t<=6500;t++){
      if(missing&&t>=1550&&t<1620)continue;
      const pulse=[500,1100,5800].some(x=>Math.abs(t-x)<60);
      const work=[1500,3200].some(x=>t>=x&&t<x+1000);
      rows.push([t,Math.sin(t),Math.cos(t),pulse?120:work?30+shift:8, pulse?155:work?42+shift:10].join(','));
    }
    return JSON.stringify(settings)+'\nTime (ms),Chan 1 Raw,Chan 2 Raw,Chan 1Processed,Chan 2Processed\n'+rows.join('\n');
  }
  const traces={};
  async function pack(){
    const files=[];
    const emg=text(0,by('badDemo').checked);
    files.push({name:folder+'/'+name.emg,data:emg});
    for(const view of ['side','front']){
      const meta={kind:'practice_camera',version:'0.4.2',measurement_mode:'practice',config:{...plan,view},
        sync_events:[500,1100,5800],segments:[[1500,2500],[3200,4200]]};
      const frames=Array.from({length:130},(_,i)=>{
        const t=i*50, move=[500,1100,5800].some(x=>Math.abs(t-x)<80);
        return {measurement_mode:'practice',subject:plan.subject,view,epoch_ms:t,angle_deg:move?45:16+Math.sin(i/6)*9,quality:'valid'};
      });
      files.push({name:folder+'/'+name[view],data:await LabStorage.zip([{name:'meta.json',data:JSON.stringify(meta)},
        {name:'frames.csv',data:A.toCSV(frames)}])});
      traces[view]=frames.map(x=>[x.epoch_ms,x.angle_deg]);
    }
    for(const muscle of ['AD','UT']){
      const trial=[1,2,3].map(i=>A.maximum500(A.parseEMG(text(i)),1500,2500,muscle==='AD'?1:2));
      for(let i=1;i<=3;i++)files.push({name:folder+'/'+id+'_MVC_'+muscle+'_'+M.pad(i)+'.txt',data:text(i)});
      files.push({name:folder+'/'+id+'_MVC_'+muscle+'_REF.json',data:JSON.stringify({version:'0.4.2',measurement_mode:'practice',
        muscle,trial,reference:Math.max(...trial.map(x=>x.value)),purpose:'模擬，不能作正式 MVC'})});
    }
    files.push({name:folder+'/practice_manifest.json',data:JSON.stringify({version:'0.4.2',measurement_mode:'practice',plan})});
    const e=A.parseEMG(emg);traces.emg=e.rows.map(r=>[r[0],r[3]]);
    for(const [view,label] of [['side','側面角度'],['front','正面角度'],['emg','肌電樣本']])HFChart(by(view),label,traces[view],{hints:[500,1100,5800]});
    const timing=A.emgTiming(e,1500,2500,plan.limits);
    by('demoQuality').textContent=timing.severe?'⚠ 模擬第一個取放有缺口，須重測。':'✓ 模擬取放品質檢查通過。';
    files.push({name:folder+'/practice_quality.json',data:JSON.stringify({version:'0.4.2',measurement_mode:'practice',
      timing,intervals:[[1500,2500],[3200,4200]]})});
    return files;
  }
  function download(blob,name){
    const a=document.createElement('a'), url=URL.createObjectURL(blob);
    a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  by('practiceDownload').onclick=async()=>{
    try{
      const files=await pack();
      const blob=await LabStorage.zip(files);
      await LabStorage.save({id:M.unique(plan)+'/demo',name:id,files,meta:{version:'0.4.2',measurement_mode:'practice',config:plan}});
      download(blob,id+'_練習整包.zip');HFPlan.record(plan,'已取得','practice_demo');
      localStorage.setItem(key,'已下載練習包。下一步到資料整理頁匯入並預覽。');
      by('practiceState').textContent=localStorage.getItem(key);
    }catch(e){by('practiceState').textContent='⚠ '+e.message;}
  };
  by('practiceState').textContent=localStorage.getItem(key)||'等待下載模擬資料。';
  HFNaming.render(by('practiceNames'),plan);
})();

