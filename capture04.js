'use strict';
(function () {
  const panel=$('angle04'), info=$('validation04');
  const samples=new Map();
  let active=null, stored=null, basis=null, skipped=null;
  const settings=()=>HFAnalysis.limits((window.HFWizard?.plan()??window.HFPlan?.current())?.limits);
  const context=()=>JSON.stringify({subject:$('subject').value,hand:$('hand').value,view:$('view').value,
    session:$('session04').value.trim(),model:modelHash,camera:viewRef,settings:settings(),generation});
  panel.innerHTML=[0,45,90].map(angle=>{
    const rad=angle*Math.PI/180, x=40+28*Math.sin(rad), y=22+28*Math.cos(rad);
    return '<fieldset class="angle-card"><legend>'+angle+'° 目標姿勢</legend>'+
      '<svg viewBox="0 0 90 68" role="img" aria-label="'+angle+' 度姿勢示意"><circle cx="40" cy="12" r="6"/><path d="M40 20V56" stroke="#466273" stroke-width="4"/><path d="M40 22L'+x+' '+y+'" stroke="#007770" stroke-width="6"/></svg>'+
      '<label>量角器實測（°）<input id="actual'+angle+'" type="number" min="0" max="180" step="any"></label>'+
      '<button type="button" data-angle="'+angle+'">開始穩定取樣</button><p id="sample'+angle+'" aria-live="polite">待取樣</p></fieldset>';
  }).join('');
  function clear(reset=true) {
    stored=null; skipped=null;
    if (reset) {
      if (active) clearInterval(active.timer);
      active=null; samples.clear(); basis=null;
      for (let angle of [0,45,90]) $('sample'+angle).textContent='待取樣';
    }
    info.textContent='請完成三個姿勢的量角器讀值與取樣。';
    if(!reset)controls();
  }
  panel.querySelectorAll('[data-angle]').forEach(button=>button.onclick=()=>{
    if (run || active) return;
    const angle=+button.dataset.angle;
    if (!stream || !viewRef || !validPreview()) {
      info.textContent='⚠ 先固定相機、確認基準視角，讓肩、肘、髖清楚入鏡。';
      return;
    }
    const plan=window.HFWizard?.plan();
    if(['cal_side','cal_front'].includes(plan?.task)&&window.HFCloud?.enabled()&&!window.HFCloud.captureActive?.()){
      const guard=window.HFCloud.gate();
      if(guard){info.textContent='⚠ '+guard;return;}
      window.HFCloud.captureStarted();
    }
    const current=context();
    if (basis!==current) { clear(); basis=current; }
    samples.delete(angle);
    stored=null; skipped=null;
    const start=performance.now()+3000, p=settings(), end=start+p.sampleMs;
    const sample={angle,start,end,rows:[]};
    active=sample;
    sample.timer=setInterval(()=>{
      if (active!==sample) return;
      if (current!==context() || document.hidden || !stream) { clear(); return; }
      const now=performance.now();
      if (now<start) $('sample'+angle).textContent='準備 '+Math.ceil((start-now)/1000)+' 秒';
      else if (now<end) $('sample'+angle).textContent='保持姿勢 '+Math.ceil((end-now)/1000)+' 秒';
      else {
        clearInterval(sample.timer);
        active=null;
        const out=HFAnalysis.stable(sample.rows,start,end,p);
        samples.set(angle,out);
        $('sample'+angle).textContent=out.pass
          ? '✓ '+out.valid_n+' 筆，平均 '+out.mean.toFixed(1)+'°，標準差 '+out.sd.toFixed(1)+'°'
          : '⚠ 取樣未通過（'+out.valid_n+' 筆、覆蓋 '+out.time_coverage_pct.toFixed(0)+'%）。固定姿勢、改善光線或關閉其他程式後重試。';
        controls();
      }
    },100);
    controls();
  });
  $('validate04').onclick=()=>{
    try {
      if (!viewRef || basis!==context()) throw Error('相機或設定已改變，請重新取樣。');
      const data=[0,45,90].map(target=>{
        const sample=samples.get(target);
        if (!sample?.pass) throw Error(target+'° 尚未完成有效穩定取樣。');
        return {target,actual:$('actual'+target).value,measured:sample.mean,sample};
      });
      const p=settings(), result=HFAnalysis.calibration(data,{mae:p.mae,rmse:p.rmse,max:p.max});
      stored={basis,result}; skipped=null;
      info.textContent=(result.pass?'✓ 通過':'⚠ 未通過')+' · 平均絕對角度誤差 '+result.mae.toFixed(1)+'° · RMSE '+result.rmse.toFixed(1)+'° · 最大差 '+result.max.toFixed(1)+'°'+
        (result.pass?'':'。檢查拍攝平面、肩肘髖骨架與量角器讀值後，重測差異較大的姿勢。');
    } catch(e) { stored=null; skipped=null; info.textContent='⚠ '+e.message; }
    controls();
  };
  $('clear04').onclick=()=>clear();
  panel.querySelectorAll('input').forEach(x=>x.addEventListener('input',()=>clear(false)));
  const skipAllowed=()=>{
    const p=window.HFWizard?.plan();
    return !!p && !['cal_side','cal_front'].includes(p.task) && !window.HFCloud?.enabled() && !p.measurement_id && !new URLSearchParams(location.search).has('room');
  };
  const skipCurrent=()=>skipAllowed()&&skipped?.basis===context();
  window.HFCapture04={
    skipAllowed, skipped:()=>!!skipCurrent(),
    skip:()=>{
      if(run||stopping||active||!skipAllowed()||!stream||!viewRef||!validPreview())return false;
      if(!HFAnalysis.sessionOK($('session04').value.trim()))return false;
      skipped={basis:context(),at:new Date().toISOString()};
      info.textContent='⚠ 已跳過三角度校驗；可錄製原始資料，角度未驗證，不得直接納入正式分析。';
      controls();return true;
    },
    error:c=>!HFAnalysis.sessionOK(c.session)?'請填本次貼片紀錄':stored?.result.pass&&stored.basis===context()||skipCurrent()?'':'請完成三角度校驗，或選擇未校驗錄製',
    recordingSnapshot:()=>stored?.result.pass&&stored.basis===context()?{...stored.result,context:JSON.parse(stored.basis)}:skipCurrent()?{pass:false,status:'skipped',reason:'operator_skipped_angle_validation',skipped_utc:skipped.at,context:JSON.parse(skipped.basis)}:null,
    snapshot:()=>stored?.basis===context()?{...stored.result,context:JSON.parse(stored.basis)}:null,
    lock:recording=>panel.querySelectorAll('input,button').forEach(x=>x.disabled=recording||!!active),
    observe:(time,result,blocking)=>{if(active && time>=active.start && time<active.end)
      active.rows.push({epoch_ms:time,quality:blocking?'blocked':result.quality,angle_deg:result.angle});},
    active:()=>!!active, invalidate:()=>clear()
  };
  controls();
})();

