(function(root){'use strict';
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const inside=(p,z,r=1)=>dist(p,z)<=z.r*r;
function validateZones(z){if(!z||!['home','pick','drop'].every(k=>z[k]&&Number.isFinite(z[k].x)&&Number.isFinite(z[k].y)&&Number.isFinite(z[k].r)&&z[k].r>0))return '請先校正三個區域';for(const [a,b] of [['home','pick'],['home','drop'],['pick','drop']])if(dist(z[a],z[b])<=z[a].r+z[b].r)return '區域重疊，請縮小半徑或調整鏡頭；此視角不宜自動分段';return '';}
class Segmenter{
 constructor(z,{dwell=120,gap=500,timeout=15000,count=2}={}){if(validateZones(z))throw Error(validateZones(z));this.z=z;this.dwell=dwell;this.gap=gap;this.timeout=timeout;this.count=count;this.phase='wait_home';this.cycle=1;this.last=null;this.candidate=null;this.begin=null;this.pickAt=null;this.flags=[];}
 resetCandidate(){this.candidate=null;}
 test(kind,ok,t){if(!ok){this.resetCandidate();return null;}if(this.candidate?.kind!==kind)this.candidate={kind,t,n:1};else this.candidate.n++;if(t-this.candidate.t>=this.dwell&&this.candidate.n>=2){const v=this.candidate.t;this.resetCandidate();return v;}return null;}
 step(t,p,valid=true){let events=[];const emit=(event,time=t,detail='')=>events.push({event,t:time,cycle:this.cycle,detail});if(this.phase==='done')return events;
 if(this.begin!==null&&t-this.begin>this.timeout){emit('cycle_aborted',t,'timeout');this.phase='wait_home';this.begin=null;this.pickAt=null;this.resetCandidate();}
 if(!valid||!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)){this.resetCandidate();return events;}
 if(this.last!==null&&t-this.last>this.gap){this.resetCandidate();if(this.begin!==null){emit('cycle_aborted',t,'tracking_gap');this.phase='wait_home';this.begin=null;this.pickAt=null;}else this.phase='wait_home';}
 this.last=t;let v;
 if(this.phase==='wait_home'){v=this.test('home',inside(p,this.z.home),t);if(v!==null){this.phase='ready';emit('home_ready',v);}}
 else if(this.phase==='ready'){v=this.test('leave',!inside(p,this.z.home,1.25),t);if(v!==null){this.phase='seek_pick';this.begin=v;emit('cycle_start',v);}}
 else if(this.phase==='seek_pick'){v=this.test('pick',inside(p,this.z.pick),t);if(v!==null){this.phase='seek_drop';this.pickAt=v;emit('pick_zone',v);}else if(inside(p,this.z.home)){emit('cycle_aborted',t,'returned_before_pick');this.phase='wait_home';this.begin=null;this.resetCandidate();}}
 else if(this.phase==='seek_drop'){v=this.test('drop',inside(p,this.z.drop),t);if(v!==null){emit('cycle_end',v);this.begin=null;this.pickAt=null;this.cycle++;this.phase=this.cycle>this.count?'done':'wait_home';}else if(inside(p,this.z.home)){emit('cycle_aborted',t,'returned_before_drop');this.phase='wait_home';this.begin=null;this.pickAt=null;this.resetCandidate();}}
 return events;
 }
}
function acceptedCycles(events){let out=[],open=new Map();for(const e of events){if(e.event==='cycle_start')open.set(e.cycle,e);else if(e.event==='cycle_aborted')open.delete(e.cycle);else if(e.event==='cycle_end'&&open.has(e.cycle)){out.push({cycle:e.cycle,start:open.get(e.cycle),end:e});open.delete(e.cycle);}}return out;}
function imageMetrics(data,w,h){let gray=new Float64Array(w*h),sum=0,lo=0,hi=0;for(let i=0;i<gray.length;i++){let v=.299*data[i*4]+.587*data[i*4+1]+.114*data[i*4+2];gray[i]=v;sum+=v;if(v<25)lo++;if(v>245)hi++;}let n=0,s=0,q=0;for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){let i=y*w+x,v=4*gray[i]-gray[i-1]-gray[i+1]-gray[i-w]-gray[i+w];s+=v;q+=v*v;n++;}return {brightness:sum/gray.length,shadow_pct:100*lo/gray.length,highlight_pct:100*hi/gray.length,sharpness:n?q/n-(s/n)**2:0};}
function geometry(k,hand,threshold,w,h){const idx=hand==='left'?[5,7,9,11]:[6,8,10,12], [s,e,wr,hp]=idx.map(i=>k[i]);let valid=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.c>=threshold&&p.x>=0&&p.y>=0&&p.x<w&&p.y<h;let torso=valid(s)&&valid(hp)?dist(s,hp):null;let shoulderRatio=valid(k[5])&&valid(k[6])&&torso>0?dist(k[5],k[6])/torso:null;let trunkTilt=torso>0?Math.atan2(Math.abs(hp.x-s.x),hp.y-s.y)*180/Math.PI:null;let armRatio=valid(e)&&torso>0?dist(s,e)/torso:null;return {wrist:valid(wr)?{x:wr.x,y:wr.y,c:wr.c}:null,torso,shoulderRatio,trunkTilt,armRatio,margin:[s,e,wr,hp].filter(valid).some(p=>Math.min(p.x,p.y,w-p.x,h-p.y)<.035*Math.min(w,h))};}
const api={Segmenter,validateZones,acceptedCycles,imageMetrics,geometry};if(typeof module!=='undefined')module.exports=api;else root.LabAuto=api;
})(typeof window!=='undefined'?window:globalThis);
