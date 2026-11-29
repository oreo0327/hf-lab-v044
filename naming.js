/* Reused file lists for the settings, camera and EMG roles. */
(function(){
  'use strict';
  const M=HFModes;
  const details={side:['側面錄影與角度','側面攝影員','確認品質後下載'],
    front:['正面錄影與角度','正面攝影員','確認品質後下載'],
    emg:['FlexVolt 原始肌電','EMG 操作員','結束本次錄製時儲存'],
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
    return Object.entries(M.names(plan)).flatMap(([kind,data])=>(Array.isArray(data)?data:[data]).map(filename=>{
      const [purpose,owner,when]=details[kind];
      return {kind,purpose,owner,filename,when,obtained:acquired.has(filename)};
    }));
  }
  function render(host,plan,acquired=new Set()){
    if(!host)return;
    host.replaceChildren();
    if(!plan)return;
    const heading=document.createElement('h3');heading.textContent='本次需要的檔案';
    const status=document.createElement('p');status.setAttribute('role','status');
    host.append(heading);
    const add=(target,label,action)=>{const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;
      b.onclick=async()=>{try{await action();status.textContent='✓ '+label+'完成';}catch(e){status.textContent='⚠ '+e.message;}};target.append(b);};
    const list=rows(plan,acquired);
    for(const r of list){
      const div=document.createElement('div');div.className='file-entry';
      const title=document.createElement('strong');title.textContent=r.filename;
      const sub=document.createElement('p');sub.className='small';sub.textContent=[r.purpose,r.owner,r.when,r.obtained?'✓ 此裝置已取得':'尚無此裝置取得紀錄'].join(' · ');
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

