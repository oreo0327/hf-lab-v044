/* Reused file lists for the settings, camera and EMG roles. */
(function(){
  'use strict';
  const M=HFModes;
  const details={report_zip:['前測證據整包','前測複核員','複核後下載'],side:['側面錄影與角度','側面攝影員','確認品質後下載'],
    front:['正面錄影與角度','正面攝影員','確認品質後下載'],
    emg:['FlexVolt 原始肌電','EMG 操作員','結束本次錄製時儲存'],
    emg_zip:['作業肌電配對包','EMG 操作員','核對原始檔後下載'],
    binding:['肌電配對紀錄','EMG 操作員','核對原始檔後下載'],
    mvc:['最大自主等長收縮原始檔','EMG 操作員','完成該次收縮與休息後儲存'],
    ref:['MVC參考值與複核','EMG 操作員','三次有效後建立'],
    pack:['MVC整包','EMG 操作員','完成三次確認後下載'],
    cal_side:['側面三角度校驗','側面攝影員','三角度校驗後保存'],cal_front:['正面三角度校驗','正面攝影員','三角度校驗後保存'],electrode:['貼片與接線紀錄','EMG 操作員','完成電極檢查後保存'],quality:['基線及指定收縮品質','EMG 操作員','完成訊號品質檢查後保存'],
    report:['前測結果與驗收','實驗負責人','完成證據與改善紀錄後下載'],
    calibration:['校驗原始角度記錄','攝影員','三角度校驗後下載']};
  async function copy(value){
    if(navigator.clipboard){try{await navigator.clipboard.writeText(value);return;}catch{}}
    const field=document.createElement('textarea');field.value=value;document.body.append(field);field.select();
    if(!document.execCommand('copy')){field.focus();throw Error('瀏覽器未允許複製，請複製選取的文字。');}
    field.remove();
  }
  function rows(plan, acquired=new Set()){
    return Object.entries(M.names(plan)).flatMap(([kind,data])=>(Array.isArray(data)?data:[data]).map((filename,index)=>{
      const [purpose,owner,when]=details[kind];
      return {kind,slot:kind==='mvc'?'mvc'+(index+1):kind,purpose,owner,filename,when,obtained:acquired.has(filename)};
    }));
  }
  function render(host,plan,acquired=new Set(),remote=[]){
    if(!host)return;
    host.replaceChildren();
    if(!plan)return;
    const heading=document.createElement('h3');heading.textContent='本次需要的檔案';
    const status=document.createElement('p');status.setAttribute('role','status');
    host.append(heading);
    const add=(target,label,action)=>{const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;
      b.onclick=async()=>{try{await action();status.textContent='✓ '+label+'完成';}catch(e){status.textContent='⚠ '+e.message;}};target.append(b);};
    const local=HFPlan.fileRecords(plan);
    const list=rows(plan,acquired);
    for(const record of [...local,...remote]){
      if(list.some(r=>r.slot===record.slot&&r.filename===record.file))continue;
      const row=list.find(r=>r.slot===record.slot);
      if(row&&row.kind==='mvc'){
        const alreadySaved=[...local,...remote].some(x=>x.slot===row.slot&&x.file===row.filename&&x.status==='localSaved');
        if(record.status==='localSaved'&&!alreadySaved){row.filename=record.file;row.when='已保存的有效收縮';}
        else list.push({...row,filename:record.file,when:'已保存或已收件的檔案'});
      }
      if(!row&&details[record.slot]){
        const [purpose,owner,when]=details[record.slot];
        list.push({kind:record.slot,slot:record.slot,filename:record.file,purpose,owner,when});
      }
    }
    for(const r of list){
      const div=document.createElement('div');div.className='file-entry';
      const title=document.createElement('strong');title.textContent=r.filename;
      const sub=document.createElement('p');sub.className='small';
      const forFile=records=>records.filter(x=>x.slot===r.slot&&x.file===r.filename);
      const here=forFile(local);
      const others=forFile(remote).filter(x=>!x.mine&&x.status!=='receiverVerified');
      const localStatuses=here.filter(x=>x.status!=='receiverVerified');
      const ownRemote=forFile(remote).filter(x=>x.mine&&x.status!=='receiverVerified');
      const words=records=>[...new Set(records.map(x=>{
        if(x.status==='localSaved')return '瀏覽器已保存';
        const bundled=['ref','mvc'].includes(r.kind)&&['downloadStarted','archiveImported','downloadConfirmed','manualBackup'].includes(x.status);
        return HFPlan.fileLabels[x.status]+(bundled?'（隨 MVC ZIP）':'');
      }))].join('、');
      const verified=[...here,...forFile(remote)].some(x=>x.status==='receiverVerified');
      sub.textContent=[r.purpose,r.owner,r.when,
        localStatuses.length?'此裝置：'+words(localStatuses):r.obtained?'有舊版取得紀錄，保存方式未驗證':others.length||ownRemote.length||verified?'':'尚無此裝置取得紀錄',
        ownRemote.length?'此裝置 Firebase 已確認：'+words(ownRemote):'',others.length?'房間裝置同步：'+words(others):'',verified?'✓ 集中端已驗證':''].filter(Boolean).join(' · ');
      div.append(title,sub);
      add(div,'複製檔名',()=>copy(r.filename));
      add(div,'複製不含副檔名',()=>copy(r.filename.replace(/\.[^.]+$/,'')));
      host.append(div);
    }
    add(host,'複製本次全部檔名',()=>copy(list.map(r=>r.filename).join('\n')));
    add(host,'下載本次檔案清單',()=>HFPlan.download(M.key(plan)+'_FILES.json',{measurement_mode:plan.measurement_mode,plan,files:list}));
    const hint=document.createElement('details');hint.innerHTML='<summary>看懂檔名</summary><p><strong>P3</strong> 第三位受測者 · <strong>C1</strong> 75.5 cm、0° · <strong>R01</strong> 第一次試次 · <strong>A01</strong> 首次量測 · <strong>EMG</strong> 肌電。SIDE／FRONT 是側面／正面，MVC 是肌肉最大自主收縮，AD 是前三角肌，UT 是上斜方肌。PILOT2、PRACTICE 是前測、練習。日期與貼片編號保存在資料夾與紀錄中。</p>';
    host.append(hint,status);
  }
  window.HFNaming={copy,render,rows};
})();

