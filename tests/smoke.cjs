const fs=require('fs'),vm=require('vm'),path=require('path'),assert=require('assert');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const inline=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1]).find(x=>x.includes('const key='));
assert(inline,'main inline script');new Function(inline);
new Function(fs.readFileSync(path.join(root,'cloud.js'),'utf8'));
const sync=fs.readFileSync(path.join(root,'sync.js'),'utf8');new Function(sync);
assert(!html.includes('KB청년미래적금'),'private prototype example removed');
assert(html.includes('id="authPanel"')&&html.includes('id="mainNav" hidden'),'app starts locked');
let nodes={},session={};const storage=()=>({getItem:k=>session[k]||null,setItem:(k,v)=>{session[k]=v},removeItem:k=>{delete session[k]}});
function el(id){return nodes[id]||(nodes[id]={value:id==='month'?'2026-12':id==='skind'?'정기저축':'',style:{},innerHTML:'',textContent:'',hidden:false,classList:{add(){},remove(){}},querySelector(){return {disabled:false}}})}
let db={id:'12345678-1234-1234-1234-123456789012',revision:0,state:{goal:0,assetGoal:0,savings:[],transactions:[],assets:[],snapshots:[],accounts:[],accountAdjustments:{},budgets:{생활비:0},attachments:[]}};
let cloud={configured:true,hasSession:()=>true,userId:()=> 'user-one',getHousehold:async()=>structuredClone(db),saveHousehold:async(id,rev,state)=>{if(rev!==db.revision){const e=Error('conflict');e.conflict=true;throw e}db.state=structuredClone(state);return ++db.revision}};
const context={document:{hidden:false,querySelectorAll:()=>[],querySelector:()=>null,getElementById:el},window:{scrollY:120,scrollTo(){},addEventListener(){}},localStorage:storage(),sessionStorage:storage(),GonjiCloud:cloud,alert(){},confirm(){return true},setInterval(){},setTimeout,TextEncoder,URL,Blob,console};
vm.createContext(context);vm.runInContext(inline,context);vm.runInContext(sync,context);
async function tick(){await new Promise(resolve=>setTimeout(resolve,10))}
(async()=>{
  await context.loadAfterLogin();assert.strictEqual(el('app').hidden,false);assert.strictEqual(el('mainNav').hidden,false);
  vm.runInContext("data.assets.push({id:'asset1',name:'전세금',amount:100});queueSave()",context);await tick();assert.strictEqual(db.state.assets[0].amount,100);assert.strictEqual(db.revision,1);
  db.revision=2;db.state.assets[0].amount=200;
  vm.runInContext("data.assets[0].amount=150;queueSave()",context);await tick();assert.strictEqual(db.state.assets[0].amount,200);assert(vm.runInContext('conflicted',context));assert(vm.runInContext('pendingJSON!==null',context));
  await context.reloadCloud();assert.strictEqual(vm.runInContext('data.assets[0].amount',context),200);assert(!vm.runInContext('conflicted',context));
  context.go('income');assert(el('app').innerHTML.includes('월별 수입 합계'));
  context.go('history');assert(el('app').innerHTML.includes('예산 분류 관리'));
  context.go('savings');assert(el('app').innerHTML.includes('월별 · 사람별 저축 통계'));
  context.go('assets');assert(el('app').innerHTML.includes('월별 변동 추이'));
  const bytes=context.buildWorkbook();assert.equal(bytes[0],0x50);assert.equal(bytes[1],0x4b);assert(bytes.length>5000);
  let backupBlob=null;context.URL={createObjectURL(blob){backupBlob=blob;return 'blob:test'},revokeObjectURL(){}};
  context.document.createElement=()=>({click(){},remove(){}});context.document.body={appendChild(){}};
  context.exportRestoreBackup();const backup=JSON.parse(await backupBlob.text());assert.equal(backup.format,'gonji-legacy-v1');assert.equal(backup.data.assets[0].amount,200);assert.deepEqual(backup.data.attachments,[]);
  let nativeMessage=null;context.window.GonjiNativeDownload={postMessage:x=>{nativeMessage=JSON.parse(x)}};
  context.FileReader=class {readAsDataURL(blob){this.result='data:application/json;base64,e30=';this.onload()}};
  context.exportRestoreBackup();assert.equal(nativeMessage.type,'application/json');assert.equal(nativeMessage.base64,'e30=');assert(nativeMessage.name.endsWith('.json'));
  console.log('PASS: initial login gate, main views, saves, conflict protection and reload');
})().catch(err=>{console.error(err);process.exitCode=1});
