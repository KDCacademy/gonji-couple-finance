/* Supabase REST client. The publishable key is public; the member's JWT and RLS authorize every request. */
(() => {
  const conf = window.GONJI_CONFIG || {};
  const base = String(conf.supabaseUrl || '').replace(/\/$/, '');
  const key = String(conf.supabasePublishableKey || '');
  const sessionKey = 'gonji-supabase-session';
  let session = null, refreshInFlight = null;
  try { session = JSON.parse(sessionStorage.getItem(sessionKey) || 'null'); } catch (_) {}
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(base) && /^(sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_.-]+)$/.test(key);
  function headers(token) { return { apikey:key, Authorization:'Bearer '+(token || key), 'Content-Type':'application/json' }; }
  function setSession(value) { session=value; if(value) sessionStorage.setItem(sessionKey,JSON.stringify(value)); else sessionStorage.removeItem(sessionKey); }
  async function jsonResponse(res) {
    const body=await res.text(); let parsed=null;
    try { parsed=body?JSON.parse(body):null; } catch (_) { parsed=null; }
    if(!res.ok) { const error=new Error(parsed?.msg||parsed?.message||parsed?.error_description||'요청을 처리하지 못했습니다.'); error.status=res.status; throw error; }
    return parsed;
  }
  async function login(email,password) {
    if(!configured) throw new Error('관리자가 Supabase 주소와 공개 키를 설정해야 합니다.');
    const body=await jsonResponse(await fetch(base+'/auth/v1/token?grant_type=password',{method:'POST',headers:headers(),body:JSON.stringify({email,password})}));
    if(!body?.access_token||!body?.refresh_token||!body?.user?.id) throw new Error('로그인 응답을 확인할 수 없습니다.');
    setSession(body); return body.user;
  }
  async function refresh() {
    if(!session?.refresh_token) throw new Error('로그인이 필요합니다.');
    if(!refreshInFlight) refreshInFlight=(async()=>{
      let res=await fetch(base+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:headers(),body:JSON.stringify({refresh_token:session.refresh_token})});
      let body=await jsonResponse(res); if(!body?.access_token||!body?.refresh_token) throw new Error('로그인을 다시 해 주세요.'); setSession(body); return body;
    })().finally(()=>{refreshInFlight=null});
    return refreshInFlight;
  }
  async function request(path,opts={},retry=true) {
    if(!session?.access_token) throw new Error('로그인이 필요합니다.');
    const res=await fetch(base+path,{...opts,headers:{...headers(session.access_token),...(opts.headers||{})}});
    if(res.status===401&&retry) { await refresh(); return request(path,opts,false); }
    return res;
  }
  async function getHousehold() {
    let id=session?.user?.id; if(!id) throw new Error('로그인이 필요합니다.');
    const membership=await jsonResponse(await request('/rest/v1/household_members?select=household_id&user_id=eq.'+encodeURIComponent(id)));
    if(!Array.isArray(membership)||membership.length!==1) throw new Error('이 계정에 연결된 가계부가 없습니다. 관리자에게 계정 등록을 요청해 주세요.');
    let householdId=membership[0].household_id;
    const rows=await jsonResponse(await request('/rest/v1/households?select=id,state,revision&id=eq.'+encodeURIComponent(householdId)));
    if(!Array.isArray(rows)||rows.length!==1) throw new Error('가계부에 접근할 수 없습니다. 권한 설정을 확인해 주세요.');
    return rows[0];
  }
  async function saveHousehold(id,revision,state) {
    const result=await jsonResponse(await request('/rest/v1/rpc/save_household_state',{method:'POST',body:JSON.stringify({p_household_id:id,p_expected_revision:revision,p_state:state})}));
    if(result===null) { const e=new Error('다른 기기에서 데이터가 변경되었습니다.'); e.conflict=true; throw e; }
    const n=Number(result); if(!Number.isSafeInteger(n)||n<=revision) throw new Error('저장 결과를 확인할 수 없습니다.'); return n;
  }
  async function getAuditLog(id,beforeId=null) {
    const rows=await jsonResponse(await request('/rest/v1/rpc/read_household_audit',{method:'POST',body:JSON.stringify({p_household_id:id,p_before_id:beforeId,p_limit:100})}));
    if(!Array.isArray(rows))throw new Error('로그를 불러오지 못했습니다.');return rows;
  }
  async function uploadDriveImage(householdId,recordId,file) {
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>20*1024*1024) throw new Error('PNG, JPG, WEBP 이미지만 20MB 이하로 첨부할 수 있습니다.');
    const result=await jsonResponse(await request('/functions/v1/google-drive-images?record='+encodeURIComponent(recordId),{method:'POST',headers:{'Content-Type':file.type},body:file}));
    if(!result||!result.path?.startsWith(householdId+'/drive/')||result.recordId!==recordId||result.size!==file.size)throw new Error('업로드된 이미지를 확인하지 못했습니다.');
    return {path:result.path,name:file.name,type:file.type,size:file.size};
  }
  async function uploadImage(householdId,recordId,file) {
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>20*1024*1024) throw new Error('PNG, JPG, WEBP 이미지만 20MB 이하로 첨부할 수 있습니다.');
    const ext=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg';
    const path=householdId+'/'+recordId+'/'+crypto.randomUUID()+'.'+ext;
    const res=await request('/storage/v1/object/household-images/'+path,{method:'POST',headers:{'Content-Type':file.type,'x-upsert':'false'},body:file});
    await jsonResponse(res); return {path,name:file.name,type:file.type,size:file.size};
  }
  async function signedImage(path) {
    if(path.includes('/drive/')){
      const id=path.split('/').at(-1);if(!/^[A-Za-z0-9_-]{10,200}$/.test(id))throw new Error('이미지 정보를 확인해 주세요.');
      const res=await request('/functions/v1/google-drive-images?id='+encodeURIComponent(id));
      if(!res.ok)throw new Error('Drive 이미지를 불러오지 못했습니다.');
      const blob=await res.blob();if(!['image/png','image/jpeg','image/webp'].includes(blob.type)||blob.size>20*1024*1024)throw new Error('이미지 형식을 확인해 주세요.');
      return URL.createObjectURL(blob);
    }
    const result=await jsonResponse(await request('/storage/v1/object/sign/household-images/'+path,{method:'POST',body:JSON.stringify({expiresIn:60})}));
    if(!result?.signedURL) throw new Error('이미지 주소를 만들 수 없습니다.');
    return base+'/storage/v1'+result.signedURL;
  }
  async function deleteImage(path) {
    if(path.includes('/drive/')){const id=path.split('/').at(-1);if(!/^[A-Za-z0-9_-]{10,200}$/.test(id))throw new Error('이미지 정보를 확인해 주세요.');await jsonResponse(await request('/functions/v1/google-drive-images?action=trash',{method:'POST',body:JSON.stringify({id})}));return}
    await jsonResponse(await request('/storage/v1/object/household-images',{method:'DELETE',body:JSON.stringify({prefixes:[path]})}));
  }
  async function driveAuthorizationUrl(){
    const result=await jsonResponse(await request('/functions/v1/google-drive-callback',{method:'POST',body:'{}'}));
    let url;try{url=new URL(result.url)}catch(_){throw new Error('Google 연결 주소를 확인할 수 없습니다.')}
    if(url.protocol!=='https:'||url.hostname!=='accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth')throw new Error('Google 연결 주소를 확인할 수 없습니다.');
    return url.href;
  }
  async function driveConnectionStatus(){return jsonResponse(await request('/functions/v1/google-drive-images?check=1'))}
  async function drivePrepareFolder(){return jsonResponse(await request('/functions/v1/google-drive-images?action=prepare-folder',{method:'POST',body:'{}'}))}
  async function logout(){try{if(session?.access_token)await request('/auth/v1/logout',{method:'POST'});}finally{setSession(null)}}
  window.GonjiCloud={configured,login,getHousehold,saveHousehold,getAuditLog,uploadImage:uploadDriveImage,uploadDriveImage,signedImage,deleteImage,driveAuthorizationUrl,driveConnectionStatus,drivePrepareFolder,logout,hasSession:()=>!!session?.access_token,userId:()=>session?.user?.id||null,userLabel:()=>session?.user?.email||session?.user?.id||'사용자'};
})();
