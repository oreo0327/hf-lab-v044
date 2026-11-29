(() => {
  if(new URLSearchParams(location.search).get('role')!=='emg')return;
  const host=document.getElementById('muscleHelp');
  host.hidden=false;
  host.innerHTML='<h2>電極與肌群</h2><div class="studio-toolbar"><button type="button" id="showAD">前三角肌 AD</button><button type="button" id="showUT" class="secondary">上斜方肌 UT</button><a href="#mvcSection">MVC 計時</a><a href="#rawSignalStudio">查看訊號</a></div>'+
    '<h3 id="muscleName"></h3><p id="muscleLandmark"></p><p id="muscleSop"></p><p>先記錄皮膚準備、固定方式及 CH1／CH2，分開做指定收縮，檢查基線和訊號異常。</p><a id="muscleEvidence" target="_blank" rel="noopener">SENIAM 官方定位圖與配置</a>';
  const muscles={
    AD:['前三角肌 · Anterior deltoid','沿肩峰向前下約一指寬，電極方向朝肩峰與拇指連線，中心距 20 mm。','本研究擬定 MVC 採坐姿軀幹固定、近 90° 前舉抗阻，實際姿勢須在前測與指導教師確認。','deltoideusanterior'],
    UT:['上斜方肌 · Upper trapezius','沿肩峰與 C7 棘突連線，電極中心設定在中點，中心距 20 mm。','本研究擬定 MVC 採同側聳肩抵抗向下靜態阻力，實際姿勢須在前測與指導教師確認。','trapeziusdescendens']
  };
  function muscle(id){
    const [name,hint,sop,url]=muscles[id];
    document.getElementById('muscleName').textContent=name;
    document.getElementById('muscleLandmark').textContent=hint;
    document.getElementById('muscleSop').textContent=sop;
    document.getElementById('muscleEvidence').href='https://seniam.org/'+url+'.html';
    for(const key of ['AD','UT'])document.getElementById('show'+key).setAttribute('aria-pressed',String(id===key));
  }
  for(const id of ['AD','UT'])document.getElementById('show'+id).onclick=()=>muscle(id);
  muscle('AD');
  const clock=document.getElementById('mvcTimer');
  const gauge=document.createElement('progress');gauge.hidden=true;gauge.setAttribute('aria-label','目前 MVC 階段剩餘時間');
  clock.classList.add('studio-mvc-phase');clock.after(gauge);
  addEventListener('hf-mvc-phase',({detail})=>{
    gauge.hidden=!detail;
    if(detail){gauge.max=detail.duration;gauge.value=detail.remaining;}
  });
  const raw=document.getElementById('rawSignalStudio');
  raw.innerHTML='<h2>實際 FlexVolt 訊號</h2><p>讀取本機 TXT 後檢視。減少繪圖點數只影響顯示，分析使用原始樣本。</p><label>顯示通道<select data-channel><option value="1">CH1</option><option value="2">CH2</option></select></label><label>顯示資料<select data-kind><option value="processed">Processed</option><option value="raw">Raw</option></select></label><p data-quality role="status">等待本機 TXT。</p><div data-wave></div>';
  raw.hidden=false;
  let emg=null;
  function draw(){
    if(!emg?.rows?.length)return;
    const c=+raw.querySelector('[data-channel]').value, kind=raw.querySelector('[data-kind]').value;
    const step=Math.max(1,Math.floor(emg.rows.length/4000)), col=c+(kind==='raw'?0:2);
    const channel=document.getElementById('channels')?.value.split(',')[c-1]??'待確認';
    HFChart(raw.querySelector('[data-wave]'),kind+' · CH'+c+' '+channel+' · '+(kind==='raw'?'TXT 原欄值':'處理後 µV'),emg.rows.filter((_,i)=>i%step===0).map(r=>[r[0],r[col]]));
    raw.querySelector('[data-quality]').textContent='實際本機檔 · '+emg.rows.length+' 筆可用樣本 · '+emg.audit.gaps+' 處時間缺口 · '+emg.audit.excluded+' 筆未納入解析。';
  }
  raw.addEventListener('change',draw);
  const source=document.getElementById('inspectFile');
  source?.addEventListener('change',async()=>{
    const f=source.files[0];
    emg=null;raw.querySelector('[data-wave]').replaceChildren();
    if(!f){raw.querySelector('[data-quality]').textContent='等待本機 TXT。';return;}
    try{emg=HFAnalysis.parseEMG(await f.text());draw();}
    catch(e){raw.querySelector('[data-quality]').textContent='無法繪製檔案。'+e.message;}
  });
})();
