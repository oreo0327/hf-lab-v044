(() => {
  const group=document.querySelector('#floorCheck fieldset'), out=document.getElementById('floorPlan');
  const status=document.getElementById('floorStatus'), checks=[...group.querySelectorAll('input')];
  let current=null;
  function render(p){
    if(!p||p.id===current?.id&&p.room===current?.room)return;
    current=p;
    const key='hf044:floor:'+p.room+':'+p.id;
    let saved=[];
    try{saved=JSON.parse(localStorage.getItem(key))??[];}catch{}
    for(const check of checks)check.checked=saved.includes(check.value);
    group.disabled=false;
    out.textContent=HFPlan.label(p)+(p.height?' · 料盒 '+p.height+'／'+p.tilt+'°':'');
    group.onchange=()=>{
      const checked=checks.filter(x=>x.checked).map(x=>x.value);
      try{localStorage.setItem(key,JSON.stringify(checked));status.textContent='本機已保存 '+checked.length+'／'+checks.length+' 項。請向負責人核對。';}
      catch{status.textContent='瀏覽器無法保存檢查清單，請以現場紀錄補核對。';}
    };
  }
  addEventListener('hf-helper-plan',e=>render(e.detail));
  render(window.HFCloud?.planView?.());
})();
