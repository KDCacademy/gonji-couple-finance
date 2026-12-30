const fs=require('fs'),vm=require('vm'),assert=require('assert');
let store={},calls=[],failFirst=true;
const response=(status,value)=>({status,ok:status>=200&&status<300,text:async()=>value===null?'':JSON.stringify(value)});
const fetch=async(url,options)=>{
  calls.push({url,options});
  if(url.includes('grant_type=password'))return response(200,{access_token:'access1',refresh_token:'refresh1',user:{id:'user-one'}});
  if(url.includes('grant_type=refresh_token'))return response(200,{access_token:'access2',refresh_token:'refresh2',user:{id:'user-one'}});
  if(url.includes('household_members')){if(failFirst){failFirst=false;return response(401,{message:'expired'})}return response(200,[{household_id:'home-one'}])}
  if(url.includes('/households?'))return response(200,[{id:'home-one',state:{},revision:3}]);
  if(url.includes('/rpc/save_household_state'))return response(200,4);
  if(url.includes('/auth/v1/logout'))return response(204,null);
  return response(404,{message:'unexpected'});
};
const context={window:{GONJI_CONFIG:{supabaseUrl:'https://test-project.supabase.co',supabasePublishableKey:'sb_publishable_example'}},sessionStorage:{getItem:k=>store[k]||null,setItem:(k,v)=>{store[k]=v},removeItem:k=>delete store[k]},fetch,crypto:{randomUUID:()=> 'uuid'},console};
vm.createContext(context);vm.runInContext(fs.readFileSync(require('path').join(__dirname,'../cloud.js'),'utf8'),context);
const client=context.window.GonjiCloud;
(async()=>{
  assert(client.configured);await client.login('one@example.test','test-password');assert(client.hasSession());
  let row=await client.getHousehold();assert.equal(row.revision,3);assert(calls.some(x=>x.url.includes('grant_type=refresh_token')));
  assert.equal(await client.saveHousehold('home-one',3,{test:1}),4);
  const headers=calls.find(x=>x.url.includes('/rpc/save_')).options.headers;assert.equal(headers.Authorization,'Bearer access2');assert.equal(headers.apikey,'sb_publishable_example');
  await assert.rejects(client.uploadImage('home-one','record',{type:'text/plain',size:1}));
  await client.logout();assert(!client.hasSession());assert(!store['gonji-supabase-session']);
  console.log('PASS: login, token refresh, membership lookup, save and logout');
})().catch(e=>{console.error(e);process.exitCode=1});
