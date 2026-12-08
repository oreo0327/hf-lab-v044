/* Shared analysis for the formal experiment. */
(function (root, factory) {
  if (typeof module !== 'undefined') module.exports = factory;
  else Object.assign(root.HFAnalysis, factory(root.HFAnalysis));
})(globalThis, function (A) {
  'use strict';
  const defaults = Object.freeze({mae:10, rmse:12, max:20, sampleMs:2000,
    stableSD:3, validPct:80, coveragePct:90, maxGap:250, fps:10, emgPct:95, syncMs:100});
  const captureDefaults = Object.freeze({threshold:0.5,radius:6,dwell:120,gap:500,timeout:15,minFps:10,dark:45,blur:45});
  const finite = Number.isFinite;
  const captureKey=value=>JSON.stringify(Object.keys(captureDefaults).map(k=>value?.[k]));
  const required = (ok, message) => { if (!ok) throw Error(message); };
  const arm = subject => subject === 'P6' ? 'left' : 'right';
  const sessionOK = s => typeof s === 'string' && /^[A-Za-z0-9_-]+$/.test(s);
  const validAngle = row => row.quality === 'valid' && A.num(row.angle_deg) !== null && +row.angle_deg >= 0 && +row.angle_deg <= 180;
  function limits(value = defaults) {
    const result = {...value};
    for (const k of Object.keys(defaults)) {
      required(typeof result[k] === 'number' && finite(result[k]) && result[k] > 0, '品質設定無效：'+k);
    }
    required(result.sampleMs >= 2000 && result.sampleMs <= 30000 && result.fps <= 120 &&
      ['validPct','coveragePct','emgPct'].every(k => result[k] <= 100), '品質參數超出範圍');
    return result;
  }
  function limitKey(value) { return JSON.stringify([...Object.keys(defaults).map(k => value[k]),value.emgMaxGap??20]); }
  function context(config) {
    const key = A.identity(config);
    const condition = A.condition(config);
    required(config.condition === condition, '缺少或不一致的 C1–C6 條件');
    required(sessionOK(config.session), '缺少或無效的本次貼片紀錄');
    required((config.hand ?? config.side) === arm(config.subject), '操作側與受測者規則不符');
    return key;
  }
  function frameQuality(frames, from, to, settings = defaults) {
    required(finite(from) && finite(to) && to > from, '影格區間無效');
    const segment = frames.filter(r => {
      const t = A.num(r.epoch_ms);
      return t !== null && t >= from && t < to;
    });
    const times = new Set();
    let reversed = 0, duplicates = 0, previous = -Infinity;
    const valid = [];
    for (const r of segment) {
      const t = +r.epoch_ms;
      if (t < previous) reversed++;
      previous = t;
      if (times.has(t)) duplicates++;
      times.add(t);
      if (validAngle(r)) valid.push(t);
    }
    const inferred = new Set(segment.filter(r => !['busy_skipped','inference_error','NA',''].includes(r.quality) && r.quality).map(r => +r.epoch_ms));
    const ordered = [...new Set(valid)].sort((a,b) => a-b);
    // Each valid inference covers one nominal inference period forward.
    const period = 1000/settings.fps;
    let covered = 0, end = from, maxGap = 0, gapStart = from;
    for (const t of ordered) {
      const next = Math.min(to, t+period);
      covered += Math.max(0, next-Math.max(end,t));
      end = Math.max(end,next);
      maxGap = Math.max(maxGap,t-gapStart);
      gapStart = t;
    }
    maxGap = Math.max(maxGap,to-gapStart);
    const coverage = 100*covered/(to-from);
    const fps = inferred.size*1000/(to-from);
    const validPct = inferred.size ? 100*ordered.length/inferred.size : 0;
    const flags = [];
    if (validPct < settings.validPct) flags.push('valid_frames_low');
    if (coverage < settings.coveragePct) flags.push('frame_time_coverage_low');
    if (maxGap > settings.maxGap) flags.push('frame_gap');
    if (fps < settings.fps) flags.push('inference_fps_low');
    if (duplicates || reversed) flags.push('frame_timestamp_order');
    return {valid_pct:validPct, time_coverage_pct:coverage, max_gap_ms:maxGap,
      inferred_fps:fps, duplicates, reversed, valid_n:ordered.length, flags};
  }
  function stable(frames, from, to, settings = defaults) {
    required(to-from >= settings.sampleMs, '取樣時間不足，請重新保持姿勢');
    const quality = frameQuality(frames,from,to,settings);
    const angles = frames.filter(r => +r.epoch_ms >= from && +r.epoch_ms < to && validAngle(r)).map(r => +r.angle_deg);
    const mean = A.mean(angles);
    const sd = mean === null ? null : Math.sqrt(A.mean(angles.map(x => (x-mean)**2)));
    const pass = quality.valid_n >= Math.ceil(settings.fps*settings.sampleMs/1000) &&
      quality.flags.length === 0 && sd !== null && sd <= settings.stableSD;
    return {...quality, from, to, mean, sd, pass};
  }
  function checkView(view, expected, config) {
    required(A.accepts('capture',view?.meta?.version) && view.meta.config, '缺少新版'+expected+'量測資料');
    const c = view.meta.config, key = context(config);
    if(view.meta.version!=='0.4.1')required(view.meta.measurement_mode==='formal'&&c.measurement_mode==='formal'&&view.meta.date===config.date&&c.date===config.date,'量測模式或日期不一致');
    required(c.view === expected && context(c) === key && c.session === config.session && c.hand === config.side,
      '正側面受測者、操作側、本次貼片紀錄或試次不符');
    required(view.meta.condition_key === key && !!view.meta.run_id, '影片中繼資料試次鍵缺漏或不符');
    if(view.meta.version==='0.4.3'&&view.meta.angle_validation?.pass){const a=view.meta.angle_validation.context;required(a?.view===expected&&a.subject===c.subject&&a.hand===c.hand&&a.session===c.session&&a.model===view.meta.sha256,'正側面校驗與視角、貼片、受測者或模型不符');}
    for (const rows of [view.frames,view.summary]) {
      required(rows?.length, '缺少影格或取放摘要');
      for (const row of rows) {
        required(context(row) === key && row.condition_key === key && row.session === c.session &&
          row.hand === c.hand && row.view === expected && row.run_id === view.meta.run_id &&
          (view.meta.version==='0.4.1'||row.measurement_mode==='formal'&&row.date===c.date)&&(!c.measurement_id||row.measurement_id===c.measurement_id&&+row.cloud_revision===c.cloud_revision), 'CSV 與量測紀錄身分不符');
      }
    }
    required(view.summary.length === 2 && view.summary.some(r => +r.cycle === 1) &&
      view.summary.some(r => +r.cycle === 2), '取放摘要必須各有第 1、2 次');
    required(view.frames.every(r => A.num(r.epoch_ms) !== null), '影格記錄時間無效');
  }
  function samePlacement(record, ctx, channels = record?.channels) {
    return record?.subject === ctx.subject && record.session === ctx.session &&
      record.side === ctx.side && JSON.stringify(channels) === JSON.stringify(ctx.channels);
  }
  function syncModel(data, settings = defaults) {
    const m = A.anchors(data);
    const {x3,y3} = data;
    required(typeof data.event3 === 'string' && data.event3.trim() &&
      finite(x3) && finite(y3) && x3 > m.x1 && x3 < m.x2 && y3 > m.y1 && y3 < m.y2,
      '請選前後錨點之間、獨立於校正的第三個共同事件');
    const corrected3 = m.map(x3), residual = corrected3-y3;
    return {...m, corrected3, residual, pass:Math.abs(residual)<=settings.syncMs,
      offset_before_ms:m.y1-m.x1, offset_after_ms:m.y2-m.x2,
      precision:'independent_event_residual_only'};
  }
  function reviewIntervals(summary, correction, sideBounds) {
    if (!correction) return summary.map(r => ({...r, original_start_ms:A.num(r.start_epoch_ms),original_end_ms:A.num(r.end_epoch_ms)}));
    required(correction.operator?.trim() && correction.reason?.trim(), '修正分段需留下操作者與原因');
    required(correction.cycles?.length === 2 && correction.cycles.map(c => +c.cycle).join(',') === '1,2' &&
      correction.cycles[0].end <= correction.cycles[1].start, '修正分段需依順序提供兩段不重疊區間');
    return summary.map(r => {
      const c = correction.cycles.find(x => +x.cycle === +r.cycle);
      required(finite(c.start) && finite(c.end) && c.start < c.end &&
        c.start >= sideBounds[0] && c.end <= sideBounds[1], '修正時間超出側面原始記錄');
      return {...r, start_epoch_ms:c.start,end_epoch_ms:c.end,complete:true,
        original_start_ms:A.num(r.start_epoch_ms),original_end_ms:A.num(r.end_epoch_ms)};
    });
  }
  function emgTiming(e,from,to,p=defaults,anchors=[]) {
    const all=e.audit.anomalies??[];
    const anomalies=all.filter(r=>r.start<to&&r.end>from).map(r=>({...r,affected_start_ms:Math.max(from,r.start),affected_end_ms:Math.min(to,r.end)}));
    const anchor_anomalies=all.filter(r=>r.type==='reverse'&&anchors.some(t=>r.start<=t&&t<r.end));
    const first=Math.ceil(from), end=Math.ceil(to);
    const lo=A.lower(e.rows,from),hi=A.lower(e.rows,to);
    let prior=first-1,max_gap_ms=0;
    for(let i=lo;i<hi;i++){
      max_gap_ms=Math.max(max_gap_ms,e.rows[i][0]-prior-1);
      prior=e.rows[i][0];
    }
    max_gap_ms=Math.max(max_gap_ms,end-prior-1,0);
    const flags=[];
    if(anomalies.some(r=>r.type==='reverse')||anchor_anomalies.length)flags.push('emg_time_location_unreliable');
    if(anomalies.some(r=>r.type==='duplicate'))flags.push('emg_interval_duplicate');
    if(max_gap_ms>(p.emgMaxGap??20))flags.push('emg_interval_gap_high');
    if(A.interval(e,from,to).coverage_pct<p.emgPct)flags.push('emg_coverage_low');
    return {anomalies,anchor_anomalies,max_gap_ms,flags,severe:flags.some(x=>x!=='emg_interval_duplicate')};
  }
  function reviewAudit({decision,operator,reason,at=new Date().toISOString()},before,after,corrected=false){
    required(['confirmed','keep_review','retake'].includes(decision)&&operator?.trim()&&reason?.trim()&&Number.isFinite(Date.parse(at)),
      '請選複核結果、填寫原因與操作者');
    const affects=before.concat(after).some(r=>r.severe_quality);
    required(decision!=='confirmed'||!affects,'有嚴重品質缺陷，請保留複核或重測，不能直接通過');
    const needs_retake=decision==='retake';
    return {decision,operator:operator.trim(),reason:reason.trim(),reviewed_utc:at,needs_retake,corrected,
      original:before,reviewed:after,original_flags:[...new Set(before.flatMap(r=>r.flags.split('|').filter(Boolean)))],
      remaining_flags:[...new Set(after.flatMap(r=>r.flags.split('|').filter(Boolean)))]};
  }
  function conditionBaseline(e,from,to,p=defaults){
    required(Number.isSafeInteger(from)&&Number.isSafeInteger(to)&&to-from>=10000&&from>=e.audit.start&&to<=e.audit.end+1,
      '需核對至少 10 秒、位於原始靜坐基線檔內的有效區間');
    const timing=emgTiming(e,from,to,p);
    required(!timing.severe,'條件基線存在嚴重時間異常或缺樣');
    return {...A.interval(e,from,to),timing};
  }
  function batchTrial(t) {
    const c = t.context, key = context(c), e = t.emg;
    required(!c.measurement_mode||c.measurement_mode==='formal','只有正式模式可分析正式試次');
    required(Array.isArray(c.channels) && ['AD,UT','UT,AD'].includes(c.channels.join(',')), '通道必須各對應一個肌群');
    checkView(t.side,'side',c);
    checkView(t.front,'front',c);
    required(t.side.meta.run_id !== t.front.meta.run_id, '正側面來源不能是同一份錄製');
    const cfg = t.side.meta.config, p = limits(cfg.quality_limits);
    if(t.context.measurement_id||cfg.measurement_id||t.front.meta.config.measurement_id){
      for(const k of ['cloud_room','measurement_id','cloud_revision','cloud_hash'])required(!!cfg[k]&&cfg[k]===t.context[k]&&cfg[k]===t.front.meta.config[k],'雲端房間、不可變量測 ID 或版本不符');
    }
    required(cfg.quality_limits && t.front.meta.config.quality_limits && cfg.settings_id &&
      cfg.settings_id === t.front.meta.config.settings_id && limitKey(p) === limitKey(limits(t.front.meta.config.quality_limits)) &&
      captureKey(cfg.capture_settings) === captureKey(t.front.meta.config.capture_settings), '正側面品質設定版本不一致');
    const fi = A.filename(t.emgName);
    const binding = t.emgBinding;
    required(e && fi.key === key && fi.role === 'EMG' && binding &&
      binding.kind === 'emg_binding' && binding.confirmed === true && !!binding.operator?.trim() && context(binding) === key && samePlacement(binding,c) &&
      A.accepts('binding',binding.version) && (binding.version==='0.4.1'||binding.measurement_mode==='formal'&&binding.date===c.date) && binding.settings_id === cfg.settings_id && binding.limits &&
      limitKey(limits(binding.limits)) === limitKey(p) && captureKey(binding.capture) === captureKey(cfg.capture_settings) &&
      binding.view === 'emg' && binding.filename === t.emgName && binding.signature === e.signature &&
      /^[a-f0-9]{64}$/.test(binding.sha256) && binding.sha256 === t.emgHash,
      '需匯入由 EMG 操作員建立、與原檔相符的配對紀錄');
    if (e.meta?.session || e.meta?.session_id) {
      required((e.meta.session ?? e.meta.session_id) === c.session,'EMG 檔頭的貼片紀錄不一致');
    }
    const mvc=[1,2].map(channel=>{
      const refs=(t.mvc??[]).filter(r=>r.channel===channel);
      if(refs.length>1)return {channel,quality_hold:'同一肌群有重複 MVC 參考，請核對版本'};
      const ref=refs[0];
      if(!ref||ref.quality_hold)return ref;
      return samePlacement(ref,c)&&ref.signature===e.signature&&(!ref.measurement_mode||ref.measurement_mode==='mvc')&&ref.muscle===c.channels[channel-1]?
        ref:{channel,quality_hold:'MVC 受測者、貼片、肌群、通道或處理設定不符'};
    });
    if (t.electrode) required(samePlacement(t.electrode,c), '電極紀錄的受測者、貼片或通道不符');
    for (const q of t.signalQuality ?? []) required(samePlacement(q,c,q.channel_map) && q.signature === e.signature, '訊號品質紀錄與正式 EMG 不符');
    required((t.signalQuality ?? []).length <= 1,'同次貼片有重複訊號品質紀錄');
    const sm = syncModel(t.sideToEmg,p), fm = syncModel(t.frontToEmg,p);
    const bounds = v => v.frames.reduce(([lo,hi],r)=>[Math.min(lo,+r.epoch_ms),Math.max(hi,+r.epoch_ms)],[Infinity,-Infinity]);
    const sideBounds = bounds(t.side), frontBounds = bounds(t.front);
    for(const [name,m] of [['side',sm],['front',fm]])if(t[name].meta.version==='0.4.3'){
      const available=new Set(t[name].frames.filter(validAngle).map(r=>+r.epoch_ms));
      required([m.x1,m.x2,m.x3].every(x=>available.has(x)),'共同事件須選在正確裝置的可用影格。');
    }
    for (const [m,[lo,hi]] of [[sm,sideBounds],[fm,frontBounds]]) {
      required(m.x1>=lo && m.x2<=hi && m.y1>=e.audit.start && m.y2<=e.audit.end &&
        e.rows[A.lower(e.rows,m.y1)]?.[0]===m.y1 && e.rows[A.lower(e.rows,m.y2)]?.[0]===m.y2 &&
        e.rows[A.lower(e.rows,m.y3)]?.[0]===m.y3,'同步事件須位於記錄內並選到實際 EMG 樣本');
    }
    required(sm.y1===fm.y1 && sm.y2===fm.y2 && sm.y3===fm.y3,'正側面需使用同一組 EMG 事件');
    const results = [];
    const segments = reviewIntervals(t.side.summary,t.correction,sideBounds);
    let lastEnd = -Infinity;
    for (const s of segments.sort((a,b)=>a.cycle-b.cycle)) {
      if (s.complete !== true && s.complete !== 'true') continue;
      const a = A.num(s.start_epoch_ms), b = A.num(s.end_epoch_ms);
      required(a!==null && b!==null && b>a && a>=lastEnd,'側面取放時間順序不符');
      lastEnd = b;
      const ea = sm.map(a), eb = sm.map(b);
      required(a>=sm.x1 && b<=sm.x2 && ea>=fm.y1 && eb<=fm.y2,'取放區間超出同步錨點，不能外推');
      const fa = fm.x1 + (ea-fm.y1)/fm.slope, fb = fm.x1 + (eb-fm.y1)/fm.slope;
      const sq = frameQuality(t.side.frames,a,b,p), fq = frameQuality(t.front.frames,fa,fb,p);
      const iv = A.interval(e,ea,eb);
      const flags = [...sq.flags.map(x=>'side_'+x),...fq.flags.map(x=>'front_'+x)];
      const timing=emgTiming(e,ea,eb,p,[sm.y1,sm.y2,sm.y3]);
      flags.push(...timing.flags);
      if (!sm.pass || !fm.pass) flags.push('sync_validation_high');
      if (iv.coverage_pct < p.emgPct) flags.push('emg_coverage_low');
      if (!t.electrode?.confirmed) flags.push('electrode_unconfirmed');
      if (!t.signalQuality?.length) flags.push('signal_quality_missing');
      else if (t.signalQuality.some(q=>q.pass===false||q.pass===undefined&&q.channels?.some(ch=>ch.flags?.length))) flags.push('signal_quality_review');
      if(cfg.sop_version==='hf-lab-sop-01'&&!t.conditionBaseline?.confirmed)flags.push('condition_baseline_missing');
      if (t.side.meta.review_required || t.front.meta.review_required) flags.push('source_review');
      const angleSkipped=[t.side,t.front].some(v=>v.meta.angle_validation?.status==='skipped'||v.meta.angle_validation_status==='skipped');
      if (angleSkipped) flags.push('angle_validation_skipped');
      if (!t.side.meta.angle_validation?.pass || !t.front.meta.angle_validation?.pass) flags.push('angle_validation_missing_or_failed');
      const signal = iv.coverage_pct >= p.emgPct && !timing.severe ? iv.processed : [null,null];
      const pct = [1,2].map(ch=>A.formalMVCPercent(signal[ch-1],mvc[ch-1],c,e.signature,ch));
      flags.push(...pct.map(x=>x.flag).filter(Boolean));
      const angle = (v,l,h) => v.frames.filter(r=>+r.epoch_ms>=l && +r.epoch_ms<h && validAngle(r)).map(r=>+r.angle_deg);
      const sa = angle(t.side,a,b), fr = angle(t.front,fa,fb);
      const rawRows = e.rows.slice(A.lower(e.rows,ea),A.lower(e.rows,eb));
      const out = {key,measurement_mode:c.measurement_mode??null,date:c.date??null,subject:c.subject,condition:c.condition,height:cfg.height,tilt:+cfg.tilt,
        trial:+cfg.trial,attempt:+cfg.attempt,session:c.session,side:c.side,cycle:+s.cycle,measurement_id:c.measurement_id??null,cloud_room:c.cloud_room??null,cloud_revision:c.cloud_revision??null,cloud_hash:c.cloud_hash??null,
        settings_id:cfg.settings_id, start_side_ms:a,end_side_ms:b,start_emg_ms:ea,end_emg_ms:eb,
        original_start_side_ms:s.original_start_ms,original_end_side_ms:s.original_end_ms,
        duration_s:(b-a)/1000,side_mean_deg:A.mean(sa),side_peak_deg:sa.length?Math.max(...sa):null,
        front_mean_deg:A.mean(fr),front_peak_deg:fr.length?Math.max(...fr):null,
        emg_coverage_pct:iv.coverage_pct, required_emg_coverage_pct:p.emgPct,required_emg_gap_ms:p.emgMaxGap??20,emg_samples:iv.n, emg_max_gap_ms:timing.max_gap_ms,
        emg_interval_anomalies:timing.anomalies, emg_anchor_anomalies:timing.anchor_anomalies, severe_quality:angleSkipped||timing.severe||!sm.pass||!fm.pass||sq.flags.length>0||fq.flags.length>0,
        source_emg:t.emgName,source_verified:t.sourceVerified===true,condition_baseline_source_id:t.conditionBaseline?.source_id??null,
        side_sync_residual_ms:sm.residual,front_sync_residual_ms:fm.residual,sync_pass:sm.pass&&fm.pass,
        side_sync_drift_ppm:sm.drift_ppm,front_sync_drift_ppm:fm.drift_ppm,
        review_required:flags.length>0,flags:[...new Set(flags)].join('|'),analysis_unit:'cycle'};
      out.study_id=cfg.study_id??'hf-lab';
      out.subject_id=c.subject;out.session_id=c.session;
      out.planned_trial_id=[out.study_id,c.subject,c.condition,+cfg.trial].join('/');
      out.measurement_id??=['legacy',c.date,c.session,key].join('/');
      out.attempt_id=[out.planned_trial_id,out.measurement_id,+cfg.attempt].join('/');
      out.cycle_id=[out.attempt_id,+s.cycle].join('/');
      out.analysis_version='hf-lab-cycle-2';
      for (const [prefix,q] of [['side',sq],['front',fq]]) {
        for (const [k,v] of Object.entries(q)) if (k!=='flags') out[prefix+'_'+k]=v;
      }
      c.channels.forEach((muscle,i)=>{
        const ch='ch'+(i+1);
        out[ch+'_muscle']=muscle;
        out[ch+'_raw_mean_uV']=A.mean(rawRows.map(r=>r[i+1]));
        out[ch+'_processed']=signal[i];
        out[ch+'_pctMVC']=pct[i].value;
        out[muscle+'_mean_uV']=signal[i];
        out[muscle+'_pctMVC']=pct[i].value;
        out[muscle+'_reference_id']=pct[i].reference_id??null;
        out[muscle+'_mvc_quality_reason']=pct[i].reason??null;
        out[muscle+'_reference_value']=pct[i].reference_value??null;
        out[muscle+'_reference_method']=pct[i].method??null;
      });
      results.push(out);
    }
    required(results.length,'側面沒有完整取放，請複核影片或重測');
    return results;
  }
  const measurementFields = ['duration_s','AD_mean_uV','UT_mean_uV','AD_pctMVC','UT_pctMVC',
    'ch1_raw_mean_uV','ch2_raw_mean_uV','ch1_processed','ch2_processed','ch1_pctMVC','ch2_pctMVC',
    'side_mean_deg','side_peak_deg','front_mean_deg','front_peak_deg'];
  function trialMeans(rows) {
    const groups = new Map();
    for (const r of rows) {
      if (r.measurement_mode && r.measurement_mode!=='formal') continue;
      const id=r.trial_id??r.key;
      if (!groups.has(id)) groups.set(id,[]);
      groups.get(id).push(r);
    }
    return [...groups.values()].map(rs=>{
      const first=rs[0];
      const out=Object.fromEntries(['study_id','planned_trial_id','attempt_id','analysis_version','AD_reference_id','UT_reference_id','AD_reference_value','UT_reference_value','AD_reference_method','UT_reference_method','AD_mvc_quality_reason','UT_mvc_quality_reason','key','trial_id','measurement_id','cloud_room','cloud_revision','cloud_hash','measurement_mode','date','subject','condition','height','tilt','trial','attempt','session','side','ch1_muscle','ch2_muscle','settings_id'].map(k=>[k,first[k]]));
      const mapMatches = rs.every(r=>['study_id','key','planned_trial_id','attempt_id','measurement_mode','measurement_id','cloud_room','cloud_revision','cloud_hash','date','subject','condition','height','tilt','trial','attempt','session','side','ch1_muscle','ch2_muscle','settings_id','AD_reference_id','UT_reference_id','AD_reference_value','UT_reference_value','AD_reference_method','UT_reference_method'].every(k=>r[k]===first[k]));
      const complete = rs.length===2 && rs.some(r=>r.cycle===1) && rs.some(r=>r.cycle===2);
      const ok = complete && mapMatches && rs.every(r=>r.review_required===false);
      const flags = rs.flatMap(r=>(r.flags||'').split('|')).filter(Boolean);
      if (!complete) flags.push('incomplete_cycles');
      if (!mapMatches) flags.push('cycle_identity_conflict');
      Object.assign(out,{cycles:rs.length,formal_eligible:ok,review_required:!ok,flags:[...new Set(flags)].join('|'),analysis_unit:'trial',
        needs_retake:rs.some(r=>r.needs_retake===true),sync_pass:rs.every(r=>r.sync_pass===true)});
      for (const k of measurementFields) {
        const values=rs.map(r=>r[k]);
        out[k]=ok&&values.every(finite)?(k.endsWith('_peak_deg')?Math.max(...values):A.mean(values)):null;
      }
      for (const k of Object.keys(first).filter(k=>/(_pct$|_ms$|_fps$|_duplicates$|_reversed$|_ppm$|_valid_n$|_samples$)/.test(k)&&!/(start|end)_/.test(k))) {
        const values=rs.map(r=>r[k]).filter(finite);
        out[k]=values.length?(k.includes('residual')?values.reduce((a,b)=>Math.abs(a)>=Math.abs(b)?a:b):
          /(_pct$|_fps$|_valid_n$|_samples$)/.test(k)?Math.min(...values):Math.max(...values)):null;
      }
      return out;
    });
  }
  return {emgTiming,conditionBaseline,reviewAudit,defaults,captureDefaults,limits,limitKey,arm,sessionOK,context,frameQuality,stable,checkView,samePlacement,syncModel,batchTrial,trialMeans,measurementFields};
});

