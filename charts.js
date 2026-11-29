/* Plot native timestamps, show relative time, return a real sample on click. */
window.HFChart = function drawChart(host, label, series, {onPick, onRange, hints=[], domain}={}) {
  const rows=series.filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)).sort((a,b)=>a[0]-b[0]);
  host.replaceChildren();
  if (rows.length<2) { host.textContent='資料不足，無法繪製'+label; return; }
  const title=document.createElement('strong');title.textContent=label;
  const bar=document.createElement('div');bar.className='buttons chart-buttons';
  const canvas=document.createElement('canvas');canvas.className='trace';canvas.width=800;canvas.height=170;
  canvas.setAttribute('aria-label',label+'。拖曳選範圍，點一下選事件。');canvas.tabIndex=0;
  const detail=document.createElement('p');detail.className='small';detail.setAttribute('aria-live','polite');
  const helper=document.createElement('label');helper.textContent='或選相對秒數';
  const seconds=document.createElement('input');seconds.type='number';seconds.step='0.001';seconds.min='0';helper.append(seconds);
  const [original,last]=domain??[rows[0][0],rows.at(-1)[0]];
  let lo=original,hi=last,start=null,selected=null,range=null;
  const button=(name,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=name;b.onclick=fn;bar.append(b);};
  function nearest(t){
    let l=0,h=rows.length-1;
    while(l<h){const m=(l+h)>>1;if(rows[m][0]<t)l=m+1;else h=m;}
    return l && t-rows[l-1][0]<rows[l][0]-t?rows[l-1][0]:rows[l][0];
  }
  function redraw(){
    const ctx=canvas.getContext('2d'), w=canvas.width,h=canvas.height, inside=rows.filter(r=>r[0]>=lo&&r[0]<=hi);
    ctx.clearRect(0,0,w,h);ctx.fillStyle='#f2f8f9';ctx.fillRect(0,0,w,h);
    let min=Infinity,max=-Infinity;
    for(const [,y] of inside){min=Math.min(min,y);max=Math.max(max,y);}
    const x=t=>20+(w-40)*(t-lo)/Math.max(1,hi-lo);
    const y=v=>max===min?82:140-112*(v-min)/Math.max(1e-6,max-min);
    if(range){ctx.fillStyle='#efca723e';ctx.fillRect(x(range[0]),18,x(range[1])-x(range[0]),126);}
    ctx.strokeStyle='#00716e';ctx.lineWidth=2;ctx.beginPath();
    const step=Math.max(1,Math.ceil(inside.length/1200));
    inside.forEach(([t,v],i)=>{if(i%step===0) i?ctx.lineTo(x(t),y(v)):ctx.moveTo(x(t),y(v));});ctx.stroke();
    for(const t of hints.concat(selected===null?[]:[selected])){
      if(t<lo||t>hi)continue;
      ctx.strokeStyle=t===selected?'#b44024':'#806900';ctx.beginPath();ctx.moveTo(x(t),15);ctx.lineTo(x(t),145);ctx.stroke();
    }
    ctx.fillStyle='#203745';ctx.font='15px system-ui';ctx.fillText(((lo-original)/1000).toFixed(3)+' 秒',20,162);
    ctx.fillText(((hi-original)/1000).toFixed(3)+' 秒',w-115,162);
  }
  function pick(t){selected=nearest(t);detail.textContent='已選 '+((selected-original)/1000).toFixed(3)+' 秒';onPick?.(selected);redraw();}
  const time=e=>lo+Math.min(1,Math.max(0,((e.clientX-canvas.getBoundingClientRect().left)/canvas.clientWidth-.025)/.95))*(hi-lo);
  canvas.onpointerdown=e=>{start={x:e.clientX,t:time(e)};canvas.setPointerCapture(e.pointerId);};
  canvas.onpointermove=e=>{if(start && Math.abs(e.clientX-start.x)>7){range=[nearest(start.t),nearest(time(e))].sort((a,b)=>a-b);redraw();}};
  canvas.onpointerup=e=>{
    if(!start)return;
    if(Math.abs(e.clientX-start.x)>7 && range && range[0]<range[1]){
      detail.textContent='範圍 '+range.map(t=>((t-original)/1000).toFixed(3)).join(' 至 ')+' 秒';
      onRange?.(...range);
    }else{range=null;pick(time(e));}
    start=null;redraw();
  };
  canvas.onpointercancel=()=>{start=null;};
  button('放大選取範圍',()=>{if(range){[lo,hi]=range;redraw();}else detail.textContent='請先在圖上拖曳一段範圍。';});
  button('顯示全段',()=>{lo=original;hi=last;range=null;redraw();});
  button('選取相對時間',()=>{if(seconds.value!==''&&+seconds.value>=0&&original+1000*+seconds.value<=last)pick(original+1000*+seconds.value);else detail.textContent='請輸入圖內的相對秒數。';});
  host.append(title,canvas,helper,bar,detail);redraw();
};

