'use strict';
window.HFMVCQualityForm=function(host,prefix){
  const form=document.createElement('div');
  form.innerHTML='<label>黏貼位置紀錄或定位依據<input data-placement></label>'+
    '<label>慣用手<select data-handed><option value="">請確認</option><option value="right">右手</option><option value="left">左手</option><option value="both">雙手</option><option value="unknown">既有紀錄不明</option></select></label>'+
    (prefix==='offlineMVC'?'<label><input type="checkbox" data-wave> 已對照原始波形、量測側、貼片、通道及維持區間</label>'+
      '<label><input type="checkbox" data-rest> 已核對 SOP 休息紀錄（相鄰收縮至少 60 秒）</label>':'')+
    '<label><input type="checkbox" data-group> 差異達 20% 時，已比對三次原始波形與量測紀錄並填依據</label>'+
    (prefix==='offlineMVC'?'<label><input type="checkbox" data-invalid> 已據原始波形或量測紀錄判定不合格</label>':'');
  form.id=prefix+'QualityEvidence';
  host.before(form);
  const base=host.closest('details')??host, fields=document.createElement('div');
  fields.innerHTML='<label><input type="checkbox" data-embedded> 使用本收縮原檔中的已確認靜坐區間（必填起訖）</label>'+
    '<div class="fields"><label>基線開始 ms<input type="number" data-start></label><label>基線結束 ms<input type="number" data-end></label></div>'+
    '<label>基線來源、同次貼片與靜坐判讀理由<textarea data-origin></textarea></label>'+
    '<p>另錄的專用靜坐檔可保持起訖空白，經人工確認後取該專用檔首 10 秒。錄製原檔內的靜坐區間需手動指定。</p>';
  base.append(fields);
  const a=s=>form.querySelector('[data-'+s+']'),b=s=>fields.querySelector('[data-'+s+']');
  return {
    reset(){for(const node of form.querySelectorAll('input[type=checkbox]'))node.checked=false;},
    group:()=>a('group').checked,
    invalid:()=>a('invalid')?.checked===true,
    async collect({plan,channel,operator,reason,sha256,start,end,source,quiet,quietConfirmed,confirmedLive=false}){
      const review=HFAnalysis.mvcReviewEvidence(plan,channel,{source_sha256:sha256,start,end,operator,reason,placement:a('placement').value.trim(),
        handedness:a('handed').value,waveform_confirmed:a('wave')?.checked??confirmedLive,rest_confirmed:a('rest')?.checked??confirmedLive});
      const embedded=b('embedded').checked,file=embedded?source:quiet;
      if(!file||!quietConfirmed)return {review};
      const signal=HFAnalysis.parseEMG(await file.text()), original=signal.audit.start;
      const enteredStart=HFAnalysis.num(b('start').value),enteredEnd=HFAnalysis.num(b('end').value);
      const from=enteredStart??(embedded?null:original),to=enteredEnd??(embedded?null:from+HFAnalysis.mvcQualityPolicy.baseline_min_ms);
      const evidence=HFAnalysis.mvcReviewEvidence(plan,channel,{origin:embedded?'embedded':'independent',operator,reason:b('origin').value.trim(),
        start:from,end:to,source:file.name??'已核對原始檔'});
      const baseline=await HFAnalysis.mvcReadBaseline(file,true,plan.session,evidence);
      return {review,baseline};
    }
  };
};
