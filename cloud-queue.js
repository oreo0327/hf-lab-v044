/* Durable, audio/video-free outbox. */
(function(){
  let opening;
  function db(){
    return opening??=new Promise((resolve,reject)=>{
      const r=indexedDB.open('hf043-cloud-outbox',1);
      r.onupgradeneeded=()=>r.result.createObjectStore('status',{keyPath:'key'});
      r.onsuccess=()=>resolve(r.result);
      r.onerror=()=>{opening=null;reject(r.error);};
    });
  }
  async function request(mode,action){
    const d=await db();
    return new Promise((resolve,reject)=>{
      const tx=d.transaction('status',mode), r=action(tx.objectStore('status'));
      tx.oncomplete=()=>resolve(r.result);tx.onerror=tx.onabort=()=>reject(tx.error||Error('無法寫入本機待同步紀錄'));
    });
  }
  window.HFCloudQueue={
    save:r=>request('readwrite',s=>s.put(r)),
    list:()=>request('readonly',s=>s.getAll()),
    delete:key=>request('readwrite',s=>s.delete(key))
  };
})();

