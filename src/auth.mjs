const url='https://gxwyupwszbtbcgaagypf.supabase.co';
const key='sb_publishable_-030BqtHa8I8y3MsO2OVdw_hi4A-BaV';
let session=null;
try{session=JSON.parse(sessionStorage.getItem('fg-auth')||'null')}catch{}
function save(value){session=value;if(value)sessionStorage.setItem('fg-auth',JSON.stringify(value));else sessionStorage.removeItem('fg-auth');}
async function request(path,body,token){
 const r=await fetch(url+path,{method:'POST',headers:{apikey:key,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
 const data=await r.json().catch(()=>null);
 if(!r.ok)throw Error(data?.msg||data?.message||data?.error_description||'Request failed');
 return data;
}
export async function register(email,password){return request('/auth/v1/signup',{email,password});}
export async function login(email,password){const s=await request('/auth/v1/token?grant_type=password',{email,password});save(s);return s.user;}
export async function logout(){try{if(session)await request('/auth/v1/logout',{},session.access_token);}finally{save(null);}}
export async function token(){if(!session)throw Error('Sign in first');if(session.expires_at<=Date.now()/1000+60){try{save(await request('/auth/v1/token?grant_type=refresh_token',{refresh_token:session.refresh_token}));}catch(e){save(null);throw e;}}return session.access_token;}
export function signedIn(){return Boolean(session);}
export async function rpc(name,args){return request('/rest/v1/rpc/'+name,args,await token());}

export async function readTable(table,query=''){
 const r=await fetch(url+'/rest/v1/'+table+'?'+query,{headers:{apikey:key,Authorization:'Bearer '+await token()}});const data=await r.json();if(!r.ok)throw Error(data.message||'Unable to load data');return data;
}
export async function saveRow(table,row){const r=await fetch(url+'/rest/v1/'+table,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+await token(),'Content-Type':'application/json',Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify(row)});const data=await r.json();if(!r.ok)throw Error(data.message||'Unable to save data');return data;}
