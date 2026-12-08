import {register,login,logout,signedIn,rpc} from './auth.mjs';
function account(){
 app.innerHTML='<section><h2>Account</h2><form id="auth"><label>Email <input name="email" type="email" required autocomplete="email"></label><label>Password <input name="password" type="password" minlength="8" required></label><button value="login">Sign in</button> <button value="register">Register</button></form><button id="logout">Sign out</button><form id="group"><label>Family name <input name="family" required></label><button>Create family</button></form><form id="join"><label>Invitation code <input name="invite" required></label><button>Join family</button></form><p role="status"></p></section>';
 const msg=app.querySelector('[role=status]'),auth=app.querySelector('#auth'),out=app.querySelector('#logout'),group=app.querySelector('#group'),join=app.querySelector('#join');
 auth.hidden=signedIn();out.hidden=group.hidden=join.hidden=!signedIn();
 auth.onsubmit=async e=>{e.preventDefault();try{if(e.submitter.value==='register'){await register(auth.email.value,auth.password.value);msg.textContent='Registration submitted. Check your email, then sign in.';}else{await login(auth.email.value,auth.password.value);account();}}catch(err){msg.textContent=err.message;}};
 out.onclick=async()=>{try{await logout();account();}catch(err){account();}};
 group.onsubmit=async e=>{e.preventDefault();try{const id=await rpc('create_family_group',{p_name:group.family.value});msg.textContent='Family created. Group ID: '+id;}catch(err){msg.textContent=err.message;}};
 join.onsubmit=async e=>{e.preventDefault();try{await rpc('join_family_group',{p_token:join.invite.value});msg.textContent='Family joined.';}catch(err){msg.textContent=err.message;}};
}
import {rankDates,statuses} from './scheduling.mjs';
const app=document.querySelector('#app');
let schedule=JSON.parse(localStorage.getItem('fg-schedule')||'null');
const today=new Date().toLocaleDateString('sv-SE');
function show(page){
 if(page==='account'){account();return;}
 if(page==='home'){app.innerHTML='<section><h2>Upcoming events</h2><p>No shared events yet.</p><p>Set your work rotation to try the date planner.</p></section>';return;}
 if(page==='schedule'){
 app.innerHTML='<section><h2>My work rotation</h2><form><label>First day <input name="anchor" type="date" required></label><label>Repeating days (comma separated)<input name="rotation" required placeholder="unavailable,available,tentative,available"></label><p>Use available, unavailable, tentative or unknown.</p><button>Save schedule</button><p role="status"></p></form></section>';
 const f=app.querySelector('form');f.anchor.value=schedule?.anchor||today;f.rotation.value=schedule?.rotation?.join(',')||'unavailable,available,tentative,available';
 f.onsubmit=e=>{e.preventDefault();const rotation=f.rotation.value.split(',').map(s=>s.trim());if(!rotation.every(s=>statuses.includes(s))){f.querySelector('[role=status]').textContent='Invalid status';return;}schedule={anchor:f.anchor.value,rotation,overrides:schedule?.overrides||{}};localStorage.setItem('fg-schedule',JSON.stringify(schedule));f.querySelector('[role=status]').textContent='Saved on this device';};return;
 }
 app.innerHTML='<section><h2>Find available dates</h2><form><label>From <input type="date" name="start" required></label><label>To <input type="date" name="end" required></label><button>Find dates</button></form><ol></ol></section>';
 const f=app.querySelector('form');f.start.value=today;f.end.value=today;f.onsubmit=e=>{e.preventDefault();const list=app.querySelector('ol');list.replaceChildren();try{for(const d of rankDates(f.start.value,f.end.value,[{id:'me',required:true,schedule}])){const li=document.createElement('li');li.textContent=d.date+' — '+d.attendees[0].status;list.append(li);}}catch(err){list.textContent=err.message;}};
}
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>show(b.dataset.page));show('home');
