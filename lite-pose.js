'use strict';
window.HFLitePose=(()=>{
  const size=640, asset=name=>new URL(name,document.baseURI).href;
  const scripts=new Map();
  function script(name){
    if(scripts.has(name))return scripts.get(name);
    const promise=new Promise((resolve,reject)=>{
      const s=document.createElement('script');s.src=asset('vendor/'+name);
      s.onload=()=>resolve(window.ort);s.onerror=()=>{scripts.delete(name);s.remove();reject(Error('ONNX 元件無法載入'));};
      document.head.append(s);
    });
    scripts.set(name,promise);return promise;
  }
  let modelPromise=null;
  const model=()=>modelPromise??=(async()=>{
    const r=await fetch(asset('yolo11n-pose.onnx'));
    if(!r.ok)throw Error('YOLO 模型讀取失敗（'+r.status+'）');
    const bytes=await r.arrayBuffer();
    const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
    return {bytes,hash};
  })().catch(e=>{modelPromise=null;throw e;});
  async function adapterAvailable(){
    if(!navigator.gpu)return false;
    return !!await Promise.race([navigator.gpu.requestAdapter().catch(()=>null),new Promise(r=>setTimeout(()=>r(null),2000))]);
  }
  async function create(hardware=true){
    const {bytes,hash}=await model(), providers=hardware&&await adapterAvailable()?['webgpu','wasm']:['wasm'], failures=[];
    for(const backend of providers){
      let session, tensor, outputs;
      try{
        const rt=await script(backend==='webgpu'?'ort.webgpu.min.js':'ort.wasm.min.js');
        rt.env.wasm.numThreads=1;
        rt.env.wasm.wasmPaths=asset('vendor/');
        session=await rt.InferenceSession.create(bytes,{executionProviders:[backend],graphOptimizationLevel:'all'});
        tensor=new rt.Tensor('float32',new Float32Array(size*size*3),[1,3,size,size]);
        outputs=await session.run({[session.inputNames[0]]:tensor});
        PoseCore.decode(outputs[session.outputNames[0]],{padX:0,padY:0,scaleX:1,scaleY:1});
        return new Engine(rt,session,backend,hash,failures);
      }catch(e){failures.push(backend+': '+e.message);if(session)await session.release().catch(()=>{});}
      finally{tensor?.dispose?.();for(const t of Object.values(outputs??{}))t.dispose?.();}
    }
    throw Error(failures.join('；'));
  }
  class Engine{
    constructor(rt,session,backend,hash,failures){
      Object.assign(this,{rt,session,backend,hash,failures});
      this.canvas=document.createElement('canvas');this.canvas.width=this.canvas.height=size;
      this.context=this.canvas.getContext('2d',{willReadFrequently:true});
      this.buffer=new Float32Array(size*size*3);
      this.inflight=false;
    }
    async infer(video){
      if(this.inflight)throw Error('已有推論在處理中');
      this.inflight=true;let input,output;
      try{
        const w=video.videoWidth,h=video.videoHeight, ratio=Math.min(size/w,size/h);
        if(!w||!h)throw Error('無有效影格');
        const dw=Math.round(w*ratio),dh=Math.round(h*ratio),padX=Math.floor((size-dw)/2),padY=Math.floor((size-dh)/2),cx=this.context;
        cx.fillStyle='#727272';cx.fillRect(0,0,size,size);cx.drawImage(video,padX,padY,dw,dh);
        const pix=cx.getImageData(0,0,size,size).data,n=size*size,x=this.buffer;
        for(let i=0,j=0;i<n;i++,j+=4){x[i]=pix[j]/255;x[n+i]=pix[j+1]/255;x[2*n+i]=pix[j+2]/255;}
        input=new this.rt.Tensor('float32',x,[1,3,size,size]);
        output=await this.session.run({[this.session.inputNames[0]]:input});
        return PoseCore.decode(output[this.session.outputNames[0]],{padX,padY,scaleX:dw/w,scaleY:dh/h});
      }finally{input?.dispose?.();for(const t of Object.values(output??{}))t.dispose?.();this.inflight=false;}
    }
    close(){return this.session.release();}
  }
  function row(tracked,frame){
    const points=tracked.points??{}, values={};
    for(const name of ['shoulder','elbow','hip','wrist'])for(const k of ['x','y','c']){
      const n=points[name]?.[k];values[name+'_'+k]=Number.isFinite(n)?n:null;
    }
    return {...frame,...values,quality:tracked.quality,valid_frame:tracked.quality==='valid',angle_deg:tracked.angle,
      angle_online_smooth_deg:tracked.smooth,shrug_metric:tracked.shrug};
  }
  const once=(target,type,trigger,timeout=10000)=>new Promise((resolve,reject)=>{
    const finish=e=>{clearTimeout(timer);target.removeEventListener(type,ok);target.removeEventListener('error',bad);e?reject(e):resolve();};
    const ok=()=>finish(),bad=()=>finish(Error('無法讀取影片'));
    const timer=setTimeout(()=>finish(Error('等待影片超時')),timeout);
    target.addEventListener(type,ok);target.addEventListener('error',bad);
    try{trigger();}catch(e){finish(e);}
  });
  async function replay(blob,role,subject,engine,{progress,signal,hz=15,stopMs=Infinity}={}){
    const url=URL.createObjectURL(blob),video=document.createElement('video');
    video.muted=true;video.playsInline=true;video.preload='auto';
    try{
      await once(video,'loadedmetadata',()=>{video.src=url;});
      if(video.readyState<2)await once(video,'loadeddata',()=>{});
      const width=video.videoWidth,height=video.videoHeight, duration=video.duration*1000;
      if(!width||!height||!Number.isFinite(duration)||duration<=0||duration>15*60000)throw Error('影片無有效時間、尺寸或超過每檔 15 分鐘');
      const tracker=new HFLite.Tracker(), frames=[];
      let usingRVFC=typeof video.requestVideoFrameCallback==='function', lastMedia=null;
      for(let target=0;target<Math.min(duration,stopMs);target+=1000/hz){
        signal?.throwIfAborted();
        const t=target/1000;
        let callbackId, presented=null;
        if(usingRVFC&&Math.abs(video.currentTime-t)>.0001){
          callbackId=video.requestVideoFrameCallback((_,meta)=>{presented=meta.mediaTime;});
        }
        try{
          if(Math.abs(video.currentTime-t)>.0001)await once(video,'seeked',()=>{video.currentTime=t;},6000);
          if(callbackId!=null&&presented===null)await new Promise(r=>requestAnimationFrame(r));
        }finally{if(callbackId!=null)video.cancelVideoFrameCallback(callbackId);}
        // Browser seek times are explicitly labeled when decoded media PTS is unavailable.
        const media=Number.isFinite(presented)?presented:video.currentTime;
        if(lastMedia!==null&&media<=lastMedia)continue;
        lastMedia=media;
        const start=performance.now(), result=tracker.detect(await engine.infer(video),HFLite.hand(subject),width,height,media*1000);
        frames.push(row(result,{t:media*1000,video_time_ms:media*1000,source_media_time_ms:media*1000,
          timestamp_source:Number.isFinite(presented)?'decoded_media_pts':'video_seek_time',inference_ms:performance.now()-start,
          frame_index:frames.length+1,view:role,operation_side:HFLite.hand(subject)}));
        if(frames.length%15===0)progress?.(target/duration,frames.length);
      }
      return {rows:HFLite.smoothed(frames),width,height,duration,backend:engine.backend,model_sha256:engine.hash};
    }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
  }
  return {create,row,replay,once};
})();
