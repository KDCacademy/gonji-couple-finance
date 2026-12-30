/* UI bridge: serial saves with optimistic concurrency; conflicts never overwrite cloud data. */
let cloudId=null,cloudRevision=null,pendingJSON=null,saveInFlight=false,conflicted=false,polling=false;
const statusEl=()=>document.getElementById('modeLabel');
const draftKey=()=>`gonji-unsaved:${GonjiCloud.userId()}:${cloudId}`;
function chooseHomeSavingMonth(value){const input=document.getElementById('month');if(input)input.value=value;chooseMonth()}
function status(message,problem=false){statusEl().textContent=message;const notice=document.getElementById('syncNotice');if(notice)notice.hidden=!problem&&!/저장 중|전송|불러오는 중/.test(message);document.getElementById('syncActions').style.display=problem?'block':'none';}
function normalizeState(state){
  if(!state||typeof state!=='object'||!Array.isArray(state.savings)||!Array.isArray(state.transactions)||!Array.isArray(state.assets)||!Array.isArray(state.accounts)||!Array.isArray(state.snapshots)||!state.budgets||Array.isArray(state.budgets)||typeof state.budgets!=='object')throw new Error('서버의 데이터 형식을 확인해 주세요.');
  const safeId=x=>typeof x==='string'&&/^[a-zA-Z0-9-]{1,100}$/.test(x);
  const money=x=>Number.isSafeInteger(x)&&x>=0;
  for(const list of [state.savings,state.transactions,state.assets]){
    const ids=new Set();for(const item of list){if(!item||!safeId(item.id)||ids.has(item.id)||!money(item.amount))throw new Error('서버 내역 형식이 올바르지 않습니다.');ids.add(item.id)}
  }
  if(state.accounts.some(x=>typeof x!=='string')||Object.keys(state.budgets).some(x=>['__proto__','constructor','prototype'].includes(x)||!money(state.budgets[x])))throw new Error('서버 설정 형식이 올바르지 않습니다.');
  if((state.attachments||[]).some(x=>!x||!safeId(x.recordId)||typeof x.path!=='string'||!x.path.startsWith(cloudId+'/')||!/^[-_a-zA-Z0-9/\.]+$/.test(x.path)))throw new Error('첨부 이미지 경로를 확인해 주세요.');
  if(state.boardMenus!=null&&!Array.isArray(state.boardMenus)||state.boardPosts!=null&&!Array.isArray(state.boardPosts)||state.calendarEvents!=null&&!Array.isArray(state.calendarEvents))throw new Error('게시판 또는 일정 데이터 형식을 확인해 주세요.');
  for(const item of [...(state.boardMenus||[]),...(state.boardPosts||[]),...(state.calendarEvents||[])])if(!item||!safeId(item.id))throw new Error('게시판 또는 일정 내역 형식을 확인해 주세요.');
  return {...state,boardMenus:state.boardMenus||[],boardPosts:state.boardPosts||[],calendarEvents:state.calendarEvents||[],assetGoal:state.assetGoal||0,goal:state.goal||0,accountAdjustments:state.accountAdjustments||{},accountDetails:state.accountDetails&&typeof state.accountDetails==='object'&&!Array.isArray(state.accountDetails)?state.accountDetails:{},attachments:Array.isArray(state.attachments)?state.attachments:[]};
}
function showSignedIn(){document.getElementById('authPanel').hidden=true;document.getElementById('app').hidden=false;document.getElementById('mainNav').hidden=false;document.getElementById('logoutButton').hidden=false;render();}
async function connectGoogleDrive(){try{if(pendingJSON||saveInFlight||conflicted)return alert('가계부 저장이 완료된 뒤 연결해 주세요.');const url=await GonjiCloud.driveAuthorizationUrl();window.location.assign(url)}catch(e){alert(e.message||'Google Drive 연결을 시작하지 못했습니다.')}}
async function checkGoogleDrive(){try{await GonjiCloud.driveConnectionStatus();alert('Google Drive 폴더에 접근할 수 있습니다.')}catch(e){alert(e.message||'폴더 접근을 확인하지 못했습니다.')}}
async function prepareGoogleDriveFolder(){try{await GonjiCloud.drivePrepareFolder();alert('앱 전용 폴더가 준비되었습니다.')}catch(e){alert(e.message||'폴더를 준비하지 못했습니다.')}}
async function testGoogleDriveImage(){
  if(!data.savings.length)return alert('저축 내역이 있어야 이미지 시험을 할 수 있습니다.');
  let uploaded=null,url=null;
  try{
    const binary=atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aSoAAAAASUVORK5CYII=');
    const file=new File([Uint8Array.from(binary,c=>c.charCodeAt(0))],'gonji-test.png',{type:'image/png'});
    uploaded=await GonjiCloud.uploadDriveImage(cloudId,data.savings[0].id,file);
    url=await GonjiCloud.signedImage(uploaded.path);
    if(!url.startsWith('blob:'))throw new Error('이미지 응답을 확인하지 못했습니다.');
    await GonjiCloud.deleteImage(uploaded.path);uploaded=null;
    alert('Drive 이미지 업로드와 보기를 확인했습니다. 테스트 파일은 휴지통으로 이동했습니다.');
  }catch(e){alert('이미지 테스트에 실패했습니다. '+(uploaded?'테스트 파일이 Drive에 남아 있을 수 있습니다. ':'')+(e.message||''))}
  finally{if(url?.startsWith('blob:'))URL.revokeObjectURL(url)}
}
function showSignedOut(message=''){document.getElementById('authPanel').hidden=false;document.getElementById('app').hidden=true;document.getElementById('mainNav').hidden=true;document.getElementById('logoutButton').hidden=true;document.getElementById('authError').textContent=message;status('로그인이 필요합니다.');}
async function loadAfterLogin(){
  status('가계부를 불러오는 중입니다.');
  const household=await GonjiCloud.getHousehold();cloudId=household.id;cloudRevision=Number(household.revision);data=normalizeState(household.state);
  if(!Number.isSafeInteger(cloudRevision)||cloudRevision<0)throw new Error('서버 버전을 확인할 수 없습니다.');
  let draft=null;try{draft=JSON.parse(sessionStorage.getItem(draftKey())||'null')}catch(_){}
  if(draft?.state&&Number.isSafeInteger(draft.revision)){
    data=normalizeState(draft.state);pendingJSON=JSON.stringify(data);conflicted=draft.revision!==cloudRevision;
    showSignedIn();if(conflicted)status('저장되지 않은 임시 내용과 서버 데이터가 다릅니다. 엑셀로 보관한 뒤 서버 데이터를 불러와 주세요.',true);else{status('임시 저장 내용을 서버에 전송합니다.');flushSave()}
  }else{pendingJSON=null;conflicted=false;showSignedIn();status('공동 가계부에 연결됨 · 저장 완료');}
}
async function bootCloud(){
  if(!GonjiCloud.configured){showSignedOut('관리자가 config.js에 Supabase 프로젝트 주소와 공개 키를 설정해야 합니다.');return;}
  if(!GonjiCloud.hasSession()){showSignedOut();return;}
  try{await loadAfterLogin()}catch(e){showSignedOut('가계부를 불러오지 못했습니다. 다시 로그인하거나 연결과 계정 권한을 확인해 주세요.');}
}
async function loginForm(e){
  e.preventDefault();const form=e.target,button=form.querySelector('button');button.disabled=true;document.getElementById('authError').textContent='';
  try{await GonjiCloud.login(document.getElementById('loginEmail').value.trim(),document.getElementById('loginPassword').value);document.getElementById('loginPassword').value='';await loadAfterLogin()}
  catch(err){document.getElementById('authError').textContent=err.message||'로그인에 실패했습니다.';}
  finally{button.disabled=false;}
}
function rememberDraft(){try{sessionStorage.setItem(draftKey(),JSON.stringify({revision:cloudRevision,state:JSON.parse(pendingJSON)}))}catch(_){status('임시 저장 공간이 부족합니다. 화면을 닫기 전 엑셀로 보관해 주세요.',true)}}
function queueSave(){if(!cloudId){status('서버 연결이 없어 저장할 수 없습니다.',true);return}pendingJSON=JSON.stringify(data);rememberDraft();if(conflicted){status('서버와 충돌했습니다. 현재 화면을 엑셀로 보관한 뒤 서버 데이터를 다시 불러와 주세요.',true);return}status('서버에 저장 중입니다…');flushSave()}
async function flushSave(){
  if(saveInFlight||conflicted||!pendingJSON)return;saveInFlight=true;
  const sending=pendingJSON,baseRevision=cloudRevision;
  try{
    const revision=await GonjiCloud.saveHousehold(cloudId,baseRevision,JSON.parse(sending));cloudRevision=revision;
    if(pendingJSON===sending)pendingJSON=null;
    if(pendingJSON){rememberDraft();status('서버에 저장 중입니다…')}
    else{try{sessionStorage.removeItem(draftKey())}catch(_){}status('공동 가계부에 연결됨 · 저장 완료')}
  }catch(e){
    if(e.conflict){conflicted=true;status('다른 기기에서 먼저 저장했습니다. 현재 화면을 엑셀로 보관한 뒤 서버 데이터를 다시 불러와 주세요.',true)}
    else status('서버 저장이 완료되지 않았습니다. 연결을 확인해 주세요. 화면을 닫기 전 엑셀로 보관할 수 있습니다.',true);
  }finally{saveInFlight=false}
  if(pendingJSON&&!conflicted&&cloudRevision!==baseRevision)flushSave();
}
async function reloadCloud(){
  if(saveInFlight){alert('저장 처리가 끝난 뒤 다시 시도해 주세요.');return}
  if(pendingJSON&&!confirm('저장되지 않은 현재 화면의 변경사항이 사라집니다. 엑셀로 보관했는지 확인한 뒤 서버 데이터를 불러올까요?'))return;
  try{const row=await GonjiCloud.getHousehold();const next=normalizeState(row.state);if(row.id!==cloudId)throw new Error('가계부가 변경되었습니다.');data=next;cloudRevision=Number(row.revision);pendingJSON=null;conflicted=false;try{sessionStorage.removeItem(draftKey())}catch(_){}render();status('서버 데이터를 불러왔습니다.');}
  catch(_){status('서버 데이터를 불러오지 못했습니다. 기존 화면 내용은 유지됩니다.',true)}
}
async function signOut(){if(saveInFlight||pendingJSON){alert('아직 저장되지 않은 내용이 있습니다. 먼저 저장을 확인하거나 엑셀로 보관하고 서버 데이터를 다시 불러와 주세요.');return}try{await GonjiCloud.logout()}finally{cloudId=null;cloudRevision=null;data=normalizeState({assetGoal:0,goal:0,savings:[],assets:[],transactions:[],budgets:{생활비:0,고정비:0,기타:0},snapshots:[],accounts:[],accountAdjustments:{},attachments:[]});document.getElementById('app').innerHTML='';showSignedOut('로그아웃했습니다.')}}
function downloadFile(blob,name){
  if(window.GonjiNativeDownload?.postMessage){
    if(blob.size>10*1024*1024){alert('파일이 10MB를 초과해 앱에서 저장할 수 없습니다. 웹 브라우저에서 다운로드해 주세요.');return}
    const reader=new FileReader();reader.onload=()=>{try{const result=String(reader.result),comma=result.indexOf(',');if(comma<0)throw new Error();window.GonjiNativeDownload.postMessage(JSON.stringify({name,type:blob.type,base64:result.slice(comma+1)}))}catch(_){alert('파일을 저장하지 못했습니다.')}};reader.onerror=()=>alert('파일을 읽지 못했습니다.');reader.readAsDataURL(blob);return;
  }
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportRestoreBackup(){
  const backup={format:'gonji-legacy-v1',data:{...data,attachments:[]},note:'이미지 파일과 이미지 연결 정보는 이 백업에 포함되지 않습니다.'};
  downloadFile(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}),'곤지부부_복원백업.json');
}
async function importLegacy(input){
  const file=input.files?.[0];input.value='';if(!file)return;
  if(pendingJSON||saveInFlight||conflicted){alert('먼저 가계부의 저장을 완료해 주세요.');return}
  if(data.savings.length||data.transactions.length||data.assets.length||data.accounts.length||data.snapshots.length||(data.boardMenus||[]).length||(data.boardPosts||[]).length||(data.calendarEvents||[]).length||Object.values(data.budgets).some(x=>x!==0)||data.goal||data.assetGoal){alert('데이터가 있는 가계부에는 덮어쓰지 않습니다. 별도의 빈 가계부에서만 가져올 수 있습니다.');return}
  if(file.size>5*1024*1024){alert('가져올 파일이 너무 큽니다.');return}
  try{
    const parsed=JSON.parse(await file.text());if(parsed.format!=='gonji-legacy-v1'||!parsed.data)throw new Error('이전 시안에서 내보낸 JSON 파일이 아닙니다.');
    const imported=normalizeState({...parsed.data,attachments:[]});
    if(!confirm(`저축 ${imported.savings.length}건, 수입·지출 ${imported.transactions.length}건, 재산 ${imported.assets.length}건을 빈 가계부에 가져올까요? 예시 데이터가 없는지 확인해 주세요.`))return;
    data=imported;queueSave();render();
  }catch(e){alert(e.message||'가져올 파일을 확인해 주세요.')}
}
window.addEventListener('beforeunload',e=>{if(pendingJSON||saveInFlight){e.preventDefault();e.returnValue='';}});
setInterval(async()=>{
  if(!cloudId||polling||saveInFlight||conflicted)return;
  if(pendingJSON){flushSave();return}
  if(document.hidden||document.activeElement?.closest?.('form')||document.querySelector('details[open]')||edit)return;
  polling=true;const id=cloudId,revision=cloudRevision;
  try{const row=await GonjiCloud.getHousehold();if(id===cloudId&&!pendingJSON&&!saveInFlight&&revision===cloudRevision&&Number(row.revision)>revision){data=normalizeState(row.state);cloudRevision=Number(row.revision);render();status('다른 기기에서 변경한 내용을 반영했습니다.')}}catch(_){}finally{polling=false}
},15000);

function attachmentControls(id){
  if(!/^[a-zA-Z0-9-]+$/.test(id))return '';
  const items=(data.attachments||[]).filter(x=>x.recordId===id);
  return `<span class="attachment-controls" aria-label="이미지 첨부 관리"><input id="img-${id}" type="file" accept="image/png,image/jpeg,image/webp" style="display:none" onchange="attachImage('${id}',this)"><button class="tiny" aria-label="캡처 첨부" title="캡처 첨부" onclick="document.getElementById('img-${id}').click()">📎 첨부</button>${items.map((x,i)=>`<span class="attachment-image-actions"><button class="tiny" aria-label="이미지 ${i+1} 보기" title="이미지 ${i+1} 보기" onclick="openAttachment('${id}',${i})">사진 ${i+1}</button><button class="tiny" aria-label="이미지 ${i+1} 삭제" title="이미지 ${i+1} 삭제" onclick="removeAttachment('${id}',${i})">×</button></span>`).join('')}</span>`;
}
function recordExists(id){return ['savings','transactions','assets','snapshots','boardPosts'].some(kind=>(data[kind]||[]).some(x=>x.id===id))||Object.values(data.accountDetails||{}).some(x=>x?.id===id)}
function accountAttachmentControls(index){return `<span class="attachment-controls"><input id="account-img-${index}" type="file" accept="image/png,image/jpeg,image/webp" style="display:none" onchange="attachAccountImage(${index},this)"><button class="tiny" aria-label="캡처 첨부" title="캡처 첨부" onclick="document.getElementById('account-img-${index}').click()">📎 첨부</button></span>`}
async function attachAccountImage(index,input){
  const file=input.files?.[0];input.value='';if(!file)return;
  if(!validEntryImage(file))return alert('PNG, JPG, WEBP 이미지만 20MB 이하로 첨부할 수 있습니다.');
  if(pendingJSON||conflicted||saveInFlight)return alert('가계부 저장이 완료된 뒤 첨부해 주세요.');
  const name=data.accounts[index];if(!name)return alert('통장을 확인해 주세요.');
  data.accountDetails=data.accountDetails||{};
  const info=data.accountDetails[name]||{};info.id=info.id||crypto.randomUUID();data.accountDetails[name]=info;
  persist();render();await attachAfterRecordSaved(info.id,file);
}
function snapshotAttachmentControls(snapshot){
  if(snapshot.id)return attachmentControls(snapshot.id);
  if(!/^\d{4}-\d{2}$/.test(snapshot.month))return '';
  return `<span class="attachment-controls"><input id="snapshot-img-${snapshot.month}" type="file" accept="image/png,image/jpeg,image/webp" style="display:none" onchange="attachSnapshotImage('${snapshot.month}',this)"><button class="tiny" aria-label="캡처 첨부" title="캡처 첨부" onclick="document.getElementById('snapshot-img-${snapshot.month}').click()">📎 첨부</button></span>`;
}
async function attachSnapshotImage(month,input){
  const file=input.files?.[0];input.value='';if(!file)return;
  if(!validEntryImage(file))return alert('PNG, JPG, WEBP 이미지만 20MB 이하로 첨부할 수 있습니다.');
  if(pendingJSON||conflicted||saveInFlight)return alert('가계부 저장이 완료된 뒤 첨부해 주세요.');
  const snapshot=data.snapshots.find(x=>x.month===month);if(!snapshot)return alert('월별 재산 기록을 확인해 주세요.');
  snapshot.id=snapshot.id||crypto.randomUUID();persist();render();await attachAfterRecordSaved(snapshot.id,file);
}
function imageInput(){return '<label>이미지 첨부 (선택) · 약 100KB로 자동 압축 (화질 저하 가능)</label><input name="entryImage" type="file" accept="image/png,image/jpeg,image/webp">'}
function selectedEntryImage(event){return event?.target?.querySelector?.('input[name="entryImage"]')?.files?.[0]||null}
function validEntryImage(file){return !file||(['image/png','image/jpeg','image/webp'].includes(file.type)&&file.size>0&&file.size<=20*1024*1024)}
async function compressEntryImage(file){
  const target=100*1024;
  if(file.size<=target)return file;
  let source=null,url=null;
  try{
    if(typeof createImageBitmap==='function')source=await createImageBitmap(file);
    else {url=URL.createObjectURL(file);source=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('이미지를 열 수 없습니다.'));image.src=url})}
    const width=source.width,height=source.height;if(!width||!height)throw new Error('이미지 크기를 확인할 수 없습니다.');
    let scale=Math.min(1,1600/Math.max(width,height)),best=null;
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw new Error('이미지 압축을 지원하지 않는 기기입니다.');
    for(let attempt=0;attempt<6;attempt++){
      canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));ctx.drawImage(source,0,0,canvas.width,canvas.height);
      for(const quality of [0.82,0.68,0.54,0.42]){
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
        if(!blob||blob.type!=='image/webp')throw new Error('이 기기는 WebP 이미지 압축을 지원하지 않습니다.');
        if(!best||blob.size<best.size)best=blob;
        if(blob.size<=target)return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.webp',{type:'image/webp',lastModified:Date.now()});
      }
      if(Math.max(canvas.width,canvas.height)<=640)break;
      scale*=0.8;
    }
    if(!best||best.size>=file.size){if(!confirm('100KB로 압축하지 못했습니다. 원본 크기로 업로드할까요?'))throw new Error('이미지 업로드를 취소했습니다.');return file}
    if(!confirm(`압축한 이미지가 약 ${Math.ceil(best.size/1024)}KB입니다. 이 크기로 업로드할까요?`))throw new Error('이미지 업로드를 취소했습니다.');
    return new File([best],file.name.replace(/\.[^.]+$/,'')+'.webp',{type:'image/webp',lastModified:Date.now()});
  }finally{if(source?.close)source.close();if(url)URL.revokeObjectURL(url)}
}
async function attachAfterRecordSaved(id,file){
  if(!file)return;
  try{
    const end=Date.now()+30000;
    while((pendingJSON||saveInFlight)&&!conflicted&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,150));
    if(pendingJSON||saveInFlight||conflicted||!recordExists(id))throw new Error('내역 저장이 완료되지 않아 이미지를 첨부하지 못했습니다. 저장 상태를 확인한 뒤 내역에서 다시 첨부해 주세요.');
    await attachFileToRecord(id,file);
  }catch(e){status('이미지를 첨부하지 못했습니다.',true);alert(e.message||'이미지를 첨부하지 못했습니다. 내역에서 다시 첨부해 주세요.')}
}
async function attachFileToRecord(id,file){
  if(!validEntryImage(file))throw new Error('PNG, JPG, WEBP 이미지만 20MB 이하로 첨부할 수 있습니다.');
  status('이미지를 압축 중입니다…');
  const compressed=await compressEntryImage(file);
  status('이미지를 업로드 중입니다…');
  const item=await GonjiCloud.uploadImage(cloudId,id,compressed);
  if(!recordExists(id))throw new Error('해당 내역이 더 이상 없습니다.');
  data.attachments.push({...item,recordId:id,uploadedAt:new Date().toISOString()});queueSave();render();
}
async function attachImage(id,input){
  let file=input.files?.[0];input.value='';if(!file)return;
  if(pendingJSON||conflicted||saveInFlight){alert('가계부 저장이 완료된 뒤 첨부해 주세요.');return}
  try{await attachFileToRecord(id,file)}
  catch(e){status('이미지를 저장하지 못했습니다. 연결 및 파일 크기를 확인해 주세요.',true);alert(e.message||'이미지 업로드 오류');}
}
async function openAttachment(id,index){
  let item=(data.attachments||[]).filter(x=>x.recordId===id)[index];if(!item)return;
  try{
    let url=await GonjiCloud.signedImage(item.path),dialog=document.createElement('dialog'),image=document.createElement('img'),close=document.createElement('button');
    dialog.style.cssText='max-width:95vw;max-height:90vh;border:0;border-radius:16px;padding:15px;box-shadow:0 8px 35px #0005';
    image.src=url;image.alt='첨부 이미지';image.style.cssText='display:block;max-width:85vw;max-height:75vh;object-fit:contain';
    close.type='button';close.textContent='닫기';close.className='action secondary';close.style.marginTop='12px';close.onclick=()=>dialog.close();dialog.onclose=()=>{if(url.startsWith('blob:'))URL.revokeObjectURL(url);dialog.remove()};
    dialog.append(image,close);document.body.appendChild(dialog);dialog.showModal();
  }catch(_){alert('이미지를 불러오지 못했습니다.')}
}
async function removeAttachment(id,index){
  let item=(data.attachments||[]).filter(x=>x.recordId===id)[index];if(!item)return;
  if(pendingJSON||conflicted||saveInFlight){alert('가계부 저장이 완료된 뒤 삭제해 주세요.');return}
  if(!confirm(item.path.includes('/drive/')?'이 이미지를 삭제하고 Google Drive 휴지통으로 이동할까요?':'이 이미지를 영구 삭제할까요?'))return;
  if(item.path.includes('/drive/')){
    // Persist removal with the current revision before trashing the Drive file.
    // Other edits during the save are queued and never overwritten.
    data.attachments=data.attachments.filter(x=>x.path!==item.path);
    const snapshot=JSON.stringify(data),baseRevision=cloudRevision;saveInFlight=true;status('서버에 저장 중입니다…');render();
    try{
      cloudRevision=await GonjiCloud.saveHousehold(cloudId,baseRevision,JSON.parse(snapshot));
      saveInFlight=false;
      if(pendingJSON){rememberDraft();flushSave()}else status('공동 가계부에 연결됨 · 저장 완료');
      try{await GonjiCloud.deleteImage(item.path)}catch(_){alert('가계부에서 연결은 삭제했지만 Drive 파일은 남아 있습니다. Drive 폴더에서 정리해 주세요.')}
    }catch(e){
      saveInFlight=false;pendingJSON=JSON.stringify(data);rememberDraft();if(e.conflict)conflicted=true;
      status('변경 내용을 저장하지 못했습니다. Drive 원본은 보존했습니다.',true);
    }
    return;
  }
  try{status('이미지를 삭제 중입니다…');await GonjiCloud.deleteImage(item.path);data.attachments=data.attachments.filter(x=>x.path!==item.path);queueSave();render()}
  catch(_){status('이미지를 삭제하지 못했습니다.',true);alert('이미지 삭제에 실패했습니다.');}
}
