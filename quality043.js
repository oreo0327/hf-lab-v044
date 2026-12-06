/* Release checks and repeat selection shared by browser and Node. */
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory;
  else Object.assign(root.HFAnalysis,factory(root.HFAnalysis));
})(globalThis,function(A){
  'use strict';
  const need=(yes,error)=>{if(!yes)throw Error(error);};
  const comparable=p=>({subject:p.subject,session:p.session,side:p.side??p.hand,channels:p.channels,settings_id:p.settings_id,
    limits:p.limits,capture:p.capture??p.capture_settings,processing:p.processing??null});
  const scope=p=>Object.fromEntries(Object.entries(comparable(p)).filter(([k])=>k!=='processing'));
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function independentSignal(e,windows,channels,limits,{ratioMin=2,baselineLimit=50}={}){
    need(['AD,UT','UT,AD'].includes(channels?.join(',')),'請核對兩個通道的肌群。');
    const names=['baseline','AD','UT'], spans=names.map(k=>windows[k]);
    need(spans.every(r=>r?.length===2&&r.every(Number.isFinite)&&r[0]<r[1]),'請分別選取靜坐、前三角肌收縮、上斜方肌收縮的區間。');
    need(spans[0][1]-spans[0][0]>=10000,'靜坐基線至少 10 秒。');
    need(spans.every((r,i)=>spans.every((s,j)=>i===j||r[1]<=s[0]||s[1]<=r[0])),'靜坐與兩個收縮區間不可重疊。');
    const checks=Object.fromEntries(names.map(k=>[k,{window:windows[k],...A.interval(e,...windows[k]),timing:A.emgTiming(e,...windows[k],limits)}]));
    const results=['AD','UT'].map(muscle=>{
      const ch=channels.indexOf(muscle), c=checks[muscle], base=checks.baseline;
      const raw=e.rows.slice(A.lower(e.rows,c.window[0]),A.lower(e.rows,c.window[1])).map(r=>r[ch+1]);
      const mean=A.mean(raw), sd=raw.length?Math.sqrt(A.mean(raw.map(v=>(v-mean)**2))):null;
      const quiet=base.processed[ch], processed=c.processed[ch], ratio=quiet>0?processed/quiet:null;
      const findings=[];
      if(base.timing.severe||c.timing.severe)findings.push('time_unreliable');
      if(sd===null||sd<0.01)findings.push('flat_signal');
      if(quiet!==null&&quiet>baselineLimit)findings.push('baseline_notice');
      if(ratio===null||ratio<ratioMin)findings.push('contraction_notice');
      return {muscle,channel:ch+1,quiet,processed,ratio,raw_sd:sd,flags:findings};
    });
    return {checks,channels:results,pass:!results.some(r=>r.flags.some(x=>['time_unreliable','flat_signal'].includes(x))),
      notices:results.flatMap(r=>r.flags.filter(x=>x.endsWith('_notice')))};
  }
  const severity={
    emg_time_location_unreliable:'severe',emg_interval_gap_high:'severe',emg_coverage_low:'severe',
    mvc_context_mismatch:'severe',mvc_quality_not_verified:'missing_evidence',sync_validation_high:'severe',missing_mvc:'missing_evidence',source_review:'explainable',
    emg_interval_duplicate:'correctable',signal_quality_missing:'review',signal_quality_review:'review',
    electrode_unconfirmed:'missing_evidence',angle_validation_missing_or_failed:'missing_evidence',above_100_review:'explainable',condition_baseline_missing:'missing_evidence',operator_retake:'retake'
  };
  function reviewDecision(current,audit){
    const flags=(current.flags||'').split('|').filter(Boolean);
    const original=audit?.original_flags??flags;
    const severe=current.severe_quality||flags.some(x=>severity[x]==='severe');
    const resolved=[];
    if(audit?.decision==='confirmed'&&!severe){
      for(const f of flags){
        if(severity[f]==='explainable'&&audit.operator?.trim()&&audit.reason?.trim()&&Number.isFinite(Date.parse(audit.reviewed_utc??audit.at))){
          const exists=f==='above_100_review'?['AD','UT'].some(m=>current[m+'_pctMVC']>100&&current[m+'_reference_id']&&current[m+'_reference_value']>0):
            current.source_verified===true;
          if(exists)resolved.push(f);
        }
        // Duplicate timestamps were excluded before recomputing coverage and means.
        if(f==='emg_interval_duplicate'&&current.emg_coverage_pct>=current.required_emg_coverage_pct&&
          current.emg_max_gap_ms<=current.required_emg_gap_ms)resolved.push(f);
      }
    }
    const remaining=flags.filter(f=>!resolved.includes(f));
    const decision=audit?.decision??'unreviewed';
    const quality=decision==='retake'?'retake':severe?'severe':remaining.length?
      remaining.every(f=>severity[f]==='correctable')?'correctable':'review':
      decision==='keep_review'?'review':resolved.length||original.length?'notice':'normal';
    return {...current,original_quality_flags:original.join('|'),recomputed_flags:flags.join('|'),resolved_flags:resolved.join('|'),
      review_decision:decision,quality_state:quality,needs_retake:decision==='retake',
      flags:remaining.join('|'),review_required:!['notice','normal'].includes(quality)};
  }
  const plannedKey=p=>[p.subject,p.condition,'R'+String(p.trial).padStart(2,'0')].join('_');
  function selectAttempts(attempts,decisions={}){
    const rows=attempts.map(a=>({...a,planned_key:plannedKey(a),selected:false,selection_reason:null}));
    const group=new Map();
    for(const a of rows){
      if(a.measurement_mode!=='formal'||!/^P[1-6]$/.test(a.subject)||!/^C[1-6]$/.test(a.condition)||!(a.trial>=1&&a.trial<=5))continue;
      const list=group.get(a.planned_key)??[];list.push(a);group.set(a.planned_key,list);
    }
    const selected=[];
    for(const [key,groupRows] of group){
      const records=decisions[key]??[];
      const revoked=new Set(records.filter(r=>r.action==='revoke').map(r=>r.id));
      const eligible=groupRows.filter(r=>r.formal_eligible===true&&!r.review_required&&!revoked.has(r.trial_id))
        .sort((a,b)=>String(a.date).localeCompare(String(b.date))||a.attempt-b.attempt||String(a.trial_id).localeCompare(String(b.trial_id)));
      const chosen=[...records].reverse().find(r=>r.action==='choose'&&eligible.some(a=>a.trial_id===r.id));
      const next=eligible.find(a=>a.trial_id===chosen?.id)??eligible[0];
      for(const a of groupRows)if(revoked.has(a.trial_id))a.revoked=true;
      if(!next)continue;
      next.selected=true;
      next.selection_reason=chosen?'reviewed_override':'first_eligible';
      next.selection_operator=chosen?.operator??null;next.selection_at=chosen?.at??null;
      selected.push(next);
    }
    return {selected,attempts:rows};
  }
  function splitArchive(files,limit=512*1024**2){
    need(Number.isFinite(limit)&&limit>=1024&&limit<=3.8*1024**3,'分包上限無效。');
    const parts=[];let part=[],used=0;
    for(const f of files){
      const size=(f.data?.size??new TextEncoder().encode(String(f.data)).length)+200+2*new TextEncoder().encode(f.name).length;
      need(size<0xffffffff-1000,'單一檔案超出 ZIP32 容量，請在本機分開保存。');
      if(part.length&&(used+size>limit||part.length>=60000)){parts.push(part);part=[];used=0;}
      part.push(f);used+=size;
    }
    if(part.length)parts.push(part);
    return parts;
  }
  function mvcName(subject,muscle,index,attempt){
    const pad=n=>String(n).padStart(2,'0');
    need(/^P[1-6]$/.test(subject)&&['AD','UT'].includes(muscle)&&[1,2,3].includes(index)&&Number.isInteger(attempt)&&attempt>=1&&attempt<=99,'MVC 檔名無效。');
    return subject+'_MVC_'+muscle+'_'+pad(index)+'_A'+pad(attempt)+'.txt';
  }
  const mvcQualityPolicy=Object.freeze({
    adc_source:'https://raw.githubusercontent.com/brendan-flynn/FlexVolt/master/www/js/flexvolt.js',
    version:'mvc-qc-0461', clipping_limit_pct:null, approved_by:null, approved_utc:null, effective_utc:'2026-12-06T00:00:00+08:00',
    adc_rounding_uV:0.001, baseline_min_ms:10000, baseline_ratio_notice:2, baseline_level_notice_uV:50, round_spread_notice_pct:20,
    reason:'ADC 使用 FlexVolt 轉碼。截頂比例門檻待研究核定，此版以未達量程邊界的維持視窗作正式放行。10 秒、2 倍及 20% 為研究篩選準則。'
  });
  function mvcRails(e){
    const hw=e.meta?.hardwareSettings, vmax=Number(hw?.vMax);
    // Only use the documented conversion for Raw ADC output.
    if(hw?.exportMode!=='raw'||hw.hpFilterFlag!==false||hw.smoothFilterFlag!==false||
      typeof hw.bitDepth10!=='boolean'||!Number.isFinite(vmax)||vmax<=0)return null;
    const center=hw.bitDepth10?512:128, step=vmax/center;
    return {negative:-vmax,positive:(center-1)*step,step,tolerance:Math.min(mvcQualityPolicy.adc_rounding_uV,step/4)};
  }
  function mvcClipping(e,channel,from=-Infinity,to=Infinity){
    need([1,2].includes(channel),'請確認 Raw 通道');
    const lo=A.lower(e.rows,from), hi=A.lower(e.rows,to), n=hi-lo, rails=mvcRails(e);
    if(!rails||!n)return {samples:n,positive:null,negative:null,total_pct:null,established:false,rails};
    const counts=[0,0], longest=[0,0];
    let streak=0,signedStreak=0,longestRun=0,priorTime=null,priorSign=-1;
    for(let i=lo;i<hi;i++){
      const [time]=e.rows[i], value=e.rows[i][channel];
      const sign=Math.abs(value-rails.positive)<=rails.tolerance?0:Math.abs(value-rails.negative)<=rails.tolerance?1:-1;
      const consecutive=priorTime!==null&&time-priorTime===1;
      if(sign>=0){
        counts[sign]++;
        streak=consecutive?streak+1:1;
        signedStreak=consecutive&&priorSign===sign?signedStreak+1:1;
        longest[sign]=Math.max(longest[sign],signedStreak);longestRun=Math.max(longestRun,streak);
      }else{streak=0;signedStreak=0;}
      priorTime=time;priorSign=sign;
    }
    const summary=i=>({count:counts[i],pct:100*counts[i]/n,longest_run:longest[i]});
    return {samples:n,positive:summary(0),negative:summary(1),longest_run:longestRun,
      total_pct:100*(counts[0]+counts[1])/n,established:true,rails};
  }
  function mvcBaseline(e,baseline,channel,peak,p){
    if(!baseline)return {status:'missing',value:null,ratio:null};
    need(e.signature===baseline.signal.signature,'靜坐基線與 MVC 的 FlexVolt 設定不同');
    const signal=baseline.signal, from=baseline.evidence?.start??signal.audit.start,to=baseline.evidence?.end??from+mvcQualityPolicy.baseline_min_ms;
    const checked=A.conditionBaseline(signal,from,to,p), value=checked.processed[channel-1];
    const adc=mvcClipping(signal,channel,from,to);
    const ratio=value>0?peak.value/value:null;
    return {status:!ratio||ratio<mvcQualityPolicy.baseline_ratio_notice||!adc.established||adc.total_pct>0||value>mvcQualityPolicy.baseline_level_notice_uV?'review':'checked',
      value,ratio,from,to,sha256:baseline.sha256,clipping:adc,source:baseline.file?.name};
  }
  function mvcSpread(values){
    if(values.length!==3||values.some(x=>!Number.isFinite(x)||x<=0))return null;
    const [max,second,min]=[...values].sort((a,b)=>b-a),pct=100*(max-min)/max;
    return {values:[...values],max,second,min,max_to_second:max/second,pct,review:pct>=mvcQualityPolicy.round_spread_notice_pct,criterion:mvcQualityPolicy.round_spread_notice_pct};
  }
  function mvcSignalQuality(e,channel,start,end,p,peak,baseline){
    const selected=mvcClipping(e,channel,peak.start,peak.end),hold=mvcClipping(e,channel,start,end),recording=mvcClipping(e,channel);
    const comparison=mvcBaseline(e,baseline,channel,peak,p);
    return {clipping:{selected,hold,recording},baseline:comparison,
      flags:[...(selected.total_pct>0?['mvc_window_at_rail']:[]),...(recording.total_pct>0?['mvc_recording_at_rail']:[]),
        ...(hold.total_pct>0?['mvc_hold_at_rail']:[]),...(!selected.established?['mvc_rails_unknown']:[]),...(comparison.status==='review'?['mvc_baseline_review']:[]),
        ...(comparison.status==='missing'?['mvc_baseline_missing']:[])]};
  }
  async function mvcReadBaseline(file,confirmed,session,details){
    if(!file)return null;
    need(confirmed,'請確認基線與本次為同貼片、同通道且是靜坐資料');
    const signal=A.parseEMG(await file.text());
    if(signal.meta.session!==undefined||signal.meta.session_id!==undefined)
      need((signal.meta.session??signal.meta.session_id)===session,'基線檔的貼片 session 不符');
    const sha256=await globalThis.LabStorage.sha256(file);
    return {signal,file,sha256,evidence:details&&{...details,sha256}};
  }

  const mvcStatusLabels={pass:'通過',review:'待複核',invalid:'不合格',insufficient:'資料不足'};
  const isSHA=s=>/^[a-f0-9]{64}$/.test(s??'');
  const evidenceContext=(p,channel)=>({study_id:p.study_id??'hf-lab',subject:p.subject,session:p.session,date:p.date,
    side:p.side,muscle:p.channels?.[channel-1],channel,channels:p.channels,settings_id:p.settings_id});
  function sameMVCContext(a,p,channel){
    return Object.entries(evidenceContext(p,channel)).every(([k,v])=>JSON.stringify(a?.[k])===JSON.stringify(v));
  }
  function mvcReviewEvidence(p,channel,entry){
    return {...evidenceContext(p,channel),...entry,reviewed_utc:entry.reviewed_utc??new Date().toISOString()};
  }
  const confirmedTime=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
  function mvcAssessment(e,p,channel,{start,end,sha256,review,baseline,confirmedInvalid=false}={}){
    if(!Number.isFinite(start)||!Number.isFinite(end)){
      const recording=mvcClipping(e,channel);
      return {status:'review',flags:['mvc_hold_unconfirmed'],clipping:{recording},baseline:{status:'missing'}};
    }
    let peak;
    try{peak=A.maximum500(e,start,end,channel);}
    catch(error){return {status:'invalid',flags:['mvc_no_contiguous_window'],clipping:{recording:mvcClipping(e,channel),hold:mvcClipping(e,channel,start,end)},error:error.message};}
    const timing=A.emgTiming(e,start,end,p.limits),window=A.emgTiming(e,peak.start,peak.end,p.limits);
    const values=e.rows.slice(A.lower(e.rows,peak.start),A.lower(e.rows,peak.end)).map(r=>r[channel]);
    const mean=A.mean(values), raw_sd=Math.sqrt(A.mean(values.map(x=>(x-mean)**2)));
    const flags=[];
    const eSession=e.meta.session??e.meta.session_id;
    if(eSession!==undefined&&eSession!==p.session)flags.push('mvc_session_conflict');
    if(timing.severe||window.severe)flags.push('mvc_time_severe');
    if(raw_sd<.01)flags.push('flat_signal');
    if(!review?.waveform_confirmed||!review?.rest_confirmed||!review?.operator?.trim()||!review?.placement?.trim()||
      !['left','right','both','unknown'].includes(review?.handedness)||!confirmedTime(review.reviewed_utc)||
      !isSHA(sha256)||review.source_sha256!==sha256||review.start!==start||review.end!==end||
      !sameMVCContext(review,p,channel))flags.push('mvc_channel_hold_evidence_missing');
    const base=baseline?.evidence;
    const independent=base?.origin==='independent'&&base.sha256!==sha256;
    const embedded=base?.origin==='embedded'&&base.sha256===sha256&&base.end<=start;
    if(!base||!sameMVCContext(base,p,channel)||base.sha256!==baseline?.sha256||!isSHA(base.sha256)||
      !base.operator?.trim()||!base.reason?.trim()||!confirmedTime(base.reviewed_utc)||
      !(independent||embedded)||!Number.isFinite(base.start)||!Number.isFinite(base.end)||
      base.end-base.start<mvcQualityPolicy.baseline_min_ms||
      (baseline.signal.meta.session??baseline.signal.meta.session_id??p.session)!==p.session)flags.push('mvc_baseline_evidence_missing');
    let signal;
    try{signal=mvcSignalQuality(e,channel,start,end,p.limits,peak,flags.includes('mvc_baseline_evidence_missing')?null:baseline);}
    catch(error){signal=mvcSignalQuality(e,channel,start,end,p.limits,peak,null);flags.push('mvc_baseline_invalid');signal.baseline.error=error.message;}
    flags.push(...signal.flags);
    if(signal.clipping.recording.total_pct>0&&!review?.reason?.trim())flags.push('mvc_outside_hold_review_missing');
    const invalid=confirmedInvalid||flags.some(x=>['mvc_session_conflict','mvc_time_severe','flat_signal'].includes(x));
    const blocking=flags.filter(x=>x!=='mvc_recording_at_rail');
    return {...signal,peak,timing,window,raw_sd,flags:[...new Set(flags)],blocking,
      status:invalid?'invalid':blocking.length?'review':'pass',severe:invalid||signal.clipping.selected.total_pct>0||signal.clipping.hold.total_pct>0};
  }
  function mvcGroupQuality(trials,groupReview){
    const valid=trials.filter(x=>x?.status==='pass'), spread=mvcSpread(trials.map(x=>x?.peak?.value));
    if(trials.length!==3||valid.length!==3)return {status:'insufficient',valid_count:valid.length,spread,flags:['mvc_fewer_than_three_valid']};
    const hashes=trials.map(x=>x.sha256);
    if(spread?.review&&(!groupReview?.compared_originals||!groupReview.operator?.trim()||!groupReview.reason?.trim()||
      !confirmedTime(groupReview.reviewed_utc)||JSON.stringify(groupReview.source_hashes)!==JSON.stringify(hashes)))
      return {status:'review',valid_count:3,spread,flags:['mvc_group_difference_unreviewed']};
    return {status:'pass',valid_count:3,spread,flags:[]};
  }
  const mvcQualityMessage=q=>mvcStatusLabels[q.status]+(q.blocking?.length?' · '+q.blocking.map(f=>({
    mvc_window_at_rail:'500 ms 視窗碰到量程邊界',mvc_hold_at_rail:'維持區間碰到量程邊界',mvc_rails_unknown:'無法確認 ADC 量程',
    mvc_baseline_evidence_missing:'缺少同貼片、通道及明確時間的基線證據',mvc_baseline_missing:'缺少有效基線',
    mvc_baseline_review:'基線接近量程邊界、量程不明或出力比低於 2',mvc_baseline_invalid:'基線訊號或設定異常',
    mvc_channel_hold_evidence_missing:'需核對貼片、通道、波形、維持區間及休息紀錄',
    mvc_outside_hold_review_missing:'逐筆核對維持區間外的量程邊界並留下依據',
    mvc_session_conflict:'原始檔貼片不同',mvc_time_severe:'原始時間異常',flat_signal:'Raw 訊號平坦'
  })[f]??f).join('、'):'')+(q.error?' · '+q.error:'');
  function mvcQualityText(q){
    const percentages=r=>r.established?
      '正 '+r.positive.pct.toFixed(2)+'%、負 '+r.negative.pct.toFixed(2)+'%（'+r.samples+' 個可用樣本）':'ADC 上下限無法確認';
    return '500 ms '+percentages(q.clipping.selected)+'；維持 '+percentages(q.clipping.hold)+'；整檔 '+percentages(q.clipping.recording)+'。'+
      (q.baseline.ratio===null?' 基線對照：'+(q.baseline.status==='missing'?'尚未提供':'需人工複核')+'。':
        ' MVC '+q.baseline.ratio.toFixed(2)+' 倍於靜坐基線。');
  }
  return {mvcQualityPolicy,mvcAssessment,mvcReviewEvidence,mvcGroupQuality,mvcStatusLabels,mvcQualityMessage,mvcRails,mvcClipping,mvcSpread,mvcSignalQuality,mvcReadBaseline,mvcQualityText,independentSignal,reviewDecision,selectAttempts,splitArchive,mvcName,qualityScope:scope};
});

