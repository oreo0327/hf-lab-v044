(function(root){'use strict';
const pad=x=>String(x).padStart(2,'0');
function condition(c){return HFModes.key(c);}
function stem(c){return (HFModes.names(c)[c.view]??(condition(c)+'_'+c.view.toUpperCase()+'.zip')).replace(/\.zip$/,'');}
function path(c){return HFModes.path(c,c.view);}
function init(sync){return sync?'await_start_sync':'work';}
function advance(stage,complete=false){if(stage==='await_start_sync')return {stage:'await_arm',event:'sync_start'};if(stage==='await_arm')return {stage:'work',event:'task_armed'};if(stage==='await_end_sync'&&complete)return {stage:'await_stop',event:'sync_end'};return null;}
function missing(events){return !events.some(e=>e.event==='sync_start')||!events.some(e=>e.event==='sync_end');}
function packageFiles(files,c,extra=''){return files.map(f=>({...f,name:path(c)+extra+'/'+f.name}));}
function batchFiles(records){let used=new Set(),files=[];for(const r of records){const c=r.meta?.config;if(!r.files||!c){files.push({name:'legacy/'+String(r.id).replace(/[^a-zA-Z0-9_-]/g,'_')+'/'+r.name,data:r.zip});continue;}let base=path(c),extra='',n=2;while(used.has(base+extra))extra='_dup'+n++;used.add(base+extra);files.push(...packageFiles(r.files,c,extra));}return files;}
const api={condition,stem,path,init,advance,missing,packageFiles,batchFiles};if(typeof module!=='undefined')module.exports=api;else root.LabWorkflow=api;
})(typeof window!=='undefined'?window:globalThis);
