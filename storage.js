/* Local IndexedDB archive; ZIP store (no compression, no remote upload). */
(function(root){'use strict';
const table=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
async function crc(blob){let c=0xffffffff;for(let pos=0;pos<blob.size;pos+=1048576){let b=new Uint8Array(await blob.slice(pos,pos+1048576).arrayBuffer());for(const v of b)c=table[(c^v)&255]^(c>>>8);}return(c^0xffffffff)>>>0;}
function header(n){let a=new Uint8Array(n),v=new DataView(a.buffer);return {a,u16:(i,x)=>v.setUint16(i,x,true),u32:(i,x)=>v.setUint32(i,x,true)};}
async function zip(files){if(files.length>65535)throw Error('超過 ZIP32 檔案數量上限，請分包。');let parts=[],central=[],off=0,cs=0;for(const f of files){let b=f.data instanceof Blob?f.data:new Blob([f.data]),name=new TextEncoder().encode(f.name);if(b.size>0xffffffff||off+b.size+name.length+30>0xffffffff)throw Error('檔案超過 ZIP32 上限');let c=await crc(b),l=header(30),d=header(46);l.u32(0,0x04034b50);l.u16(4,20);l.u16(6,0x800);l.u16(12,33);l.u32(14,c);l.u32(18,b.size);l.u32(22,b.size);l.u16(26,name.length);d.u32(0,0x02014b50);d.u16(4,20);d.u16(6,20);d.u16(8,0x800);d.u16(14,33);d.u32(16,c);d.u32(20,b.size);d.u32(24,b.size);d.u16(28,name.length);d.u32(42,off);parts.push(l.a,name,b);central.push(d.a,name);off+=30+name.length+b.size;cs+=46+name.length;}let end=header(22);end.u32(0,0x06054b50);end.u16(8,files.length);end.u16(10,files.length);end.u32(12,cs);end.u32(16,off);return new Blob([...parts,...central,end.a],{type:'application/zip'});}
function db(){return new Promise((res,rej)=>{if(!root.indexedDB)return rej(Error('瀏覽器不支援 IndexedDB'));let q=indexedDB.open('hf-lab-v042',1);q.onupgradeneeded=()=>q.result.createObjectStore('trials',{keyPath:'id'});q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error);});}
async function op(mode,fn){let d=await db();return new Promise((res,rej)=>{let t=d.transaction('trials',mode),r;try{r=fn(t.objectStore('trials'));}catch(e){d.close();rej(e);return;}t.oncomplete=()=>{d.close();res(r.result);};t.onerror=t.onabort=()=>{d.close();rej(t.error||r.error||Error('資料庫操作失敗'));};});}
async function openZip(file,{maxEntries=10000,maxEntryBytes=2*1024**3,maxBytes=4*1024**3,verifyStored=false,signal}={}){
  const check=()=>signal?.throwIfAborted();
  const view=async(a,b)=>new DataView(await file.slice(a,b).arrayBuffer());
  const tailStart=Math.max(0,file.size-65557), tail=await view(tailStart,file.size);
  let end=tail.byteLength-22;
  while(end>=0&&(tail.getUint32(end,true)!==0x06054b50||end+22+tail.getUint16(end+20,true)!==tail.byteLength))end--;
  if(end<0)throw Error('找不到 ZIP 目錄');
  if(tail.getUint16(end+4,true)||tail.getUint16(end+6,true))throw Error('不支援分卷 ZIP');
  const count=tail.getUint16(end+10,true), centralSize=tail.getUint32(end+12,true), central=tail.getUint32(end+16,true);
  if(count===65535||central===0xffffffff||count>maxEntries||centralSize>16*1024**2||central+centralSize>tailStart+end)
    throw Error('ZIP 目錄超出安全上限，請分包');
  const dir=await view(central,central+centralSize), entries=[];
  let p=0,total=0;
  for(let i=0;i<count;i++){
    check();
    if(p+46>dir.byteLength||dir.getUint32(p,true)!==0x02014b50)throw Error('ZIP 目錄錯誤');
    const flags=dir.getUint16(p+8,true),method=dir.getUint16(p+10,true),checksum=dir.getUint32(p+16,true);
    const size=dir.getUint32(p+20,true),actual=dir.getUint32(p+24,true),headerOffset=dir.getUint32(p+42,true);
    const length=dir.getUint16(p+28,true),next=p+46+length+dir.getUint16(p+30,true)+dir.getUint16(p+32,true);
    if(next>dir.byteLength)throw Error('ZIP 目錄長度不符');
    const name=new TextDecoder().decode(new Uint8Array(dir.buffer,p+46,length));p=next;
    if(!name||name.startsWith('/')||/[\\:\0]/.test(name)||name.split('/').some(x=>x==='..'||x==='.'))throw Error('不安全 ZIP 路徑');
    if(name.endsWith('/'))continue;
    if(flags&1||![0,8].includes(method))throw Error('不支援加密或此壓縮格式');
    total+=actual;
    if(actual>maxEntryBytes||total>maxBytes||(method===0&&actual!==size)||headerOffset+30>central)throw Error('ZIP 解壓超出安全上限，請分包');
    entries.push({name,size:actual,async read(){
      check();
      const local=await view(headerOffset,headerOffset+30);
      if(local.getUint32(0,true)!==0x04034b50||local.getUint16(8,true)!==method)throw Error('ZIP 檔頭錯誤');
      const start=headerOffset+30+local.getUint16(26,true)+local.getUint16(28,true);
      if(start+size>central)throw Error('ZIP 檔案超出封存範圍');
      const packed=file.slice(start,start+size);
      if(method===0){
        if(verifyStored&&await crc(packed)!==checksum)throw Error('ZIP 原始檔 CRC 不符');
        check();return packed;
      }
      const stream=packed.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      const chunks=[];let bytes=0;
      try{
        while(true){
          check();
          const {value,done}=await stream.read();
          if(done)break;
          bytes+=value.byteLength;
          if(bytes>actual)throw Error('ZIP 實際解壓大小超出宣告');
          chunks.push(value);
        }
      }finally{await stream.cancel().catch(()=>{});}
      const blob=new Blob(chunks);
      if(bytes!==actual||await crc(blob)!==checksum)throw Error('ZIP 檔案長度或 CRC 不符');
      return blob;
    }});
  }
  return entries;
}
async function unzip(file,options){
  const out=[];
  for(const r of await openZip(file,options))out.push({name:r.name,data:await r.read()});
  return out;
}
async function update(id,fn){
  const database=await db();
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction('trials','readwrite'),store=transaction.objectStore('trials');
    const request=store.get(id);
    let next,failure;
    request.onsuccess=()=>{
      try{next=fn(request.result);if(next)store.put({...next,id});}
      catch(error){failure=error;transaction.abort();}
    };
    transaction.oncomplete=()=>{database.close();resolve(next);};
    transaction.onabort=()=>{database.close();reject(failure??transaction.error??Error('資料庫操作失敗'));};
  });
}
async function updateMany(entries,fn){
  const database=await db();
  return new Promise((resolve,reject)=>{
    const t=database.transaction('trials','readwrite'),store=t.objectStore('trials');
    let left=entries.length,failure,next;
    const current=new Map();
    for(const id of entries){
      const request=store.get(id);
      request.onsuccess=()=>{
        current.set(id,request.result);
        if(--left)return;
        try{next=fn(current);for(const [key,r] of next)store.put({...r,id:key});}
        catch(e){failure=e;t.abort();}
      };
    }
    t.oncomplete=()=>{database.close();resolve(next);};
    t.onabort=()=>{database.close();reject(failure??t.error??Error('資料庫批次保存失敗'));};
  });
}
async function sha256(blob){
  const hex=words=>Array.from(words,x=>x.toString(16).padStart(8,'0')).join('');
  if(blob.size<=8*1024**2){
    const value=new DataView(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
    return hex(Array.from({length:8},(_,i)=>value.getUint32(i*4)));
  }
  const constants=[
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  const state=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const words=new Uint32Array(64), rotate=(value,n)=>(value>>>n)|(value<<(32-n));
  function blocks(data){
    for(let offset=0;offset<data.byteLength;offset+=64){
      for(let i=0;i<16;i++)words[i]=data.getUint32(offset+i*4);
      for(let i=16;i<64;i++){
        const x=words[i-15],y=words[i-2];
        words[i]=words[i-16]+(rotate(x,7)^rotate(x,18)^(x>>>3))+words[i-7]+(rotate(y,17)^rotate(y,19)^(y>>>10));
      }
      let a=state[0],b=state[1],c=state[2],d=state[3],e=state[4],f=state[5],g=state[6],h=state[7];
      for(let i=0;i<64;i++){
        const t1=h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+constants[i]+words[i];
        const t2=(rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c));
        h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
      }
      state[0]+=a;state[1]+=b;state[2]+=c;state[3]+=d;state[4]+=e;state[5]+=f;state[6]+=g;state[7]+=h;
    }
  }
  const tailLength=blob.size%64, complete=blob.size-tailLength, chunk=1024**2;
  for(let offset=0;offset<complete;offset+=chunk)
    blocks(new DataView(await blob.slice(offset,Math.min(complete,offset+chunk)).arrayBuffer()));
  const padding=new Uint8Array(tailLength<56?64:128);
  padding.set(new Uint8Array(await blob.slice(complete).arrayBuffer()));
  padding[tailLength]=0x80;
  const last=new DataView(padding.buffer);
  last.setBigUint64(padding.length-8,BigInt(blob.size)*8n);
  blocks(last);
  return hex(state);
}
const api={zip,unzip,openZip,sha256,update,updateMany,save:r=>op('readwrite',s=>s.put(r)),list:()=>op('readonly',s=>s.getAllKeys()),get:id=>op('readonly',s=>s.get(id)),remove:id=>op('readwrite',s=>s.delete(id))};if(typeof module!=='undefined')module.exports=api;else root.LabStorage=api;
})(typeof window!=='undefined'?window:globalThis);
