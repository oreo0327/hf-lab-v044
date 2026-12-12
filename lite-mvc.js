'use strict';
(()=>{
  const $=id=>document.getElementById(id), F=HFLite,A=HFAnalysis,S=LabStorage;
  function table(cols,rows){
    const t=document.createElement('table'), head=t.createTHead().insertRow();
    for(const c of cols){const cell=document.createElement('th');cell.scope='col';cell.textContent=c;head.append(cell);}
    const body=t.createTBody();
    for(const x of rows){const tr=body.insertRow();for(const c of x)tr.insertCell().textContent=c;}
    return t;
  }
  fetch('mvc_reference.json?v=0481').then(r=>{if(!r.ok)throw Error('無法載入正式 MVC 參考值');return r.json();}).then(j=>{
    $('mvcTable').replaceChildren(table(['受測者','肌群','參考值 µV','來源日期','量測方法','品質旗標'],F.people.flatMap(p=>['AD','UT'].map(m=>{
      const q=j.participants[p][m];return [p,m,q.value_uV.toFixed(2),q.date,j.methods?.[m]??'未登記方法',q.flags.join('、')||'無已知旗標'];
    }))));
  }).catch(e=>{$('mvcTable').textContent=e.message;});
  function inferredName(path){
    const name=path.split('/').at(-1), exact=HFMVCBatch.parseName(name);
    if(exact)return exact;
    const m=name.match(/^(P[1-6])[_ -]+(?:MVC[_ -]+)?(AD|UT)[_ -]+(?:R)?0?([1-3])(?:[_ -]+A(\d\d))?[^/]*\.(txt|csv)$/i);
    return m?{subject:m[1].toUpperCase(),muscle:m[2].toUpperCase(),round:+m[3],attempt:+(m[4]??1)}:null;
  }
  $('audit').onclick=async()=>{
    const host=$('auditExports'), inputs=[...$('historical').files];
    host.replaceChildren();$('audit').disabled=true;
    const audit=[],sources=new Set();
    try{
      for await(const f of HFMVCBatch.inputs(inputs)){
        const id=inferredName(f.path);
        if(!id){audit.push({file:f.path,flags:'unknown_identity'});continue;}
        try{
          const sha256=await S.sha256(f.data);
          if(sources.has(sha256))continue;sources.add(sha256);
          const e=A.parseEMG(await f.data.text()), a=e.audit,channel=id.muscle==='AD'?1:2;
          const pick=A.maximum500(e,a.start,a.end+1,channel),q=A.mvcClipping(e,channel,pick.start,pick.end),whole=A.mvcClipping(e,channel);
          const age=a.clock==='epoch_ms'?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(a.start):null;
          const early=A.interval(e,a.start,Math.min(a.end+1,a.start+3000)).processed[channel-1], ratio=early>0?pick.value/early:null;
          audit.push({file:f.path,...id,sha256,source_date:age,channel_assumed:channel,raw_samples:a.samples,usable_samples:a.usable,
            duplicate_groups:a.duplicate_groups,reversed:a.reverse,max_gap_ms:a.max_timestamp_interval_ms,adc_established:q.established,
            positive_full:whole.positive?.count,negative_full:whole.negative?.count,full_clip_pct:whole.total_pct,
            max_clip_run:whole.longest_run,candidate_uV:pick.value,candidate_start_ms:pick.start,candidate_end_ms:pick.end,
            positive_window:q.positive?.count,negative_window:q.negative?.count,window_clip_pct:q.total_pct,early_3s_ratio_exploratory:ratio,
            signature:e.signature,flags:['historical_candidate_only','hold_not_confirmed','baseline_not_confirmed',...(q.total_pct?['candidate_at_adc_rail']:[]),
              ...(!q.established?['adc_unconfirmed']:[]),...(ratio!==null&&ratio<2?['low_early_response_notice']:[])].join('|')});
        }catch(e){audit.push({file:f.path,...id,flags:'historical_parse_or_window_issue',detail:e.message});}
        $('auditStatus').textContent='正在處理 '+audit.length+' 份歷史檔…';
        await new Promise(r=>setTimeout(r,0));
      }
      const groups=new Map();
      for(const r of audit.filter(r=>Number.isFinite(r.candidate_uV))){
        const key=[r.subject,r.muscle,r.source_date].join('/');
        (groups.get(key)??groups.set(key,[]).get(key)).push(r);
      }
      const grouped=[...groups].map(([key,rows])=>{
        const unique=new Set(rows.map(r=>r.round));
        const spread=rows.length===3&&unique.size===3?A.mvcSpread(rows.map(r=>r.candidate_uV)):null;
        return {group:key,files:rows.length,verified_contractions:0,dispersion_pct:spread?.pct,max_to_second:spread?.max_to_second,
          flags:spread?(spread.review?'candidate_dispersion_notice':'historical_candidate_only'):'repetitions_ambiguous_or_incomplete'};
      });
      for(const [name,data,cols] of [['MVC_historical_audit.csv',audit,[...new Set(audit.flatMap(x=>Object.keys(x)))]],
        ['MVC_historical_groups.csv',grouped,['group','files','verified_contractions','dispersion_pct','max_to_second','flags']]]){
        const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([A.toCSV(data,cols)],{type:'text/csv;charset=utf-8'}));
        a.download=name;a.textContent=name;host.append(a);
      }
      $('auditStatus').textContent='完成 '+audit.length+' 筆結果。定案 MVC 參考值及原始檔已保留。';
    }catch(e){$('auditStatus').textContent=e.message;}
    finally{$('audit').disabled=false;}
  };
})();
