/* HF Lab 0.4: pure analysis functions, shared by browser and Node tests. */
(function(root){'use strict';
const fail=s=>{throw Error(s);};
const num=x=>x===null||x===undefined||String(x).trim()===''?null:Number.isFinite(+x)?+x:null;
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
function csv(text){text=text.replace(/^\uFEFF/,'');let rows=[],row=[],v='',q=false;for(let i=0;i<text.length;i++){let c=text[i];if(q){if(c==='"'&&text[i+1]==='"'){v+='"';i++;}else if(c==='"')q=false;else v+=c;}else if(c==='"'&&!v)q=true;else if(c===','){row.push(v);v='';}else if(c==='\n'){row.push(v.replace(/\r$/,''));if(row.some(x=>x!==''))rows.push(row);row=[];v='';}else v+=c;}if(q)fail('CSV 引號未結束');if(v||row.length){row.push(v.replace(/\r$/,''));rows.push(row);}let head=rows.shift()?.map(x=>x.trim().replace(/^\uFEFF/,''));if(!head||new Set(head).size!==head.length)fail('空白或重複 CSV 欄名');return rows.map((r,i)=>{if(r.length!==head.length)fail('CSV 欄數錯誤：'+(i+2));return Object.fromEntries(head.map((h,j)=>[h,r[j]]));});}
function toCSV(rows,cols=Object.keys(rows[0]||{})){const esc=x=>'"'+String(x===null||x===undefined?'NA':typeof x==='object'?JSON.stringify(x):x).replace(/"/g,'""')+'"';return '\uFEFF'+[cols,...rows.map(r=>cols.map(c=>r[c]))].map(r=>r.map(esc).join(',')).join('\r\n');}
function clean(x){if(Array.isArray(x))return x.map(clean);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).filter(k=>!k.startsWith('$$')).sort().map(k=>[k,clean(x[k])]));return x;}
function processing(meta){const task=meta.taskName,sw=meta.softwareSettings?.[task],hw=meta.hardwareSettings;if(!task||!sw||!Array.isArray(sw.filters)||!hw)fail('缺少處理設定，無法核對 MVC');return JSON.stringify(clean({task,filters:sw.filters,frequency:hw.frequency,downSampleCount:hw.downSampleCount,bitDepth10:hw.bitDepth10,vMax:hw.vMax,smoothFilterFlag:hw.smoothFilterFlag,smoothFilterMode:hw.smoothFilterMode,smoothFilterVal:hw.smoothFilterVal,hpFilterFlag:hw.hpFilterFlag,rmsWindowSizePower:hw.rmsWindowSizePower}));}
function parseEMG(text) {
  text=text.replace(/^\uFEFF/,'');
  const newline=text.indexOf('\n');
  if(newline<0)fail('缺少 JSON 首行');
  const meta=JSON.parse(text.slice(0,newline));
  const columns=['Time (ms)','Chan 1 Raw','Chan 2 Raw','Chan 1Processed','Chan 2Processed'];
  const data=csv(text.slice(newline+1));
  if(!data.length)fail('沒有 EMG 樣本');
  if(columns.some(k=>!(k in data[0])))fail('需 Time (ms)、兩 Raw、兩 Processed 欄');
  if(meta.hardwareSettings?.frequency!==1000||![undefined,1].includes(meta.hardwareSettings?.downSampleCount))
    fail('目前只驗證 1000 Hz、無降採樣格式');
  const rows=data.map((r,i)=>{
    const a=columns.map(k=>num(r[k]));
    if(a.some(x=>x===null)||!Number.isSafeInteger(a[0]))fail('無效或缺值 EMG 列 '+(i+3));
    return a;
  });
  const counts=new Map(), anomalies=[];
  rows.forEach(([t],i)=>{
    counts.set(t,(counts.get(t)||0)+1);
    const prior=rows[i-1]?.[0];
    if(i&&t<prior)anomalies.push({type:'reverse',start:t,end:prior+1,previous:prior,current:t,row:i+3});
  });
  for(const [t,count] of counts)if(count>1)anomalies.push({type:'duplicate',start:t,end:t+1,samples:count});
  const unique=rows.filter(r=>counts.get(r[0])===1).sort((a,b)=>a[0]-b[0]);
  if(!unique.length)fail('沒有唯一時間樣本');
  let gaps=0,maxGap=0,maxTimestampInterval=0;
  for(let i=1;i<unique.length;i++){
    const prior=unique[i-1][0], next=unique[i][0];
    maxTimestampInterval=Math.max(maxTimestampInterval,next-prior);
    if(next-prior<=1)continue;
    gaps++;
    maxGap=Math.max(maxGap,next-prior);
    anomalies.push({type:'gap',start:prior+1,end:next,missing_ms:next-prior-1});
  }
  const rawTimes=[...counts.keys()].sort((a,b)=>a-b);
  let rawMissing=0;
  for(let i=1;i<rawTimes.length;i++)rawMissing=Math.max(rawMissing,rawTimes[i]-rawTimes[i-1]-1);
  const start=unique[0][0],end=unique.at(-1)[0];
  return {meta,rows:unique,signature:processing(meta),audit:{samples:rows.length,usable:unique.length,
    unique_timestamps:counts.size,duplicate_groups:[...counts.values()].filter(n=>n>1).length,
    max_timestamp_interval_ms:maxTimestampInterval,max_missing_ms:Math.max(0,maxTimestampInterval-1),raw_max_missing_ms:rawMissing,
    excluded:rows.length-unique.length,reverse:anomalies.filter(x=>x.type==='reverse').length,gaps,maxGap,
    start,end,anomalies,clock:start>1e12?'epoch_ms':'relative_ms',coverage_pct:100*unique.length/(end-start+1)}};
}
function lower(rows,t){let l=0,h=rows.length;while(l<h){let m=(l+h)>>1;if(rows[m][0]<t)l=m+1;else h=m;}return l;}
function interval(e,a,b){if(!finite(a)||!finite(b)||b<=a)fail('時間區間無效');let l=lower(e.rows,a),h=lower(e.rows,b),n=h-l,expected=Math.ceil(b)-Math.ceil(a),s=[0,0];for(let i=l;i<h;i++){s[0]+=e.rows[i][3];s[1]+=e.rows[i][4];}return {n,coverage_pct:expected?Math.min(100,100*n/expected):0,processed:s.map(x=>n?x/n:null)};}
function calibration(rows,limits={mae:10,rmse:12,max:20}){if(['mae','rmse','max'].some(k=>!finite(limits[k])||limits[k]<0))fail('角度門檻必須為非負數');let out=rows.map(r=>{let target=num(r.target),actual=num(r.actual),measured=num(r.measured);if(![0,45,90].includes(target)||actual===null||actual<0||actual>180||measured===null||measured<0||measured>180)fail('請填入 0/45/90 目標、量角器實測與 YOLO 角度');return {...r,target,actual,measured,error:measured-actual};});if(![0,45,90].every(x=>out.some(r=>r.target===x)))fail('需包含 0°、45°、90°');let mae=mean(out.map(r=>Math.abs(r.error))),rmse=Math.sqrt(mean(out.map(r=>r.error**2))),max=Math.max(...out.map(r=>Math.abs(r.error)));return {rows:out,mae,rmse,max,limits,pass:mae<=limits.mae&&rmse<=limits.rmse&&max<=limits.max,reference:'goniometer_actual',created_utc:new Date().toISOString()};}
function maximum500(e,start,end,channel){if(![1,2].includes(channel)||!finite(start)||!finite(end)||end-start<500)fail('請選通道及至少 500 ms 最大維持區間');if(start<e.rows[0][0]||end>e.rows.at(-1)[0]+1)fail('所選維持區間超出錄製範圍');let l=lower(e.rows,start),h=lower(e.rows,end),best=null,sum=0;for(let i=l;i<h;i++){sum+=e.rows[i][channel+2];if(i-l>=500)sum-=e.rows[i-500][channel+2];if(i-l>=499&&e.rows[i][0]-e.rows[i-499][0]===499){let value=sum/500;if(!best||value>best.value)best={value,start:e.rows[i-499][0],end:e.rows[i][0]+1,n:500};}}if(!best||best.value<=0)fail('區間中沒有完整連續 500 ms 或參考值非正');return {...best,selected_start:start,selected_end:end,channel};}
function context(c){if(!/^P[1-6]$/.test(c?.subject)||!c.session||!['left','right'].includes(c.side)||!Array.isArray(c.channels)||c.channels.length!==2||new Set(c.channels).size!==2||!c.channels.every(x=>['AD','UT'].includes(x)))fail('需受測者、同次貼片 session、左右側及 CH1/CH2 肌群');}
function mvc(trials,c,channel){context(c);if(trials.length!==3||new Set(trials.map(x=>x.source)).size!==3)fail('MVC 需三份不同錄製檔');let signatures=trials.map(x=>x.emg.signature);if(new Set(signatures).size!==1)fail('三次 MVC 處理設定不同');let values=trials.map((x,i)=>({...maximum500(x.emg,x.start,x.end,channel),trial:i+1,source:x.source,sha256:x.sha256||null}));return {version:'0.4',...c,channel,muscle:c.channels[channel-1],signature:signatures[0],trials:values,value:Math.max(...values.map(x=>x.value)),method:'maximum_of_3_selected_hold_500ms_processed_means',created_utc:new Date().toISOString()};}
function percent(value,ref,c,signature,channel){
  return c?.measurement_mode==='formal'?formalMVCPercent(value,ref,c,signature,channel):mvcPercentRatio(value,ref,c,signature,channel);
}
function mvcPercentRatio(value,ref,c,signature,channel){if(!ref)return {value:null,flag:'missing_mvc'};context(c);if(ref.study_id&&ref.study_id!==(c.study_id??'hf-lab')||ref.subject!==c.subject||ref.session!==c.session||ref.side!==c.side||JSON.stringify(ref.channels)!==JSON.stringify(c.channels)||ref.channel!==channel||ref.signature!==signature||!finite(ref.value)||ref.value<=0||ref.method!=='maximum_of_3_selected_hold_500ms_processed_means')return {value:null,flag:'mvc_context_mismatch'};if(!finite(value))return {value:null,flag:'missing_task'};let p=100*value/ref.value;return {value:p,flag:p>100?'above_100_review':'',reference_id:ref.reference_id??'legacy:'+ref.trials?.map(t=>t.sha256).join('+'),reference_value:ref.value,method:ref.method};}
const dataCompatibility=Object.freeze({mvc:['0.4.2','0.4.3'],plan:['0.4.2','0.4.3'],capture:['0.4.1','0.4.2','0.4.3'],binding:['0.4.1','0.4.2','0.4.3']});
const accepts=(kind,version)=>dataCompatibility[kind]?.includes(version)===true;
const verifiedMVC=new WeakMap();
async function verifyMVCReference(ref,getSource,getHash){
  if(!ref||!accepts('mvc',ref.version)||ref.measurement_mode!=='mvc'||ref.valid!==true||ref.confirmed!==true||
    !ref.operator?.trim()||ref.method!=='maximum_of_3_selected_hold_500ms_processed_means'||
    ![1,2].includes(ref.channel)||ref.channels?.[ref.channel-1]!==ref.muscle||
    ref.trials?.length!==3||![1,2,3].every(i=>ref.trials.some(t=>t.trial===i))||
    new Set(ref.trials.map(t=>t.sha256)).size!==3)fail('MVC 參考缺少三次不同且已確認的原始錄製');
  verifiedMVC.delete(ref);
  const api=researchApi(), results=[];
  for(const t of [...ref.trials].sort((a,b)=>a.trial-b.trial)){
    if(typeof t.source!=='string'||!t.source||/[\\/]/.test(t.source)||!/^[a-f0-9]{64}$/.test(t.sha256))
      fail('MVC 來源識別或雜湊無效');
    const file=await getSource(t);
    if(!file||await getHash(file)!==t.sha256)fail('MVC 參考缺少對應原始錄製，或 SHA-256 不符');
    const e=parseEMG(await file.text());
    if(e.signature!==ref.signature)fail('MVC 原始檔的處理設定不符');
    const d=t.baseline_evidence;
    let baseline;
    if(d&&/^[a-f0-9]{64}$/.test(d.sha256)){
      const source=d.origin==='embedded'?file:await getSource(t,'baseline');
      if(source&&await getHash(source)===d.sha256)baseline={signal:source===file?e:parseEMG(await source.text()),sha256:d.sha256,evidence:d};
    }
    const q=api.mvcAssessment(e,ref,ref.channel,{start:t.selected_start,end:t.selected_end,sha256:t.sha256,review:t.review_evidence,baseline});
    if(q.status!=='pass')fail('第 '+t.trial+' 次 · '+api.mvcQualityMessage(q));
    if(q.peak.value!==t.value||q.peak.start!==t.start||q.peak.end!==t.end)fail('MVC 原始維持區間、時間或數值不符');
    results.push({...q,sha256:t.sha256});
  }
  const group=api.mvcGroupQuality(results,ref.group_review);
  if(group.status!=='pass')fail('三次 MVC 差異需比對原始波形及量測紀錄');
  if(ref.value!==Math.max(...results.map(t=>t.peak.value)))fail('MVC 參考值與三次原始錄製不一致');
  verifiedMVC.set(ref,JSON.stringify(clean(ref)));
  return ref;
}
function formalMVCPercent(value,ref,c,signature,channel){
  if(ref?.quality_hold)return {value:null,flag:'mvc_quality_not_verified',reason:ref.quality_hold};
  if(ref&&verifiedMVC.get(ref)!==JSON.stringify(clean(ref)))
    return {value:null,flag:'mvc_quality_not_verified',reason:'MVC 尚未以原始檔及新版品質證據驗證，或參考內容已變更'};
  return mvcPercentRatio(value,ref,c,signature,channel);
}
function anchors(a){if(!a?.confirmed||!a.operator?.trim()||!a.event1?.trim()||!a.event2?.trim())fail('兩錨點需人工確認、確認人及兩事件說明');const {x1,x2,y1,y2}=a;if(![x1,x2,y1,y2].every(finite)||x2<=x1||y2<=y1)fail('錨點須為遞增的有效時間');let slope=(y2-y1)/(x2-x1),offset=y1-slope*x1;return {...a,slope,offset,map:t=>y1+(t-x1)*slope,drift_ppm:(slope-1)*1e6,precision:'not_validated; no millisecond accuracy claim'};}
function candidates(e,channel=2,{threshold=null,refractory=1000}={}){let values=e.rows.map(x=>x[channel+2]),sample=values.filter((_,i)=>i%Math.max(1,Math.floor(values.length/20000))===0).sort((a,b)=>a-b),median=sample[Math.floor(sample.length/2)],dev=sample.map(x=>Math.abs(x-median)).sort((a,b)=>a-b),cut=threshold??median+6*Math.max(dev[Math.floor(dev.length/2)],1e-6),out=[],active=null;for(let i=0;i<e.rows.length;i++){let r=e.rows[i];if(values[i]>=cut){if(!active||values[i]>active.value)active={time:r[0],value:values[i]};}else if(active){out.push(active);active=null;}}if(active)out.push(active);let chosen=[];for(const x of out.sort((a,b)=>b.value-a.value))if(chosen.every(y=>Math.abs(y.time-x.time)>=refractory))chosen.push(x);return {threshold:cut,events:chosen.sort((a,b)=>a.time-b.time).slice(0,100),warning:'僅候選，需比對原始波形與影片；不自動作為錨點'};}
const conditions={C1:['A1',0],C2:['A1',30],C3:['A2',0],C4:['A2',30],C5:['A3',0],C6:['A3',30]};
function condition(c){let found=Object.keys(conditions).find(k=>conditions[k][0]===c.height&&conditions[k][1]===+c.tilt);if(!found)fail('高度／傾角無效');if(c.condition&&c.condition!==found)fail('C 編號與高度／傾角不符');return found;}
function identity(c){let C=condition(c);if(!/^P[1-6]$/.test(c.subject)||!Number.isInteger(+c.trial)||+c.trial<1||+c.trial>5||!Number.isInteger(+c.attempt)||+c.attempt<1||+c.attempt>99)fail('受測者、試次或重測編號無效');return `${c.subject}_${C}_R${String(c.trial).padStart(2,'0')}_A${String(c.attempt).padStart(2,'0')}`;}
function filename(name){let m=/^(P[1-6])_(C[1-6])_R(0[1-5])_A(0[1-9]|[1-9][0-9])_(EMG|S|F)(?:[_.].*)?$/i.exec(name);if(!m)fail('檔名需 P3_C1_R01_A01_EMG.txt；舊檔需保留並人工建立來源紀錄');return {key:`${m[1]}_${m[2]}_R${m[3]}_A${m[4]}`.toUpperCase(),subject:m[1].toUpperCase(),condition:m[2].toUpperCase(),trial:+m[3],attempt:+m[4],role:m[5].toUpperCase()};}
function quality(e,baseline,contraction,{ratioMin=2,baselineMax=50,flatRawSD=0.01}={}){if(![ratioMin,baselineMax,flatRawSD].every(x=>finite(x)&&x>=0))fail('品質門檻無效');let b=interval(e,...baseline),c=interval(e,...contraction),out=[];for(let channel=1;channel<=2;channel++){let raw=e.rows.slice(lower(e.rows,contraction[0]),lower(e.rows,contraction[1])).map(r=>r[channel]),av=mean(raw),sd=av===null?null:Math.sqrt(mean(raw.map(x=>(x-av)**2))),ratio=b.processed[channel-1]>0?c.processed[channel-1]/b.processed[channel-1]:null;out.push({channel,baseline:b.processed[channel-1],contraction:c.processed[channel-1],ratio,raw_sd:sd,flags:[b.coverage_pct<95||c.coverage_pct<95?'coverage_low':'',ratio===null||ratio<ratioMin?'contrast_low':'',b.processed[channel-1]>baselineMax?'baseline_high':'',sd===null||sd<flatRawSD?'flat_signal':''].filter(Boolean)});}return {channels:out,limits:{ratioMin,baselineMax,flatRawSD},warning:'品質警示無法證明貼錯；不同高度效果不作為資料合格條件'};}
function checkView(v,expected,key){if(!v?.meta||!Array.isArray(v.frames)||!Array.isArray(v.summary))fail('缺少 '+expected+' meta/frames/summary');if(v.meta.config.view!==expected||identity(v.meta.config)!==key)fail('正側面條件、試次或重測不符');let cfg=v.meta.config;for(const rows of [v.frames,v.summary]){if(!rows.length)fail('空白正側面資料');for(const r of rows){if(identity(r)!==key||r.view!==expected||r.run_id!==v.meta.run_id||r.hand!==cfg.hand)fail('CSV 與 meta 身分不一致');}}if(new Set(v.summary.map(x=>String(x.cycle))).size!==v.summary.length)fail('重複取放編號');}
function batchTrial(t){context(t.context);let key=identity(t.side.meta.config);checkView(t.side,'side',key);checkView(t.front,'front',key);if(t.front.meta.config.hand!==t.side.meta.config.hand||t.context.subject!==t.side.meta.config.subject||t.context.side!==t.side.meta.config.hand)fail('操作側或受測者不符');let fi=filename(t.emgName);if(fi.key!==key||fi.role!=='EMG')fail('EMG 檔名與試次不符');let sm=anchors(t.sideToEmg),fm=anchors(t.frontToEmg),e=t.emg,coverageMin=t.coverageMin??95;if(!finite(coverageMin)||coverageMin<0||coverageMin>100)fail('覆蓋率門檻無效');let rows=[];for(const s of t.side.summary){if(!['true',true].includes(s.complete))continue;let a=num(s.start_epoch_ms),b=num(s.end_epoch_ms);if(a===null||b===null||b<=a)fail('側面區間錯誤');let ea=sm.map(a),eb=sm.map(b);if(a<sm.x1||b>sm.x2||ea<fm.y1||eb>fm.y2)fail('作業區間不在兩組錨點涵蓋範圍內');let side=t.side.frames.filter(r=>num(r.epoch_ms)>=a&&num(r.epoch_ms)<b),front=t.front.frames.filter(r=>fm.map(num(r.epoch_ms))>=ea&&fm.map(num(r.epoch_ms))<eb);let flags=[];if(e.audit.reverse||e.audit.excluded||e.audit.gaps)flags.push('emg_timestamp_anomaly');function angle(rs,label){let valid=rs.filter(r=>r.quality==='valid'&&num(r.angle_deg)!==null),rate=rs.length?100*valid.length/rs.length:0;if(rate<80)flags.push(label+'_valid_low');if(rs.some(r=>r.warning_codes))flags.push(label+'_pose_warning');return {mean:mean(valid.map(r=>+r.angle_deg)),peak:valid.length?Math.max(...valid.map(r=>+r.angle_deg)):null,valid_pct:rate};}let sa=angle(side,'side'),fa=angle(front,'front');if(side.length<2||front.length<2)flags.push('insufficient_frames');let sf=num(side.at(-1)?.epoch_ms),ff=num(front.at(-1)?.epoch_ms);if(sf===null||num(side[0]?.epoch_ms)-a>250||b-sf>250)flags.push('side_time_coverage_low');if(ff===null||fm.map(num(front[0]?.epoch_ms))-ea>250||eb-fm.map(ff)>250)flags.push('front_time_coverage_low');let iv=interval(e,ea,eb),p=[1,2].map(ch=>percent(iv.coverage_pct>=coverageMin?iv.processed[ch-1]:null,t.mvc?.find(r=>r.channel===ch),t.context,e.signature,ch));if(iv.coverage_pct<coverageMin)flags.push('emg_coverage_low');p.forEach(x=>{if(x.flag)flags.push(x.flag);});if(t.side.meta.review_required||t.front.meta.review_required)flags.push('source_review');if(!t.signalQuality?.length)flags.push('signal_quality_missing');else if(t.signalQuality.some(q=>q.channels.some(ch=>ch.flags.length)))flags.push('signal_quality_review');if(!t.electrode?.confirmed||t.electrode.session!==t.context.session)flags.push('electrode_unconfirmed');if(!t.side.meta.angle_validation?.pass||!t.front.meta.angle_validation?.pass)flags.push('angle_validation_missing_or_failed');rows.push({key,subject:t.context.subject,condition:fi.condition,height:t.side.meta.config.height,tilt:+t.side.meta.config.tilt,trial:fi.trial,attempt:fi.attempt,cycle:+s.cycle,session:t.context.session,side:t.context.side,start_side_ms:a,end_side_ms:b,start_emg_ms:ea,end_emg_ms:eb,duration_s:(b-a)/1000,side_mean_deg:sa.mean,side_peak_deg:sa.peak,side_valid_pct:sa.valid_pct,front_mean_deg:fa.mean,front_peak_deg:fa.peak,front_valid_pct:fa.valid_pct,emg_coverage_pct:iv.coverage_pct,ch1_muscle:t.context.channels[0],ch2_muscle:t.context.channels[1],ch1_processed:iv.coverage_pct>=coverageMin?iv.processed[0]:null,ch2_processed:iv.coverage_pct>=coverageMin?iv.processed[1]:null,ch1_pctMVC:p[0].value,ch2_pctMVC:p[1].value,review_required:flags.length>0,flags:[...new Set(flags)].join('|'),analysis_unit:'cycle',source_emg:t.emgName});}if(!rows.length)fail('側面沒有完整有效取放區間');return rows;}
const researchApi=()=>typeof module!=='undefined'?module.exports:root.HFAnalysis;
const api={accepts,num,mean,csv,toCSV,clean,processing,parseEMG,lower,interval,calibration,maximum500,mvc,percent,formalMVCPercent,verifyMVCReference,anchors,candidates,conditions,condition,identity,filename,quality,batchTrial};if(typeof module!=='undefined')module.exports=Object.assign(api,{legacyBatchTrial:batchTrial},require('./formal.js')(api),require('./quality043.js')(api));else root.HFAnalysis=api;
})(typeof window!=='undefined'?window:globalThis);
