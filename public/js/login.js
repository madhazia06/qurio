"use strict";
const $=s=>document.querySelector(s);
const next=(()=>{
  const n=new URLSearchParams(location.search).get("next")||"/";
  return /^\/(?!\/)[^\\]*$/.test(n)&&!n.startsWith("/login")?n:"/";
})();
const go=()=>location.replace(next);
const show=m=>{const e=$("#err");e.textContent=m;e.hidden=!m};

/* already signed in? go straight to the app */
fetch("/api/auth/me",{cache:"no-store"}).then(r=>{if(r.ok)go()}).catch(()=>{});

/* test accounts are listed only when the server was started in development */
fetch("/api/auth/config",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(c=>{
  if(!c||!c.testAccounts||!c.testAccounts.length)return;
  $("#test").hidden=false;
  c.testAccounts.forEach(t=>{
    const b=document.createElement("button");b.type="button";b.textContent=t.displayName;
    b.setAttribute("aria-label","Use test account "+t.displayName);
    b.onclick=()=>{$("#u").value=t.username;$("#p").value=t.password;show("");$("#go").focus()};
    $("#chips").append(b);
  });
}).catch(()=>{});

$("#showpw").onclick=function(){
  const p=$("#p"),on=p.type==="password";
  p.type=on?"text":"password";this.textContent=on?"Hide":"Show";this.setAttribute("aria-pressed",String(on));this.setAttribute("aria-label",on?"Hide password":"Show password");
};

$("#lf").onsubmit=async e=>{
  e.preventDefault();show("");
  const username=$("#u").value.trim(),password=$("#p").value;
  if(!username||!password){show("Enter your username and password.");(username?$("#p"):$("#u")).focus();return}
  const b=$("#go");b.disabled=true;b.textContent="Signing in…";
  try{
    const r=await fetch("/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username,password})});
    if(r.ok){go();return}
    let msg="Could not sign in. Try again.";
    try{const j=await r.json();if(j&&j.error&&j.error.message)msg=j.error.message}catch(_){}
    show(msg);$("#p").select();
  }catch(_){show("Could not reach the server. Check your connection and try again.")}
  b.disabled=false;b.textContent="Sign in";
};
$("#u").focus();
