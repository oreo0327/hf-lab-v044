(() => {
  'use strict';
  const icons={
    console:'M3 5h18v12H3z M8 21h8 M12 17v4',
    camera:'M3 8h4l2-3h6l2 3h4v12H3z M15.5 13.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
    angle:'M4 20h16L4 4z M8 20v-6h6 M16 11l4-4',
    pulse:'M2 13h5l2-8 4 15 3-11 2 4h4',
    folder:'M3 6h7l2 3h9v11H3z M3 10h18',
    clipboard:'M8 5h-3v16h14V5h-3 M8 3h8v5H8z M8 13l2 2 5-4 M8 18h8'
  };
  for(const node of document.querySelectorAll('[data-icon]')){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');path.setAttribute('d',icons[node.dataset.icon]);
    svg.append(path);node.append(svg);
  }
  const read=(k,f)=>{try{return localStorage.getItem(k)??f;}catch{return f;}};
  const save=(k,v)=>{try{localStorage.setItem(k,v);}catch{}};
  const doc=document.documentElement;
  const workspace=document.querySelector('main');
  if(!workspace)return;
  const catalog=[
    ['create','建立房間','leader.html#cloudCenter','負責人','登入 Firebase、選研究模式、建立房間','看見有效房間代碼','不同模式各用自己的房間。'],
    ['join','加入房間','join.html','全員','掃描房間 QR 或開連結，選實際角色後等待批准','工作頁自動帶入設定','連線燈號不等同版本已核對。'],
    ['switch','負責人兼任','leader.html#cloudRoleSwitch','負責人','空缺角色可在同頁開啟。已指派角色先核對是否正在量測','管理與角色狀態各自正確','量測鎖定後不得接管。'],
    ['camera','相機架設','capture.html?view=side','攝影','架穩手機、使身體及手腕連續可見，確認基準視角','相機許可、骨架及視角均正常','背景或鎖屏仍可能使裝置暫停推論。'],
    ['angle','角度校驗','capture.html?view=front','攝影','用量角器量 0°、45°、90° 附近的實際角，依頁面穩定取樣','完成同相機、同視角的校驗','2D 投影角、FPS、模型信心值不能證明 3D 關節角準確。'],
    ['yolo','YOLO 檢查','capture.html?view=side','攝影','載入本機模型，調整光源及拍攝距離','同一人入鏡，肩肘髖及手腕可見','骨架跳動時先檢查遮擋、逆光和視角。'],
    ['electrode','電極貼放','tools.html?role=emg#electrodeSection','EMG','核對骨性標記、貼片方向、皮膚準備與通道','兩塊肌肉的定位與接觸均核對','AD、UT 分開測指定收縮。'],
    ['signal','訊號檢查','tools.html?role=emg#signalsSection','EMG','匯入 FlexVolt 實際 TXT，查看兩通道原始與處理後資料','有可解讀的基線與個別收縮區間','失真、缺口、飽和及動作偽影須記錄。'],
    ['mvc','MVC 量測','tools.html?role=emg#mvcSection','EMG','依同貼片肌群完成 4 秒漸增、3 秒維持、3 秒放鬆和 60 秒休息','每肌三份有效錄製，使用最大維持區間 500 ms 參考值','任一來源或處理設定不符，先複核。'],
    ['baseline','靜坐基線','tools.html?role=emg#signalsSection','EMG','請受測者放鬆，依本研究設定選至少 10 秒靜坐區間','基線區間連續且與指定收縮分開','基線高可能來自多種原因，先檢查再判定。'],
    ['sync','共同同步事件','pilot.html','攝影及 EMG','錄製共同前、後事件，另記獨立驗證事件','三裝置同一物理事件，獨立事件未參與擬合','雲端開始提示時間不能用於校時。'],
    ['formal','正式取放','leader.html','全員','設定版本和前置證據確認後鎖定，完全沿用核定順序','每試次兩次取放，保存實際時間戳與原檔','手腕 ROI 是影像代理事件，可能需要看片複核。'],
    ['collection','保存及集中傳送','receiver.html','攝影、EMG 與整理','先確認本機保存。集中接收端回應同 SHA-256 後才算已收','原始檔仍在本機並有可核對收件紀錄','沒有接收端或斷線時保留本機待傳或人工備援。'],
    ['quality','資料整理與品質複核','tools.html','整理','以正式試次與貼片識別配對，核對共同事件及品質警示','保留複核稽核、來源和實際選用重測','收件成功不能代替研究品質合格。'],
    ['r','R 分析','manual.html','整理及負責人','匯出 all_trials.csv，執行完整包內 analysis.R','由每受測者／條件等權彙總，記錄缺漏及效應量','使用原研究方案及實際分析版本。'],
  ];
  const sourceLabels={A:'文獻與官方指引',B:'本研究 SOP',C:'待前測驗證',D:'技術／介面規範'};
  const refs=()=>fetch('references.json').then(r=>{if(!r.ok)throw Error();return r.json();});
  function elem(tag,text,cls){
    const n=document.createElement(tag);
    if(text)n.textContent=text;
    if(cls)n.className=cls;
    return n;
  }
  function link(label,href){const a=elem('a',label);a.href=href;return a;}
  function action(label,fn){const b=elem('button',label,'secondary');b.type='button';b.onclick=fn;return b;}
  function picture(name,alt=''){const img=elem('img');img.src='assets/gohow/'+name+'.png';img.alt=alt;img.decoding='async';return img;}
  let refsRequest;
  async function sources(host,task){
    host.replaceChildren(elem('p','載入研究資料來源…'));
    try{
      const list=(await (refsRequest??=refs())).filter(x=>!task||x.tasks.includes(task));
      host.replaceChildren(...list.map(r=>{
        const item=elem('li');
        item.append(elem('strong',r.category+' · '+sourceLabels[r.category]+' · '+r.by+(r.year?'，'+r.year:'')),
          elem('p',r.section+' · '+r.claim),elem('p',r.limit),link(r.title,r.url));
        if(r.mirror)item.append(' · ',link('官方可讀版本',r.mirror));
        return item;
      }));
    }catch{host.replaceChildren(elem('p','無法讀取研究來源。請用站點伺服器重新開啟，或查看操作手冊。'));}
  }
  function preference(key,value){
    save('hf044:'+key,value);
    if(key==='mode')doc.dataset.hfMode=value;else doc.dataset.hfMotion=value;
  }
  preference('mode',read('hf044:mode','guide'));
  preference('motion',read('hf044:motion','on'));
  const bar=elem('div','', 'studio-toolbar');
  const guide=action('新手引導',()=>{preference('mode','guide');syncToolbar();});
  const pro=action('專業模式',()=>{preference('mode','pro');syncToolbar();});
  const motion=action('關閉動畫',()=>{preference('motion',doc.dataset.hfMotion==='off'?'on':'off');syncToolbar();});
  const syncToolbar=()=>{
    guide.setAttribute('aria-pressed',String(doc.dataset.hfMode==='guide'));
    pro.setAttribute('aria-pressed',String(doc.dataset.hfMode==='pro'));
    motion.textContent=doc.dataset.hfMotion==='off'?'開啟動畫':'關閉動畫';
  };
  bar.append(guide,pro,motion,link('圖文操作教學','learn.html'));
  syncToolbar();
  const assistant=elem('details','','studio-assistant');
  const intro=elem('div','','assistant-intro');
  const mascot=picture('happy','gohow');
  const taskHint=elem('p','核對工作頁與本次設定，再開始。');
  intro.append(mascot,taskHint);
  const result=elem('ul');
  const search=elem('input');
  search.type='search';search.placeholder='輸入關鍵字，例如 MVC、同步、相機';search.setAttribute('aria-label','搜尋研究操作');
  const refsBox=elem('details');
  const refsList=elem('ul');refsBox.append(elem('summary','研究依據'),refsList);
  refsBox.addEventListener('toggle',()=>{if(refsBox.open)sources(refsList,document.getElementById('teaching')?'':currentKey);});
  const suggested=document.body.dataset.hfRole;
  const currentKey={leader:'create',camera:'camera',tools:new URLSearchParams(location.search).get('role')==='emg'?'electrode':'quality',helper:'formal',join:'join'}[suggested]||'';
  function showTips(){
    const filter=search.value.trim().toLowerCase();
    const group=filter?catalog.filter(t=>t.join(' ').toLowerCase().includes(filter)):[catalog.find(t=>t[0]===currentKey)??catalog[0]];
    result.replaceChildren(...group.map(t=>{
      const li=elem('li');li.append(link(t[1],t[2]),elem('p',t[4]),elem('p',t[6]));return li;
    }));
    if(!group.length)result.append(elem('li','找不到相符主題。可使用「圖文操作教學」查看完整操作。'));
  }
  search.addEventListener('input',showTips);
  assistant.append(elem('summary','gohow 實驗助手'),intro,search,result,refsBox);
  assistant.addEventListener('toggle',()=>{if(assistant.open)showTips();});
  const header=workspace.querySelector('.studio-intro');
  if(header){header.after(bar);bar.after(assistant);}else{workspace.prepend(bar,assistant);}
  const feedback=new Map([
    ['離線',['offline','目前連線中斷。先檢查本機保存與待補傳狀態。']],
    ['已驗證',['verified','檔案已通過完整性驗證，研究品質另行檢查。']],
    ['補傳',['carrying','原檔保留在本機；待接收端可用時再試。']],
    ['傳送中',['transfer','集中傳輸中的進度來自已確認的資料分塊。']],
    ['尚未',['wait','請核對目前房間、裝置版本及提示的前置檢查。']],
    ['休息',['rest','保持姿勢放鬆，依本研究 SOP 完成休息。']],
    ['模型',['focus','先完成模型載入，再核對視角與骨架。']],
    ['複核',['surprised','保存原檔與異常說明，交由資料整理人員檢查。']],
    ['已發布',['happy','請等各主要裝置確認相同版本。']]
  ]);
  let issue='';
  const refreshFeedback=()=>{
    const capture=window.HFWizard?.captureBusy?.()||window.HFCloud?.captureActive?.();
    const official=window.HFWizard?.plan()?.measurement_mode??window.HFActiveEMG?.plan()?.measurement_mode;
    doc.dataset.hfMeasuring=String(!!capture&&official==='formal');
    const candidates=['#cloudMessage','#cloudConnection','#collection [role=status]','#mvcTimer','#status','#modelStatus']
      .map(id=>document.querySelector(id)?.textContent??'');
    const found=candidates.map(t=>[...feedback].find(([prefix])=>t.includes(prefix))).find(Boolean);
    if(found&&found[0]!==issue){
      issue=found[0];mascot.src='assets/gohow/'+found[1][0]+'.png';taskHint.textContent=found[1][1];
    }
  };
  const events=new MutationObserver(refreshFeedback);
  for(const id of ['#cloudMessage','#cloudConnection','#collection [role=status]','#mvcTimer','#status','#modelStatus']){
    const el=document.querySelector(id);
    if(el)events.observe(el,{childList:true,characterData:true,subtree:true});
  }
  refreshFeedback();
  const gallery=document.getElementById('teaching');
  if(gallery){
    let current=0, completed=new Set(read('hf044:training','').split(',').filter(x=>catalog.some(t=>t[0]===x)));
    const topics=elem('div','','studio-card-gallery'), card=elem('article'), nav=elem('div','','studio-steps');
    const marker=elem('p');
    function render(){
      const [id,title,url,role,step,check,error]=catalog[current];
      card.replaceChildren(elem('h3',title),elem('p','操作角色 · '+role),elem('p',step),elem('p','完成條件 · '+check),
        elem('p','遇到問題 · '+error),link('開啟實際工作頁',url));
      const evidence=elem('details'), list=elem('ul');
      evidence.append(elem('summary','研究依據與限制'),list);
      evidence.addEventListener('toggle',()=>{if(evidence.open)sources(list,id);});
      const label=elem('label','已檢查此教學步驟');
      const checkbox=elem('input');checkbox.type='checkbox';checkbox.checked=completed.has(id);
      checkbox.onchange=()=>{
        if(checkbox.checked)completed.add(id);else completed.delete(id);
        save('hf044:training',[...completed].join(','));marker.textContent='已檢查 '+completed.size+'／'+catalog.length+' 個教學步驟';
      };
      label.prepend(checkbox);card.append(evidence,label);
      marker.textContent='已檢查 '+completed.size+'／'+catalog.length+' 個教學步驟';
      nav.firstChild.disabled=current===0;nav.children[1].disabled=current===catalog.length-1;
      for(const [i,button] of Array.from(topics.children).entries())button.setAttribute('aria-pressed',String(i===current));
    }
    catalog.forEach((t,i)=>topics.append(action(t[1],()=>{current=i;render();card.scrollIntoView({block:'nearest'});})));
    nav.append(action('上一步',()=>{current--;render();}),action('下一步',()=>{current++;render();}),
      action('重播教學',()=>{current=0;render();}),link('用隔離的模擬資料練習','practice.html'));
    gallery.append(topics,card,nav,marker);render();
  }
  const map=document.getElementById('progress');
  if(map){
    const tasks=[['新手訓練','create'],['前測驗證','angle'],['電極與訊號檢查','signal'],['MVC 量測','mvc'],
      ['正式實驗','formal'],['品質複核','quality'],['資料分析','r'],['研究完成','collection']];
    const nodes=elem('div','','studio-map'), summary=elem('div','','map-stage');
    let highlighted=0, cloud={};
    function state(i){
      if(i===0)return read('hf044:training','').split(',').filter(Boolean).length===catalog.length?'✓ 教學已自查':'教學可開始';
      if(i===4&&cloud.mode==='formal')return cloud.collected+'／180 已蒐集';
      if(i===5&&cloud.mode==='formal')return cloud.eligible+'／180 合格';
      if(i===3&&cloud.mode==='mvc')return cloud.count+'／3 已蒐集';
      if(i===1&&cloud.mode==='pilot')return cloud.count+'／'+cloud.total+' 已蒐集';
      return '等待實際驗收紀錄';
    }
    function select(i){
      highlighted=i;
      const t=catalog.find(t=>t[0]===tasks[i][1]);
      summary.replaceChildren(picture(i===0?'welcome':i===3?'rest':i===5?'focus':i===7?'hooray':'carrying'),elem('h3',tasks[i][0]),elem('p',t[4]),elem('p','完成條件 · '+t[5]),elem('p','目前進度 · '+state(i)),link('查看操作與依據','learn.html#teaching'));
      for(const [n,button] of Array.from(nodes.children).entries()){
        button.setAttribute('aria-pressed',String(i===n));
        button.lastChild.textContent=state(n);
      }
    }
    tasks.forEach(([name],i)=>{const b=action(name,()=>select(i));b.append(elem('span'));nodes.append(b);});
    map.append(nodes,summary);select(0);
    window.addEventListener('hf-progress',event=>{cloud=event.detail;select(highlighted);});
    if(window.HFCloud?.progressView)cloud=HFCloud.progressView();
    select(0);
  }
})();

