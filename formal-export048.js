'use strict';
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./study-config.js'),require('./formal048.js'));
  else root.HFFormalExport=factory(root.HFStudy,root.HFFormal);
})(globalThis,(U,X)=>{
  const C=U.config,mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
  const key=(r,...more)=>[r.participant_id,r.condition_id,...more].join('/');
  const main=['AD_pctMVC','UT_pctMVC','AD_mean_uV','UT_mean_uV','SideAngle','PickingTime','front_max_angle_deg'];
  const eligible=(r,m)=>r[X.metricMap[m][1]]===true&&Number.isFinite(r[m]);
  const fields=['ID','DesignVersion','ExperimentStage','Condition','Height','Tilt','QualityPolicyVersion','MinimumValidTrials',
    'AD_pctMVC','UT_pctMVC','AD_mean_uV','UT_mean_uV','SideAngle','PickingTime','ErrorCount','ErrorObservationCount',
    'AD_ValidTrials','UT_ValidTrials','Angle_ValidTrials','Time_ValidTrials','Paired_ValidTrials','Front_ValidTrials',
    'RecordedTrials','ImportedTrials','AnalyzedTrials','front_max_angle_deg'];
  const seriesFields=['study_id','app_version','schema_version','design_version','participant_id','condition_id','height_cm','tilt_deg',
    'session_id','date','trial_id','attempt_id','quality_policy_version','device_role','original_time_ms','mapped_time_ms','cycle_id','in_work_interval',
    'AD_processed_uV','UT_processed_uV','AD_pctMVC','UT_pctMVC','side_angle_deg','front_angle_deg','AD_pair_eligible','UT_pair_eligible','quality_flags'];
  function eligibleSets(results,version){
    const issues=[];
    const formal=results.filter(x=>x.summary.design_version===C.design_version&&x.policy&&x.summary.analysis_unit!=='unpaired_recording');
    const versions=[...new Set(formal.map(x=>x.policy.version))];
    const selected=version||versions.length===1&&versions[0];
    const active=selected?formal.filter(x=>x.policy.version===selected):[];
    const policy=active[0]?.policy??null;
    if(!selected&&versions.length>1)issues.push({code:'multiple_quality_versions',detail:'本批存在多個正式品質版本，請指定要分析的版本。'});
    if(selected&&!policy)issues.push({code:'quality_version_not_found',detail:String(selected)});
    if(policy&&active.some(x=>!U.equal(U.policyFields(policy),U.policyFields(x.policy)))){
      issues.push({code:'quality_revision_collision',detail:'同一品質版本下存在不同設定，須釐清版本。'});
      return {slots:[],issues,policy:null,versions};
    }
    const modes=new Set(active.map(x=>x.summary.seating_mode??'pending'));
    if(modes.size>1){issues.push({code:'seating_scheme_conflict',detail:[...modes].join(' / ')});return {slots:[],issues,policy,versions};}
    const setups=new Map(), sequences=new Map(), seenOrders=new Map(), blocked=new Set();
    for(const x of active){
      const {participant_id:id,williams_sequence:n}=x.summary;
      if(!setups.has(id)){setups.set(id,x.participantSetup);sequences.set(id,n);}
      if(!U.sameSeat(setups.get(id),x.participantSetup)||sequences.get(id)!==n){
        blocked.add(id);issues.push({code:'participant_setup_or_sequence_conflict',detail:id});
      }
      if(seenOrders.has(n)&&seenOrders.get(n)!==id){
        blocked.add(id);blocked.add(seenOrders.get(n));issues.push({code:'williams_sequence_conflict',detail:'S'+n});
      }else seenOrders.set(n,id);
    }
    const slots=new Map();
    for(const x of active){
      const r=x.summary;
      if(blocked.has(r.participant_id))continue;
      const id=key(r,r.trial);
      const list=slots.get(id)??[];list.push(x);slots.set(id,list);
    }
    return {slots:[...slots].flatMap(([id,attempts])=>{
      const scopes=new Set(attempts.map(x=>[x.summary.date,x.summary.session_id].join('/')));
      if(scopes.size>1||new Set(attempts.map(x=>x.summary.attempt_id)).size!==attempts.length){
        issues.push({code:'ambiguous_planned_trial',detail:id});return [];
      }
      return [attempts.sort((a,b)=>a.summary.attempt-b.summary.attempt)];
    }),issues,policy,versions};
  }
  function qualified(results,version){
    const {slots,issues,policy,versions}=eligibleSets(results,version);
    const groups=new Map(),formalTrials=[],formalCycles=[],paired=[],selectedTimeline=new Set(),selectedByTrial=new Map();
    for(const slot of slots){
      const first=slot[0].summary, id=key(first);
      const g=groups.get(id)??{first,slots:[],metrics:{},errors:[]};
      g.slots.push(slot);
      const byAttempt=new Map();
      const choose=(pick,metric)=>{
        if(!pick)return;
        const selected=g.metrics[metric]??[];
        selected.push(pick.summary);g.metrics[metric]=selected;
        const label=byAttempt.get(pick)??[];label.push(metric);byAttempt.set(pick,label);
      };
      for(const m of main)choose(slot.find(x=>eligible(x.summary,m)),m);
      choose(slot.find(x=>x.summary.both_muscles_angle_eligible),'AD_UT_paired');
      const observation=slot.find(x=>x.summary.error_observed&&!x.summary.rest_excluded);
      if(observation){g.errors.push(observation.summary.error_count);choose(observation,'ErrorCount');}
      for(const m of ['AD','UT']){
        const pick=slot.find(x=>x.summary[m+'_angle_pair_eligible']);
        if(!pick)continue;
        selectedTimeline.add(pick);
        choose(pick,m+'_angle_pair');
        for(const c of pick.cycles)if(c[m+'_angle_pair_eligible'])paired.push({
          ...c,muscle:m,pctMVC:c[m+'_pctMVC'],mean_uV:c[m+'_mean_uV'],side_angle_deg:c.side_max_angle_deg,
          pair_time_ms:c.start_emg_ms,quality_pass:true
        });
      }
      for(const [x,chosen] of byAttempt){
        const masked=Object.fromEntries(main.filter(m=>!chosen.includes(m)).map(m=>[m,null]));
        if(!chosen.includes('ErrorCount'))Object.assign(masked,{error_count:null,error_observed:false,drops:null,regrips:null,missed_target:null});
        for(const m of ['AD','UT'])if(!chosen.includes(m+'_mean_uV')&&!chosen.includes(m+'_angle_pair'))
          Object.assign(masked,{[m+'_trial_mean_pctMVC']:null,[m+'_quality_pass_mean_uV']:null});
        if(!chosen.includes('PickingTime'))Object.assign(masked,{cycle_mean_duration_s:null,trial_total_duration_s:null});
        if(!chosen.includes('SideAngle'))masked.side_trial_max_deg=null;
        formalTrials.push({...onlyPrimary(x.summary),...masked,selected_metrics:chosen.join('|')});
        selectedByTrial.set(x.summary,chosen);
        if(chosen.every(k=>k==='ErrorCount'))continue;
        for(const c of x.cycles){
          const hide={};
          for(const m of ['AD','UT'])if(!chosen.includes(m+'_mean_uV')&&!chosen.includes(m+'_angle_pair'))
            Object.assign(hide,{[m+'_pctMVC']:null,[m+'_mean_uV']:null,[m+'_quality_pass_mean_uV']:null});
          if(!chosen.includes('SideAngle')&&!chosen.some(m=>m.endsWith('_angle_pair')))hide.side_max_angle_deg=null;
          if(!chosen.includes('PickingTime'))hide.duration_s=null;
          if(!chosen.includes('front_max_angle_deg'))hide.front_max_angle_deg=null;
          formalCycles.push({...onlyPrimary(c),...hide,selected_metrics:chosen.join('|')});
        }
      }
      groups.set(id,g);
    }
    const summaries=[...groups.values()].map(({first,metrics,errors,slots:xs})=>{
      const row={ID:first.participant_id,DesignVersion:first.design_version,ExperimentStage:'formal',Condition:first.condition_id,
        Height:first.height_cm,Tilt:first.tilt_deg,seating_mode:first.seating_mode,seat_height_cm:first.seat_height_cm,
        elbow_height_cm:first.elbow_height_cm,acromion_height_cm:first.acromion_height_cm,QualityPolicyVersion:policy.version,MinimumValidTrials:policy.minimum_valid_trials,
        ErrorCount:errors.length?errors.reduce((a,b)=>a+b,0):null,ErrorObservationCount:errors.length,
        RecordedTrials:xs.filter(slot=>slot.some(x=>x.summary.recorded_trials)).length,ImportedTrials:xs.length,
        AnalyzedTrials:xs.filter(slot=>slot.some(x=>x.summary.analyzed_trials)).length,
        ...Object.fromEntries(['height_relative_desk_cm','height_relative_elbow_cm','height_relative_shoulder_cm','elbow_desk_difference_cm'].map(k=>[k,first[k]]))};
      for(const [m,[,,n]] of Object.entries(X.metricMap)){
        const selected=metrics[m]??[];
        row[n]=selected.length;
        row[m]=m==='AD_UT_paired'?null:selected.length>=policy.minimum_valid_trials?mean(selected.map(x=>x[m])):null;
        row[m+'_attempt_ids']=selected.map(r=>r.trial_id).join('|')||null;
      }
      return row;
    });
    for(const r of summaries)for(const k of ['AD_ValidTrials','UT_ValidTrials','Angle_ValidTrials','Time_ValidTrials'])
      if(r[k]<policy.minimum_valid_trials)issues.push({code:'condition_below_minimum',detail:[r.ID,r.Condition,k,r[k],policy.minimum_valid_trials].join(' / ')});
    return {summaries,formalTrials,formalCycles,paired,issues,policy,versions,selectedTimeline,selectedByTrial};
  }
  function onlyPrimary(r){
    return Object.fromEntries(Object.entries(r).filter(([k])=>!k.includes('_available_')&&!k.startsWith('duration_available')&&k!=='AD_UT_paired'));
  }
  function available(results){
    const groups=new Map();
    for(const r of results.map(x=>x.summary).sort((a,b)=>a.attempt-b.attempt)){
      if(r.analysis_unit==='unpaired_recording')continue;
      const group=[r.design_version??'unconfirmed',r.experiment_stage??'unconfirmed',r.session_id??r.session,r.date,
        r.participant_id,r.condition_id,r.quality_policy_version??'',r.height_cm??'',r.tilt_deg??''].join('/');
      const slots=groups.get(group)??new Map(), list=slots.get(r.trial)??[];
      list.push(r);slots.set(r.trial,list);groups.set(group,slots);
    }
    const numeric=['AD_available_mean_uV','UT_available_mean_uV','AD_available_pctMVC','UT_available_pctMVC',
      'AD_emg_recording_mean_uV','UT_emg_recording_mean_uV',
      'side_recording_max_deg','front_recording_max_deg','AD_mean_uV','UT_mean_uV','side_max_deg','cycle_mean_duration_s'];
    return [...groups.values()].map(group=>{
      const slots=[...group.values()],r=slots[0][0], row={DesignVersion:r.design_version??'unconfirmed',ExperimentStage:r.experiment_stage??'unconfirmed',ID:r.participant_id,
        Condition:r.condition_id,Height:r.height_cm,Tilt:r.tilt_deg,Session:r.session_id??r.session,Date:r.date,QualityPolicyVersion:r.quality_policy_version,
        trials:slots.length};
      for(const m of numeric){
        const values=slots.map(list=>list.find(r=>Number.isFinite(r[m]))?.[m]).filter(Number.isFinite);
        row[m]=mean(values);row[m+'_n_trials']=values.length;
      }
      return row;
    });
  }
  function definitions(){
    return Object.keys(C.designs).flatMap(design_version=>U.conditions(design_version).map(c=>({
      study_id:C.study_id,design_version,experiment_stage:C.designs[design_version].experiment_stage,condition_id:c.id,height_cm:c.height,
      tilt_deg:c.tilt,...U.relative(c.height,null)
    })));
  }
  function references(mvc){
    return U.people.flatMap(id=>['AD','UT'].flatMap(m=>{
      const q=mvc?.participants?.[id]?.[m];return q?[{participant_id:id,muscle:m,reference_uV:q.value_uV,date:q.date,
        reference_version:mvc.version,flags:q.flags.join('|'),method:mvc.methods?.[m]}]:[];
    }));
  }
  function dictionary(tables){
    const exact={
      study_id:['識別碼','研究專案代碼。'],schema_version:['版本','錄製中繼資料格式版本。'],app_version:['版本','建立資料的應用程式版本。'],
      design_version:['版本','量測時生效的條件設計版本。'],DesignVersion:['版本','受測者條件摘要的設計版本。'],
      ExperimentStage:['類別','正式、前測或未確認。'],experiment_stage:['類別','資料用途階段，前測與正式分開。'],
      trial_id:['識別碼','受測者、配置、預定試次與重測的完整識別。'],attempt_id:['識別碼','同一預定試次的實際嘗試 A01、A02 等。'],
      session_id:['識別碼','同次貼片與工作階段識別。'],setup_id:['識別碼','共用機位版本。改變機位時重新設定。'],
      date:['日期','錄製者設定的量測日期。'],created_utc:['UTC','原裝置建立錄製中繼資料的時間。'],
      source_role:['類別','提供該資料列的設備。'],device_role:['類別','side、front、emg 各代表一個來源。'],
      source:['檔案','原件匯入位置或本機標籤。'],sha256:['十六進位','來源原始位元組的 SHA-256。'],
      participant_id:['識別碼','P1 至 P6 的匿名研究識別。'],condition_id:['識別碼','在本設計版本中的 C1 至 C6。'],
      height_cm:['cm','量測當時的料盒高度。保留舊版本原值。'],tilt_deg:['deg','量測當時的料盒傾角。'],
      height_relative_desk_cm:['cm','料盒高度減固定桌高。'],height_relative_elbow_cm:['cm','料盒高度減該受測者坐姿肘高。'],
      height_relative_shoulder_cm:['cm','料盒高度減該受測者坐姿肩峰高度。負值表示低於肩峰。'],
      elbow_desk_difference_cm:['cm','實測坐姿肘高減固定桌高。'],
      rest_rule:['類別','量測前鎖定的休息規則。warn 保留偏差，exclude 排除有明確短休息紀錄的正式指標。'],
      rest_excluded:['布林','側面或 EMG 有明確短休息紀錄，且適用版本已鎖定排除。'],
      recorded_trials:['計數','該嘗試至少找到一種可讀取原件。裝置端獨立計數見錄製頁。'],
      imported_trials:['計數','批次中核對到這個嘗試，不保證內容可分析。'],
      analyzed_trials:['計數','該嘗試至少讀取一種姿勢或 EMG 訊號。'],
      side_segment_pass:['布林','側面完整試次有兩次取放，前後分配於中段事件兩側。'],
      emg_segment_pass:['布林','取放區間可由通過的側面映射落在 EMG 涵蓋範圍。'],
      cycle_id:['識別碼','單次嘗試中的第幾次有效或候選取放。'],
      in_work_interval:['布林','對應時間落於自動辨識的工作區間。'],
      trial_complete:['布林','兩次側面取放均完成且分別位於中段同步事件兩側。各指標還須通過個別條件。'],
      flags:['列表','管線記錄的品質及來源旗標，以直線符號分隔。'],
      quality_flags:['列表','該影格或取放所適用的品質旗標。'],
      time_basis:['類別','時間欄位的來源時鐘。'],
      interval_method:['類別','整段、側面腕部區域、EMG 振幅候選等區間來源。'],
      PickingTime:['s','兩次有效取放各自用時之等權平均，排除回手、待命、休息及同步動作。'],
      trial_total_duration_s:['s','兩次有效取放用時相加。'],
      cycle_mean_duration_s:['s','兩次有效取放用時的平均。'],
      SideAngle:['deg','同一次試次兩次有效取放中最大的側面二維上臂前舉投影角。'],
      AD_pctMVC:['%MVC','前三角肌 Processed 平均振幅／該受測者固定 MVC 參考值 × 100。'],
      UT_pctMVC:['%MVC','上斜方肌 Processed 平均振幅／該受測者固定 MVC 參考值 × 100。'],
      original_time_ms:['ms','所屬設備原始取樣時間。影像為相對時間，EMG 依記錄器來源。'],
      mapped_time_ms:['ms','通過前後錨點及中段查核後對應到 EMG 時間軸。沒有重取樣或外插。'],
      ErrorCount:['次','已填寫現場觀察的正式嘗試，取料失誤次數加總。'],
      ErrorObservationCount:['試次','有明確觀察紀錄的試次數。'],
      QualityPolicyVersion:['識別碼','研究團隊事前鎖定的品質版本。'],
      selected_metrics:['列表','依品質條件選定此嘗試所貢獻的指標。'],
      release_event:['類別','手腕進入目標區的影像代理事件。']
    };
    return Object.entries(tables).flatMap(([table,columns])=>columns.map(field=>{
      const selected=exact[field];
      const unit=selected?.[0]??(/uV/.test(field)?'µV':/deg/.test(field)?'deg':/_cm$|^Height$/.test(field)?'cm':
        /_ms$/.test(field)?'ms':/_s$/.test(field)?'s':/_pctMVC/.test(field)?'%MVC':/_pct$/.test(field)?'%':/_hz$/.test(field)?'Hz':
        /_pass$|_eligible$|^in_work_interval$|^trial_complete$/.test(field)?'布林':/count|trials|^trial$|^attempt$|^samples$/i.test(field)?'計數':'文字／識別碼');
      return {table,field,unit,definition:selected?.[1]??(field.includes('available')?'探索性可取得數值。'+field:
        /eligib|quality_pass/.test(field)?'此資料欄的正式品質判定。'+field:
        /_clipping_pct$|_clip_(positive|negative)_pct$/.test(field)?'依確認的 FlexVolt Raw ADC 量程上／下限計算的截頂比例，缺乏依據為 NA。':
        /_ValidTrials$/.test(field)?'符合此欄指標品質的完整預定試次數，每個預定試次只採最早符合者。':
        /_exclusion_reason$/.test(field)?'此指標無法進入正式分析的原因，以直線符號分隔。':field.replaceAll('_',' ')),
      missing:'NA',schema_version:C.schema_version};
    }));
  }
  return {qualified,available,definitions,references,dictionary,fields,seriesFields};
});
