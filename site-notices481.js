'use strict';
(()=>{
  const home=location.pathname.split('/').at(-1)||'index.html';
  const owned=new Set(['start','stop','previewStop','stopDiscomfort','next','download','loadHistory','single','signal','emgSaveOnly','commitRevision']);
  const explanations=[
    [/載入|開啟|重啟|相機|camera|model|preview/i,'請核對相機權限、預覽及目前是否正在錄製。相機未就緒時可改用原生相機或 EMG 工作區。'],
    [/下載|保存|備份|匯出|share|save|backup|export|download/i,'先確認已有原件、選取對象或完成當前寫入。已有資料可從歷史查閱；若本機保存失敗，使用原始 ZIP 備援。'],
    [/停止|結束|同步|record|stop|sync/i,'請先開始本裝置量測。同步標記依前、中、後次序，缺漏時仍可停止並保存。'],
    [/加入|登入|房間|發布|指派|join|room|login|publish/i,'請檢查 Firebase 設定、登入、房間權限及目前狀態。仍可使用本機錄製與匯出。'],
    [/分析|繼續|下一|確認|送出|review|analysis|next|submit/i,'請核對選取的試次、頁面所列條件及目前處理狀態。已保存的原件可另行檢視。']
  ];
  let pane,scheduled=false;
  function announce(text){
    if(!pane){pane=document.createElement('p');pane.role='alert';pane.className='hf-operation-alert';(document.querySelector('main')??document.body).prepend(pane);}
    pane.textContent=text;
  }
  function descriptions(){
    for(const b of document.querySelectorAll('button,input[type=submit],input[type=button]')){
      if(home==='lite-capture.html'&&owned.has(b.id)||home==='metadata-review.html'&&b.id==='commitRevision')continue;
      let note=b.nextElementSibling?.classList.contains('hf-disabled-reason')?b.nextElementSibling:null;
      if(!b.disabled){if(note)note.hidden=true;continue;}
      if(b.hidden||b.closest('[hidden]'))continue;
      const label=b.textContent.trim()||b.value||'此操作',matched=explanations.find(([m])=>m.test(label+' '+b.id));
      const contextual=b.closest('section,form,details')?.querySelector('[role=status]');
      const hint=contextual?.textContent?.trim();
      const text=(hint&&!/^(待命|等待|—|尚未處理)$/.test(hint)&&hint.length<140?hint+' ':'')+
        (matched?.[1]??'請先核對本區必要欄位、來源檔案及其他處理是否完成，再重試。可獨立使用其餘頁面。');
      if(!note){
        note=document.createElement('small');note.className='hf-disabled-reason';note.id='hf-disabled-'+Math.random().toString(36).slice(2);
        b.after(note);b.setAttribute('aria-describedby',[b.getAttribute('aria-describedby'),note.id].filter(Boolean).join(' '));
      }
      note.hidden=false;if(note.textContent!==text)note.textContent=text;
    }
  }
  const request=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;descriptions();});};
  new MutationObserver(records=>{if(records.some(r=>r.type==='attributes'||[...r.addedNodes].some(x=>x.nodeType===1&&
    !x.classList.contains('hf-disabled-reason'))))request();}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden']});
  document.addEventListener('invalid',e=>{
    const label=e.target.labels?.[0]?.textContent?.trim().split('\n')[0]??'必要欄位';
    announce('無法送出 '+label+'。'+e.target.validationMessage+' 已保存資料可繼續查閱。');
  },true);
  window.addEventListener('unhandledrejection',()=>{
    announce('此頁最近一項操作中斷。請檢查本區狀態並重試；若正在保存原件，請先保留本頁或下載備援。');
    globalThis.HFOps?.observe({action:'page_operation',status:'warning',error_code:'IMPORT_FAILED'});
  });
  request();
})();
