/* Original schematic diagrams, labels and placement sources. */
(function(){
  const person='<circle cx="87" cy="21" r="12"/><path d="M87 34v65m0-6-22 39m22-39 22 39"/>';
  const camera='<rect x="0" y="0" width="25" height="17" rx="2"/><path d="M12 18v27m0-19L0 45m12-19 12 19"/>';
  const dot=(x,y)=>'<circle cx="'+x+'" cy="'+y+'" r="4" class="guide-dot"/>';
  const fig=(title,shape,text)=>'<figure><svg viewBox="0 0 180 145" role="img" aria-label="'+title+'"><g fill="none" stroke="#234859" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">'+shape+'</g></svg><figcaption><strong>'+title+'</strong><br>'+text+'</figcaption></figure>';
  const cover='<circle cx="90" cy="20" r="12"/><path d="M90 32v12M57 55l33-12 34 12 12 61M57 55l-12 61M65 59v58m50-58v58"/>';
  const guides={
    electrodes:fig('前三角肌',cover+dot(120,60)+dot(122,70)+'<path d="M125 56l12 33" stroke="#a64524" stroke-dasharray="4 5"/>','肩峰前下約一指寬。兩片沿肩峰到拇指方向核對。')+
      fig('上斜方肌',cover+dot(102,49)+dot(111,52),'以第七頸椎（C7）至肩峰連線中點定位，沿線放置。')+
      fig('參考電極與固定',cover+dot(90,43)+'<path d="M90 48v20q-10 18 10 22v37" stroke="#a64524"/><rect x="91" y="89" width="20" height="9"/>','依研究及設備核對參考位置，例如 C7。導線貼住皮膚，留活動餘量。')+
      fig('清潔、待乾及貼合','<rect x="26" y="49" width="128" height="53" rx="10"/><path d="M40 70h45m-15-6 15 6-15 6M98 63h30v26H98z"/>'+dot(111,76),'清潔後等皮膚乾。按實貼片四周，避免翹起或滑動。'),
    mvc:fig('前三角肌：坐姿前舉',person+'<path d="M86 43h63m-98-6v60h45m52-70v28m-6-8 6 8 6-8" stroke="#007772"/>','軀幹固定、約 90° 前舉。由同一操作者平穩向下施阻力，手臂保持角度。')+
      fig('上斜方肌：同側聳肩',person+'<path d="M87 44l30-7 12 38m-11-60v22m-6-7 6 7 6-7" stroke="#007772"/>','同側肩向上，操作者向下施阻力。頭頸中立，避免轉頭或側彎。')+
      fig('錯誤姿勢：代償',person+'<path d="M87 42l-25 23 12 25m46-67l28 28m0-28-28 28" stroke="#a64524"/>','身體後仰、抬肘改角度、聳另一側或阻力晃動，先停下重設。疼痛或不適立即停止。'),
    camera:fig('正面相機',person+'<path d="M57 43h60m-60 0-10 30m70-30 10 30"/><g transform="translate(11 70)">'+camera+'</g><path d="M38 81h36" stroke="#007772" stroke-dasharray="4 4"/>','鏡頭正對人。骨架應能辨識操作側肩、肘、髖、腕。')+
      fig('側面相機',person+'<path d="M87 43l24 20 43-8"/><g transform="translate(15 70)">'+camera+'</g><path d="M42 81l35-12" stroke="#007772" stroke-dasharray="4 4"/>','沿操作側拍，鏡頭垂直於前舉平面。手機固定，避免斜拍。'),
    poses:[0,45,90].map(a=>{const angle=a*Math.PI/180;return fig(a+'° 目標姿勢',person+'<path d="M87 43L'+(87+45*Math.sin(angle))+' '+(43+45*Math.cos(angle))+'" stroke="#007772"/>','上臂由貼身往拍攝平面抬起。以量角器讀實際值，再保持姿勢取樣。');}).join(''),
    zones:fig('三區不重疊','<path d="M29 78 Q56 48 87 69T153 69"/><circle cx="29" cy="78" r="16"/><circle cx="87" cy="69" r="16"/><circle cx="153" cy="69" r="16"/><text x="24" y="83" fill="#234859" stroke="none">1</text><text x="82" y="74" fill="#234859" stroke="none">2</text><text x="148" y="74" fill="#234859" stroke="none">3</text>','先按區域名，再在影像點實際手腕位置。依序 1 起點、2 取料、3 放料。'),
    quality:fig('前測到正式分析','<rect x="9" y="14" width="162" height="28"/><rect x="9" y="59" width="162" height="28"/><rect x="9" y="104" width="162" height="28"/><path d="M90 42v17m0 28v17"/><g fill="#234859" stroke="none" font-size="12"><text x="55" y="32">前測與改善</text><text x="45" y="78">量測與品質複核</text><text x="45" y="122">保留或安排重測</text></g>','正式前完成設備、貼片與同步驗收。重大缺陷保留原紀錄並重測。')
  };
  function render(host,name){host.innerHTML='<div class="guide-grid">'+(guides[name]||'')+'</div>'+
    (['electrodes','mvc'].includes(name)?'<details><summary>位置、姿勢和參考資料</summary><p>本站自行繪製示意；現場以受測者解剖定位及核定 SOP 為準。</p><a href="https://seniam.org/deltoideusanterior.html">SENIAM 前三角肌</a> · <a href="https://seniam.org/shoulder_location.htm">SENIAM 肩頸肌群</a> · <a href="https://seniam.org/fixation.htm">SENIAM 參考位置與固定</a> · <a href="https://www.noraxon.com/download/abcs-of-emg/">Peter Konrad，The ABC of EMG</a></details>':'');}
  document.querySelectorAll('[data-guide]').forEach(e=>render(e,e.dataset.guide));
  window.HFGuides={render};
})();

