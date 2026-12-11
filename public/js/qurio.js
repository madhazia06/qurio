"use strict";
/* ---------- storage: per-user on this device, mirrored to the signed-in account ---------- */
const mem={};
let UID="guest",ME=null;
const kk=k=>"qurio."+UID+"."+k;
const store={
  get(k,d){try{const v=localStorage.getItem(kk(k));return v?JSON.parse(v):(kk(k) in mem?mem[kk(k)]:d)}catch(e){return kk(k) in mem?mem[kk(k)]:d}},
  set(k,v){mem[kk(k)]=v;try{localStorage.setItem(kk(k),JSON.stringify(v))}catch(e){}}
};
let notebooks=[],recent=[],saved={};
const uid=()=>Math.random().toString(36).slice(2,9);
const syncOn=()=>!!ME&&store.get("sync",true)!==false;
let pushT=null,syncMsg="";
function setSync(t){syncMsg=t;const el=document.getElementById("syncmsg");if(el)el.textContent=t}
function pack(){
  return {
    nb:notebooks.slice(0,200).map(n=>Object.assign({},n,{title:String(n.title||"Untitled").slice(0,80),entries:(n.entries||[]).slice(0,300).map(e=>Object.assign({},e,{text:String(e.text||"").slice(0,20000)}))})),
    recent:recent.slice(0,40),saved,consent:store.get("consent",false)===true
  };
}
async function pushNow(keep){
  if(!syncOn())return;
  clearTimeout(pushT);pushT=null;
  const body=JSON.stringify({data:pack()});
  setSync("Saving…");
  try{
    const r=await fetch("/api/me/data",{method:"PUT",headers:{"content-type":"application/json"},body,keepalive:!!keep&&body.length<60000});
    if(r.status===401){setSync("Signed out");location.replace("/login.html");return}
    if(!r.ok)throw new Error(String(r.status));
    const j=await r.json();store.set("synced",j.updatedAt);store.set("dirty",false);setSync("Synced to your account");
  }catch(e){setSync("Offline. Saved on this device and will sync later.")}
}
function schedulePush(){if(!syncOn())return;store.set("dirty",true);clearTimeout(pushT);pushT=setTimeout(pushNow,900)}
const saveNB=()=>{store.set("nb",notebooks);schedulePush()};
const saveRecent=()=>{store.set("recent",recent.slice(0,40));schedulePush()};
const saveSaved=()=>{store.set("saved",saved);schedulePush()};
function setConsent(v){store.set("consent",v);schedulePush()}
function adoptRemote(d){
  notebooks=Array.isArray(d.nb)?d.nb:[];recent=Array.isArray(d.recent)?d.recent:[];saved=d.saved&&typeof d.saved==="object"?d.saved:{};
  if(typeof d.consent==="boolean")store.set("consent",d.consent);
  store.set("nb",notebooks);store.set("recent",recent);store.set("saved",saved);
}
/* notebooks written before accounts existed are moved into the first account that signs in, once */
function importLegacy(){
  try{
    if(localStorage.getItem("qurio.legacyClaimed"))return;
    const nb=JSON.parse(localStorage.getItem("qurio.nb")||"[]"),rc=JSON.parse(localStorage.getItem("qurio.recent")||"[]");
    if(!notebooks.length&&Array.isArray(nb)&&nb.length){
      notebooks=nb;recent=Array.isArray(rc)?rc:[];store.set("nb",notebooks);store.set("recent",recent);
      localStorage.setItem("qurio.legacyClaimed",UID);setTimeout(()=>toast("Moved your earlier notebooks into your account"),1200);
    }
  }catch(e){}
}
async function syncIn(){
  if(!syncOn())return;
  try{
    const r=await fetch("/api/me/data",{cache:"no-store"});
    if(r.status===401){location.replace("/login.html");return}
    if(!r.ok)throw new Error(String(r.status));
    const j=await r.json();
    const dirty=store.get("dirty",false)===true,hasLocal=notebooks.length||recent.length||Object.keys(saved).length;
    if(j.data){
      if(dirty){await pushNow()}                                   // this device has newer unsynced changes
      else if(!hasLocal||j.updatedAt!==store.get("synced",null)){adoptRemote(j.data);store.set("synced",j.updatedAt);setSync("Synced to your account")}
      else setSync("Synced to your account");
    }else{
      importLegacy();
      if(notebooks.length||recent.length||Object.keys(saved).length||store.get("consent",false)===true)await pushNow();else setSync("Synced to your account");
    }
  }catch(e){setSync("Offline. Saved on this device and will sync later.")}
}
let started=false;
async function boot(){
  try{
    const r=await fetch("/api/auth/me",{cache:"no-store"});
    if(r.status===401){location.replace("/login.html");return}
    if(r.ok){ME=(await r.json()).user;UID=ME.id}
  }catch(e){/* offline or no server: carry on as a guest, local only */}
  notebooks=store.get("nb",[]);recent=store.get("recent",[]);saved=store.get("saved",{});
  await syncIn();
  startApp();
}
const firstName=()=>ME?String(ME.displayName||ME.username).split(" ")[0]:"";
const greetText=()=>{const n=firstName();return notebooks.length?`Welcome back${n?", "+n:""}. Where would you like to begin?`:`Where would you like to begin${n?", "+n:""}?`};

/* ---------- themes: curated entry points, never verses ---------- */
const THEMES={
 patience:{label:"Patience",t:/patien|endur|persever|wait|hold on|keep going/,q:["patient","patience","persevere","steadfast","endure"],title:"Finding Patience"},
 gratitude:{label:"Gratitude",t:/grate|thank|blessing|appreciat|lucky|happy|joy|glad|delight|content/,q:["grateful","thankful","thank","gratitude","favor upon you"],title:"Small Good Things"},
 forgiveness:{label:"Forgiveness",t:/forgiv|guilt|regret|mistake|sorry|apolog|resent|grudge|let go/,q:["forgive","forgiving","pardon","overlook","forgiveness"],title:"Learning to Let Go"},
 hope:{label:"Hope",t:/hope|despair|hopeless|lost|dark|give up|stuck|start again|fresh start/,q:["hope","despair","relief","ease","good news"],title:"Starting Again"},
 trust:{label:"Trust in Allah",t:/trust|uncertain|control|plan|future|unknown|what if|decision|didn.t go/,q:["rely","trust","sufficient for us","best disposer","entrust"],title:"Learning to Trust"},
 repentance:{label:"Repentance",t:/repent|sin|wrong|ashamed|shame|return to|backslid|distant from/,q:["repent","repentance","turn back","return to","turns in repentance"],title:"Finding My Way Back"},
 mercy:{label:"Mercy",t:/mercy|compassion|gentle|kind to myself|self.?critic|harsh on/,q:["mercy","merciful","compassion","kindness","mercy of"],title:"Gentler With Myself"},
 justice:{label:"Justice",t:/unfair|injust|justice|oppress|treated badly|wronged|cheated/,q:["justice","justly","oppress","equity","wrong"],title:"What Feels Unfair"},
 family:{label:"Family",ban:/inherit|bequest|one.(sixth|third|half)|share of|divorc|widow|waiting period|dowry|dower/,t:/family|parent|mother|father|child|kids|son\b|daughter|sibling|brother|sister/,q:["kindness to parents","good to parents","your parents","tranquillity","mates that you may find","relatives","kindred","kindness to"],title:"Close to Home"},
 knowledge:{label:"Knowledge",t:/learn|study|knowledge|exam|understand|school|confus|question/,q:["knowledge","learn","wisdom","reflect","understand"],title:"Things I'm Working Out"},
 hardship:{label:"Hardship",t:/hard|struggl|difficult|pain|suffer|loss|lost someone|grief|sad|heavy|disappoint|fail|cry|tired|exhaust|burnout|hurt|lonely|alone/,q:["hardship","difficulty","ease","affliction","distress","grieve"],title:"A Heavy Heart"},
 provision:{label:"Provision",t:/money|job|income|provision|bill|debt|work|career|rent|salary|unemploy/,q:["provision","provide","sustenance","livelihood","provider"],title:"Making Ends Meet"},
 prayer:{label:"Prayer",t:/pray|prayer|salah|dua|worship|connect with god|distance from god/,q:["prayer","establish prayer","remembrance","call upon me","supplicat"],title:"Quiet Moments"},
 character:{label:"Character",t:/character|honest|anger|angry|pride|ego|behavio|manners|temper|jealous|envy/,q:["truthful","humble","anger","arrogant","restrain"],title:"Who I Want to Be"},
 relationships:{label:"Relationships",t:/friend|relationship|partner|argument|betray|marriage|husband|wife|colleague|conflict|fight/,q:["friend","companion","spouse","affection","speak"],title:"Between People"},
 fasting:{pin:["2:183","2:184","2:185","2:187","19:26","33:35"],label:"Fasting",t:/\bfast(ing|ed|s)?\b|iftar|suhoor|sehri|sehar|ramadan|ramzan|roza/,q:["fasting","ramadhan","limited number of days","white thread","fast"],title:"The Fast"},
 ramsabr:{pin:["2:155","2:153","2:156","2:157","3:200","39:10","16:127","94:5","94:6"],label:"Patience in hunger",t:/hungry|hunger|thirst/,q:["hunger","patient","steadfast","endure","test you"],title:"Patience Through Hunger"},
 dua:{pin:["2:186","40:60","7:55","27:62","21:83","3:38","17:110"],label:"Dua",t:/(?!)/,q:["i am near","call upon me","supplicat","respond to you","answered"],title:"Calling Out"},
 qadr:{pin:["97:1","97:2","97:3","97:4","97:5","44:3","44:4"],label:"Night of Decree",t:/qadr|laylat|last ten|27th night|night of power/,q:["night of decree","blessed night","thousand months"],title:"The Night of Decree"},
 charity:{pin:["2:261","2:177","76:8","76:9","2:274","3:92","57:18","2:267"],label:"Charity",t:/zakat|zakah|charit|sadaqa|donat|the poor|the needy/,q:["charity","zakah","needy","spend in the cause","orphan"],title:"Giving"},
 ramquran:{pin:["2:185","17:82","10:57","73:4","54:17","41:44"],label:"The Quran",t:/(?!)/,q:["revealed the qur","qur'an was revealed","guidance for","recite the qur","healing"],title:"The Quran"},
 ramforgive:{pin:["51:18","51:17","3:17","39:53","4:110","71:10","3:135"],label:"Forgiveness at dawn",t:/(?!)/,q:["before dawn","seek forgiveness","ask forgiveness","forgiving and merciful"],title:"Forgiveness at Dawn"},
 taqwa:{pin:["2:183","49:13","3:102","59:18","65:3","2:197","9:119","3:133"],label:"Taqwa",t:/(?!)/,q:["fear allah","conscious of allah","piety","those who fear","be mindful"],title:"Taqwa"},
 eid:{pin:["2:185","14:7","2:152","110:3","16:114","93:11"],label:"Eid and thanks",t:/(?!)/,q:["complete the period","glorify allah for","guided you","be grateful","thank"],title:"Eid and Thanks"},
 calm:{label:"Peace of mind",t:/anxi|stress|panic|overwhelm|fear|scared|worr|nervous|restless|can.t sleep|overthink/,q:["fear","grieve","tranquil","hearts","assurance"],title:"When Things Feel Uncertain"}
};
const STOP=new Set("a an and are as at be been but by can did do does for from had has have how i if in into is it its just me my not of on or our so than that the their them then there these they this to us was we were what when where which who why will with would you your about am feel feeling been being really very lately today quran say says said describe".split(" "));
/* a theme can list words that should hide a verse unless the person wrote about that very thing (e.g. inheritance rules for a happy family page) */
function banFor(keys,text){
  const bans=keys.map(k=>THEMES[k]&&THEMES[k].ban).filter(Boolean);
  if(!bans.length)return null;
  const t=String(text||"").toLowerCase();
  if(/inherit|bequest|will and|divorc|widow|estate/.test(t))return null;
  return new RegExp(bans.map(b=>b.source).join("|"));
}
function themesFor(text){
  const s=text.toLowerCase();const out=[];
  for(const k in THEMES){const m=s.match(new RegExp(THEMES[k].t.source,"g"));if(m)out.push([k,m.length])}
  return out.sort((a,b)=>b[1]-a[1]).map(x=>x[0]).slice(0,4);
}
function titleFor(text){
  const th=themesFor(text);
  return th.length?THEMES[th[0]].title:"A Page for Today";
}

/* ---------- verse data and hybrid search (keyword + theme expansion) ---------- */
let DATA=null,LOW=[],DF={};
function loadData(){
  if(DATA)return Promise.resolve();
  return fetch("quran.json").then(r=>r.json()).then(d=>{
    DATA=d;LOW=d.v.map(v=>" "+v[3].toLowerCase().replace(/[^a-z' ]/g," ")+" ");
  });
}
function countIn(h,term){term=" "+term;let n=0,i=-1;while((i=h.indexOf(term,i+1))>-1)n++;return n}
function dfOf(term){
  if(term in DF)return DF[term];
  let n=0;for(let i=0;i<LOW.length;i++)if(LOW[i].includes(" "+term))n++;
  return DF[term]=n;
}
function search(terms,themeTerms,limit=8,skip=0,exclude=null,ban=null){
  const all=[];
  terms.forEach(t=>all.push([t,1]));
  themeTerms.forEach(t=>all.push([t,2]));
  const weights=all.map(([t,w])=>{const d=dfOf(t);return d?[t,w*Math.log(1+LOW.length/d)]:null}).filter(Boolean);
  const scored=[];
  for(let i=0;i<LOW.length;i++){
    let s=0,hit=0;
    for(const [t,w] of weights){const c=countIn(LOW[i],t);if(c){s+=w*(1+Math.log(c));hit++}}
    if(!hit)continue;
    const words=LOW[i].trim().split(/ +/).length;
    if(words<7)continue;
    s=s*(1+0.25*(hit-1))/Math.pow(words,0.3);
    scored.push([i,s]);
  }
  scored.sort((a,b)=>b[1]-a[1]);
  const perSurah={},out=[];
  for(const [i] of scored){
    if(exclude&&exclude.has(i))continue;if(ban&&ban.test(LOW[i]))continue;const sn=DATA.v[i][0];perSurah[sn]=(perSurah[sn]||0)+1;
    if(perSurah[sn]>2)continue;
    out.push(i);
  }
  return out.slice(skip,skip+limit);
}
function termsFrom(text){
  return (text.toLowerCase().match(/[a-z']{4,}/g)||[]).filter(w=>!STOP.has(w)).slice(0,10).map(w=>w.replace(/(ing|ed|s)$/,""));
}
function findVerses(text,themeKeys,limit=8){
  const tk=themeKeys.length?themeKeys:themesFor(text);
  const themeTerms=[...new Set(tk.flatMap(k=>THEMES[k].q))];
  return {themes:tk,ids:search(themeTerms.length?[]:termsFrom(text),themeTerms,limit,0,null,banFor(tk,text))};
}

/* ---------- Claude-assisted matching (falls back to local keyword search) ---------- */
let SAMPLE;
async function getSample(){
  if(SAMPLE!==undefined)return SAMPLE;
  try{SAMPLE=(window.claude&&await window.claude.use("sample"))||null}catch(e){SAMPLE=null}
  return SAMPLE;
}
const cleanTerm=s=>String(s).toLowerCase().replace(/[^a-z' ]/g," ").replace(/ +/g," ").trim();
async function claudeFind(text,exclude){
  const sm=await getSample();if(!sm)return null;
  try{
    const keys=Object.keys(THEMES).join(", ");
    const plan=await sm.json(`You are helping search an English translation of the Quran (Saheeh International) by keyword. A person wrote the text below. It may describe a personal situation or ask about a topic. Return ONLY JSON of this shape: {"summary":"neutral restatement of their situation in at most 14 words","themes":["up to 3 keys chosen from: ${keys}"],"terms":["14 to 20 lowercase English words or short phrases that would literally appear in the translation of verses relevant to THIS specific situation"]}. Think about the actual circumstance, the emotion, and the kind of reassurance, reminder or story that fits it. Avoid generic words such as allah, lord, people, say, indeed.\n\nTheir text:\n"""${text.slice(0,1500)}"""`,{modelTier:"quick"});
    const themes=(plan.themes||[]).filter(k=>THEMES[k]).slice(0,3);
    const cterms=[...new Set((plan.terms||[]).map(cleanTerm).filter(t=>t.length>2&&t.length<40&&!["allah","lord","people","say","indeed"].includes(t)))];
    await ready();
    const themeQ=[...new Set(themes.flatMap(k=>THEMES[k].q))];
    const cand=search(themeQ,cterms,24,0,exclude);
    if(!cand.length)return null;
    let picks=null;
    try{
      const list=cand.map((i,n)=>`${n+1}. [${DATA.v[i][0]}:${DATA.v[i][1]}] ${DATA.v[i][3].slice(0,320)}`).join("\n");
      const r=await sm.json(`A person wrote this:\n"""${text.slice(0,1500)}"""\n\nBelow are candidate verses from an English Quran translation. Choose up to 8 that best speak to what they actually wrote, preferring variety over near-duplicates. For each give "why": a short, tentative note of at most 16 words, starting with a phrase like "Might speak to" or "Could relate to", saying how it connects to their words, based only on the verse text shown. Do not give rulings, do not claim to know their life, do not quote Tafsir. Return ONLY JSON: {"picks":[{"n":1,"why":"..."}]}\n\n${list}`,{modelTier:"quick"});
      picks=(r.picks||[]).filter(p=>Number.isInteger(p.n)&&p.n>=1&&p.n<=cand.length).slice(0,8);
    }catch(e){if(e&&e.code==="not_granted")SAMPLE=null}
    const ids=[],why={};
    if(picks&&picks.length){picks.forEach(p=>{const i=cand[p.n-1];if(!ids.includes(i)){ids.push(i);if(p.why)why[DATA.v[i][0]+":"+DATA.v[i][1]]=String(p.why).slice(0,140)}})}
    else cand.slice(0,8).forEach(i=>ids.push(i));
    return {ids,why,themes:themes.length?themes:themesFor(text),summary:String(plan.summary||"").slice(0,120)};
  }catch(e){
    if(e&&e.code==="not_granted")SAMPLE=null;
    return null;
  }
}
async function smartFind(text,exclude){
  const [be,cl]=await Promise.all([backendOk(),getSample()]);
  if(!be&&!cl)return null;
  if(!hasConsent()){
    if(consentAsked)return null;
    consentAsked=true;
    if(!(await askConsent())){toast("Using on-device matching. You can allow smarter matching in Settings.");return null}
  }
  if(be){const b=await backendFind(text,exclude);if(b)return b}
  return claudeFind(text,exclude);
}
/* ---------- helpers ---------- */
const $=(s,r=document)=>r.querySelector(s);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const RM=matchMedia("(prefers-reduced-motion: reduce)");
const dur=n=>RM.matches?0:n;
const dateStr=t=>new Date(t).toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"});
function toast(msg){const d=document.createElement("div");d.className="pop fade";d.textContent=msg;d.setAttribute("role","status");$("#toastbox").append(d);setTimeout(()=>d.remove(),2400)}
let ASK_ESC=null;
function ask(html,actions){
  ASK_ESC=null;
  const box=$("#dlgbox");box.innerHTML=html+'<div class="menu" style="justify-content:flex-end"></div>';
  const m=$(".menu",box);
  actions.forEach(a=>{const b=document.createElement("button");b.className="btn small "+(a.cls||"");b.textContent=a.label;b.onclick=()=>{ASK_ESC=null;$("#dlg").classList.remove("on");a.fn&&a.fn()};m.append(b)});
  $("#dlg").classList.add("on");m.lastChild.focus();
}
let VM=null;
function ready(){return loadData().then(()=>{if(!VM){VM={};DATA.v.forEach((x,i)=>VM[x[0]+":"+x[1]]=i)}})}
function runFind(text,keys,skip,limit,exclude){
  const tk=keys.length?keys:themesFor(text);
  const tt=[...new Set(tk.flatMap(k=>THEMES[k].q))];
  /* a few topic books list well-known verses first (real verse keys, looked up in the dataset), then fall back to search */
  const th=tk.length===1&&text===""?THEMES[tk[0]]:null;
  if(th&&th.pin){
    const ex=exclude||new Set();
    const pins=th.pin.map(k=>VM[k]).filter(i=>i!==undefined&&!ex.has(i));
    const head=pins.slice(skip,skip+limit);
    if(head.length>=limit)return {themes:tk,ids:head};
    const all=new Set([...ex,...pins]);
    const tail=search([],tt,limit-head.length,Math.max(0,skip-pins.length),all);
    return {themes:tk,ids:head.concat(tail)};
  }
  return {themes:tk,ids:search(tt.length?[]:termsFrom(text),tt,limit,skip,exclude,banFor(tk,text))};
}
function verseCard(s,v,why,x,bk){
  const d=DATA.v[VM[s+":"+v]];if(!d)return"";
  const ok=!!(x&&x.verification&&x.verification.verified);
  const ar=ok&&x.arabic?x.arabic:d[2],en=ok&&x.translation?x.translation:d[3];
  const aud=x&&x.audioUrl&&/^https:\/\/verses\.quran\.(foundation|com)\//.test(x.audioUrl)?`<audio controls preload="none" src="${esc(x.audioUrl)}" aria-label="Recitation of ${s}:${v}"></audio>`:"";
  const taf=x&&x.tafsir&&x.tafsir.text?`<details class="tafsir"><summary>Tafsir: ${esc(x.tafsir.source)}</summary><p style="white-space:pre-line;margin:6px 0 0">${esc(x.tafsir.text)}</p></details>`:"";
  const key=s+":"+v,on=bk&&isSaved(bk,key);
  const sb=bk?`<button class="savebtn" data-k="${key}" aria-pressed="${on?"true":"false"}" aria-label="${on?"Remove":"Save"} ${key} ${on?"from":"to"} this book"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg>${on?"Saved":"Save"}</button>`:"";
  return `<article class="verse fade${bk?" hasSave":""}">${sb}<div class="ar" lang="ar">${esc(ar)}</div><div class="en">${esc(en)}</div>${ok?'<div class="vbadge">Checked against Quran Foundation</div>':""}${why?`<div class="why">${esc(why)}</div>`:""}${aud}${taf}
  <div class="ref"><span>Surah ${esc(DATA.s[s-1][2])} (${s}:${v})</span><a href="https://quran.com/${s}/${v}/tafsirs" target="_blank" rel="noopener">Read Tafsir on Quran.com</a></div></article>`;
}
const loadingHtml=(t)=>`<div class="loading" role="status"><i></i><i></i><i></i><span>${t||"Looking through the pages"}</span></div>`;
const NOTE="Verses that touch on similar themes, offered to reflect on. They are not an interpretation of your situation.";
const badgeFor=m=>m==="server"?"Matched to your words using QURIO's sources":m==="claude"?"Matched to your words with Claude":"Keyword match (smarter matching wasn't available)";
function richBlock(R){
  if(!R)return"";
  const lab={};(R.citations||[]).forEach(c=>lab[c.id]=c.label);
  const cites=a=>(a||[]).map(id=>`<sup class="cite" title="${esc(lab[id]||id)}">${esc(id)}</sup>`).join("");
  let h="";
  if(R.careNote)h+=`<div class="care" role="note">${esc(R.careNote)}</div>`;
  const ex=R.explanation;
  if(ex&&(ex.overview||(ex.points||[]).length))h+=`<section class="reflect"><h4>A grounded reflection</h4>${ex.overview?`<p>${esc(ex.overview.text)}${cites(ex.overview.cites)}</p>`:""}${(ex.points||[]).length?`<ul>${ex.points.map(p=>`<li>${esc(p.text)}${cites(p.cites)}</li>`).join("")}</ul>`:""}<div class="note">Written only from the sources shown here. A reflection, not a ruling.</div></section>`;
  if(R.scholarly&&R.scholarly.length)h+=`<section class="reflect"><h4>From classical books</h4><div class="srcs">${R.scholarly.map(p=>`<div class="src"><b>${esc(p.id)}</b> ${esc([p.book,p.author].filter(Boolean).join(" \u2014 "))}${p.reference?` <span class="muted">(${esc(p.reference)})</span>`:""}<div dir="auto">${esc(p.passage.slice(0,420))}${p.passage.length>420?"\u2026":""}</div>${p.url&&/^https:\/\//.test(p.url)?`<a href="${esc(p.url)}" target="_blank" rel="noopener">Open source</a>`:""}</div>`).join("")}</div></section>`;
  if(R.limitations&&R.limitations.length)h+=`<div class="lim"><b>Limits of this result:</b> ${R.limitations.map(esc).join(" ")}</div>`;
  return h;
}

/* ---------- QURIO server (retrieval-augmented pipeline) ---------- */
let BACKEND;
async function backendOk(){
  if(BACKEND!==undefined)return BACKEND;
  try{const r=await fetch("/api/status",{cache:"no-store"});BACKEND=r.ok}catch(e){BACKEND=false}
  return BACKEND;
}
const hasConsent=()=>store.get("consent",false)===true;
let consentAsked=false;
function askConsent(){
  return new Promise(res=>{
    ask(`<h3>Send this text to QURIO's server?</h3><p>To match verses and find scholarly sources, the words you wrote are sent to QURIO's server. It passes them to a language model, the Quran Foundation and Qaf, and does not store them. You can turn this off any time in Settings.</p>`,
      [{label:"Keep it on this device",cls:"ghost",fn:()=>res(false)},{label:"Allow",fn:()=>{setConsent(true);drawProfile();res(true)}}]);
    ASK_ESC=()=>res(false);
  });
}
async function backendFind(text,exclude){
  await ready();
  const ex=exclude?[...exclude].map(i=>DATA.v[i][0]+":"+DATA.v[i][1]).slice(0,200):[];
  try{
    const r=await fetch("/api/discover",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text:text.slice(0,4000),consent:true,limit:exclude?6:8,exclude:ex,includeScholarly:false,includeTafsir:true})});
    if(r.status===401){location.replace("/login.html");return null}
    if(r.status===429)toast("That was a lot of searches. Give it a moment, then try again.");
    if(!r.ok)return null;
    const d=await r.json();
    const ids=[],v={},why={};
    (d.verses||[]).forEach(x=>{
      const i=VM[x.key];if(i==null||ids.includes(i))return;
      ids.push(i);if(x.why)why[x.key]=x.why;
      v[x.key]={arabic:x.arabic,translation:x.translation,audioUrl:x.audioUrl,verification:x.verification,tafsir:x.tafsir?{source:x.tafsir.source,text:x.tafsir.text.slice(0,900)+(x.tafsir.text.length>900?"\u2026":"")}:null};
    });
    if(!ids.length)return null;
    const themes=(d.themes||[]).map(t=>t.key).filter(k=>THEMES[k]).slice(0,4);
    return {mode:"server",ids,why,themes:themes.length?themes:themesFor(text),summary:String(d.summary||"").slice(0,160),
      rich:{v,explanation:d.explanation,scholarly:exclude?null:d.scholarly,citations:d.citations,limitations:d.limitations,careNote:d.careNote}};
  }catch(e){return null}
}

/* ---------- books ---------- */
const TONES=[
 {bg:"#E8735A",ink:"#FFF4EA"},{bg:"#F2B544",ink:"#3A2A0C"},{bg:"#2F8F8B",ink:"#E8FFFB"},{bg:"#9BB88B",ink:"#1F3320"},{bg:"#7BA7D9",ink:"#10233F"},
 {bg:"#A99AD6",ink:"#241A4A"},{bg:"#E8A0B0",ink:"#4A1424"},{bg:"#2F5D50",ink:"#E9F5EF"},{bg:"#F2E4C4",ink:"#4A3318"},{bg:"#34495E",ink:"#F0F4F8"}
];
const ICON_PATHS={
 patience:'<path d="M12 21V8"/><path d="M12 12c-4 0-6-2-6-5 4 0 6 2 6 5z"/><path d="M12 15c4 0 6-2 6-5-4 0-6 2-6 5z"/>',
 gratitude:'<path d="M19 14.5A8 8 0 0 1 9.5 5a8 8 0 1 0 9.5 9.5z"/><path d="M17 4v3M15.5 5.5h3"/>',
 forgiveness:'<path d="M4 15c3 0 5-1 7-4 1-1.5 3-2 5-1l3-2-1 4c0 5-4 9-9 9-3 0-5-2-5-6z"/><path d="M15 12.5h.01"/>',
 hope:'<path d="M3 18h18M6 18a6 6 0 0 1 12 0M12 5v3M4.5 9.5l2 2M19.5 9.5l-2 2"/>',
 trust:'<path d="M12 3v2M7 20v-6a5 5 0 0 1 10 0v6M4 20h16M10 20v-3h4v3"/>',
 repentance:'<path d="M6 21V10a6 6 0 0 1 12 0v11M3 21h18M12 21v-6"/>',
 mercy:'<path d="M5 19c0-9 5-14 14-14 0 9-5 14-14 14z"/><path d="M5 19L14 10"/>',
 family:'<path d="M4 11l8-7 8 7v9H4z"/><path d="M12 17s-3-1.8-3-3.6a1.7 1.7 0 0 1 3-1 1.7 1.7 0 0 1 3 1c0 1.8-3 3.6-3 3.6z"/>',
 relationships:'<circle cx="9" cy="12" r="5"/><circle cx="15" cy="12" r="5"/>',
 justice:'<path d="M12 4v16M6 20h12M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z"/>',
 provision:'<path d="M12 21V6"/><path d="M12 9c-3 0-4-2-4-4 3 0 4 2 4 4zM12 9c3 0 4-2 4-4-3 0-4 2-4 4zM12 14c-3 0-4-2-4-4 3 0 4 2 4 4zM12 14c3 0 4-2 4-4-3 0-4 2-4 4zM12 19c-3 0-4-2-4-4 3 0 4 2 4 4zM12 19c3 0 4-2 4-4-3 0-4 2-4 4z"/>',
 knowledge:'<path d="M12 6c-2-2-5-2.5-8-2v14c3-.5 6 0 8 2 2-2 5-2.5 8-2V4c-3-.5-6 0-8 2zM12 6v14"/>',
 hardship:'<path d="M2 19l7-12 4 7 3-4 6 9z"/>',
 prayer:'<path d="M6 21V11a6 6 0 0 1 12 0v10M9 21v-8a3 3 0 0 1 6 0v8"/>',
 character:'<path d="M9 3h6M12 3v2M8 9a4 4 0 0 1 8 0v8H8zM7 17h10M9 21h6"/>',
 ramadan:'<path d="M19 14.5A8 8 0 1 1 9.5 5a6.5 6.5 0 0 0 9.5 9.5z"/><path d="M17.5 3.5l.7 1.6 1.7.2-1.3 1.1.4 1.7-1.5-.9-1.5.9.4-1.7-1.3-1.1 1.7-.2z"/>',
 fasting:'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/>',
 ramsabr:'<path d="M7 3h10M7 21h10M8 3c0 5 4 6 4 9s-4 4-4 9M16 3c0 5-4 6-4 9s4 4 4 9"/>',
 dua:'<path d="M3 11c0 5 4 8 9 8s9-3 9-8"/><path d="M12 3v7M9 6l3-3 3 3"/>',
 qadr:'<path d="M12 3l1.8 4.2 4.5.4-3.4 3 1 4.4L12 12.6 8.1 15l1-4.4-3.4-3 4.5-.4z"/><path d="M5 20h.01M19 19h.01M17 5h.01"/>',
 charity:'<path d="M12 17s-6-3.6-6-8a3.4 3.4 0 0 1 6-2 3.4 3.4 0 0 1 6 2c0 4.4-6 8-6 8z"/><path d="M3 21h18"/>',
 ramquran:'<path d="M12 6c-2-2-5-2.5-8-2v14c3-.5 6 0 8 2 2-2 5-2.5 8-2V4c-3-.5-6 0-8 2zM12 6v14"/><path d="M12 10h.01"/>',
 ramforgive:'<path d="M12 3c-3 4-6 6-6 10a6 6 0 0 0 12 0c0-4-3-6-6-10z"/>',
 taqwa:'<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
 eid:'<path d="M12 3l2.2 5.3 5.8.5-4.4 3.8 1.4 5.6L12 15l-5 3.2 1.4-5.6L4 8.8l5.8-.5z"/>'
};
const NB_ICONS=["mercy","gratitude","hope","knowledge","character","relationships","patience","repentance"];
function iconKey(b){
  if(b.icon&&ICON_PATHS[b.icon])return b.icon;
  if(ICON_PATHS[b.id])return b.id;
  let h=0;for(const c of String(b.id))h=(h*31+c.charCodeAt(0))>>>0;
  return NB_ICONS[h%NB_ICONS.length];
}
const iconSvg=b=>`<svg viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[iconKey(b)]}</svg>`;
const toneOf=b=>TONES[((b.ci||0)%TONES.length+TONES.length)%TONES.length];
const TOPICS=[
 ["patience","Patience","Staying steady when the answer is slow to arrive.",0],
 ["gratitude","Gratitude","Noticing what is already there and saying thanks.",0],
 ["forgiveness","Forgiveness","Letting go of grudges, and being forgiven.",0],
 ["hope","Hope","What to hold onto when things look closed.",0],
 ["trust","Trust in Allah","Doing your part, then leaving the rest.",0],
 ["repentance","Repentance","Coming back after a mistake.",0],
 ["mercy","Mercy","Compassion, given and received.",0],
 ["family","Family","Parents, children and the people at home.",1],
 ["relationships","Relationships","Friends, partners and the people around you.",1],
 ["justice","Justice","Fairness, honesty and standing for what is right.",1],
 ["provision","Provision","Work, money and what sustains us.",1],
 ["knowledge","Knowledge","Learning, reflecting and asking good questions.",2],
 ["hardship","Hardship","Difficulty, loss and getting through it.",2],
 ["prayer","Prayer","Remembering, calling out and staying connected.",2],
 ["character","Character","Humility, honesty and keeping your temper.",2]
].map((t,i)=>({id:t[0],title:t[1],desc:t[2],group:["Heart","Daily life","Mind & practice"][t[3]],ci:(i*3+1)%TONES.length,w:44+((i*7)%5)*3,h:140+((i*11)%6)*9,k:1+(i%3)}));
function fillSpine(el,b,sc=1){
  const t=toneOf(b);
  el.style.cssText=`--bg:${t.bg};--ink:${t.ink};--h:${Math.round(b.h*sc)}px;--w:${Math.round(b.w*sc)}px`;
  el.innerHTML=`<span class="ic">${iconSvg(b)}</span><span class="ttl">${esc(b.title)}</span><span class="band"></span><span class="tip">${esc(b.title)}</span>`;
}
function bookEl(b,kind,sc=1){
  const el=document.createElement("button");
  el.className="book";el.dataset.id=b.id;
  fillSpine(el,b,sc);
  el.setAttribute("aria-label",(kind==="nb"?"Open notebook: ":"Open topic: ")+b.title);
  return el;
}
/* things on the shelf: flat illustrations that match the spines */
const DECOR=[
 '<svg class="decor" width="72" height="120" viewBox="0 0 72 120" aria-hidden="true"><path d="M36 82C26 68 26 46 36 24c10 22 10 44 0 58z" fill="#4E8B5A"/><path d="M34 84C20 80 10 68 10 52c14 2 26 14 24 32z" fill="#6AA874"/><path d="M38 84C52 80 62 68 62 52c-14 2-26 14-24 32z" fill="#3F7A4C"/><path d="M36 80V34" stroke="#2f5f3a" stroke-width="1.5" stroke-linecap="round"/><rect x="15" y="80" width="42" height="10" rx="3" fill="#C4694A"/><path d="M18 90h36l-4 29H22z" fill="#D9825B"/></svg>',
 '<svg class="decor" width="70" height="122" viewBox="0 0 70 122" aria-hidden="true"><path d="M35 70C33 50 28 32 20 14M35 70C38 50 45 34 54 20M35 70C35 48 36 28 35 8" stroke="#5B7A4E" stroke-width="2.2" fill="none" stroke-linecap="round"/><g fill="#7BA06C"><ellipse cx="26" cy="34" rx="3.5" ry="8" transform="rotate(-28 26 34)"/><ellipse cx="22" cy="20" rx="3.2" ry="7" transform="rotate(-24 22 20)"/><ellipse cx="46" cy="38" rx="3.5" ry="8" transform="rotate(28 46 38)"/><ellipse cx="52" cy="24" rx="3.2" ry="7" transform="rotate(26 52 24)"/><ellipse cx="33" cy="42" rx="3.2" ry="7" transform="rotate(-8 33 42)"/><ellipse cx="37" cy="18" rx="3" ry="7"/></g><path d="M28 70h14c0 5 1 8 5 14 7 12 5 28-3 36H26c-8-8-10-24-3-36 4-6 5-9 5-14z" fill="#E8A0B0"/><path d="M24 96h22" stroke="#fff" stroke-opacity=".55" stroke-width="3"/><path d="M25 104h20" stroke="#fff" stroke-opacity=".35" stroke-width="2"/></svg>',
 '<svg class="decor" width="62" height="62" viewBox="0 0 62 62" aria-hidden="true"><path d="M20 20c-4-4 4-6 0-11M30 20c-4-4 4-6 0-11" stroke="rgba(255,255,255,.75)" fill="none" stroke-width="2.6" stroke-linecap="round"/><path d="M8 26h36v22c0 8-7 14-18 14S8 56 8 48z" fill="#F4EBDA"/><rect x="8" y="38" width="36" height="6" fill="#E8735A"/><ellipse cx="26" cy="27" rx="18" ry="4" fill="#7A4A2A"/><path d="M44 30c11 0 11 17 0 17" fill="none" stroke="#F4EBDA" stroke-width="5"/></svg>',
 '<svg class="decor" width="96" height="84" viewBox="0 0 96 84" aria-hidden="true"><path d="M48 24c-8-4-11-12-7-17 6 2 9 8 7 17zM48 24c8-4 11-12 7-17-6 2-9 8-7 17zM48 24c-1-8 1-16 0-20 2 4 3 12 0 20z" fill="#7BB58A"/><path d="M38 24h20l-3 14H41z" fill="#E8D5B5"/><rect x="10" y="38" width="76" height="16" rx="3" fill="#E8A0B0"/><rect x="14" y="41" width="68" height="3" fill="#fff" opacity=".35"/><rect x="2" y="54" width="90" height="18" rx="3" fill="#2F8F8B"/><rect x="6" y="58" width="82" height="3" fill="#fff" opacity=".3"/><rect x="8" y="72" width="78" height="9" rx="3" fill="#F2B544"/></svg>',
 '<svg class="decor" width="64" height="88" viewBox="0 0 64 88" aria-hidden="true"><path d="M24 46h-9V30M40 40h9V24" stroke="#5E9A62" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" fill="none"/><rect x="24" y="16" width="16" height="46" rx="8" fill="#5E9A62"/><path d="M32 22v36" stroke="#477a4b" stroke-width="1.5"/><circle cx="32" cy="14" r="4.5" fill="#E8735A"/><rect x="12" y="58" width="40" height="9" rx="3" fill="#267572"/><path d="M16 67h32l-4 20H20z" fill="#2F8F8B"/></svg>'
];
const LAMP='<svg viewBox="0 0 200 340" aria-hidden="true"><defs><linearGradient id="lcone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE3A0" stop-opacity=".6"/><stop offset="1" stop-color="#FFE3A0" stop-opacity="0"/></linearGradient><radialGradient id="lhalo"><stop offset="0" stop-color="#FFE9B0" stop-opacity=".95"/><stop offset="1" stop-color="#FFE9B0" stop-opacity="0"/></radialGradient></defs><line x1="100" y1="-80" x2="100" y2="104" stroke="#2B2320" stroke-width="3"/><rect x="91" y="98" width="18" height="26" rx="5" fill="#3b2a20"/><path class="cone" d="M66 240L20 338h160l-46-98z" fill="url(#lcone)"/><circle class="halo" cx="100" cy="240" r="78" fill="url(#lhalo)"/><path class="shade" d="M32 232C32 170 66 124 100 124s68 46 68 108z"/><path d="M38 214C40 186 52 160 70 144" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="6" stroke-linecap="round"/><rect x="26" y="228" width="148" height="11" rx="5.5" fill="#A4402C"/><circle class="bulb" cx="100" cy="246" r="15"/></svg>';
function fillShelf(host,items,kind,onOpen,onNew,decor,maxPer){
  host.innerHTML="";
  const sc=host.clientWidth>700?1.18:1;
  const list=items.slice();if(onNew)list.push({neu:true});
  const avail=Math.max(150,host.clientWidth-40);
  const rows=[];let cur=null,lastG=null;
  let pg=null;
  list.forEach(it=>{
    const gap=it.group&&pg&&it.group!==pg?84:0;pg=it.group||pg;
    it.gap=gap;
    const w=(it.neu?48:Math.round(it.w*sc))+3+gap;
    if(!cur||cur.used+w>avail||(maxPer&&cur.its.length>=maxPer)){cur={its:[],used:0};rows.push(cur)}
    cur.its.push(it);cur.used+=w;
  });
  let n=0;
  rows.forEach((r,ri)=>{
    const row=document.createElement("div");row.className="shelfrow drop";
    const starts=[];
    r.its.forEach(it=>{
      if(it.neu){const e=document.createElement("button");e.className="book new";e.style.cssText="--h:150px;--w:48px";e.textContent="+";e.setAttribute("aria-label","New notebook");e.onclick=onNew;e.style.setProperty("--i",n++);row.append(e)}
      else{const e=bookEl(it,kind,sc);e.style.setProperty("--i",n++);if(it.gap&&r.its[0]!==it)e.style.marginLeft=it.gap+"px";e.onclick=()=>onOpen(it,e);row.append(e);
        if(it.group&&it.group!==lastG)starts.push([e,it.group]);lastG=it.group||lastG}
    });
    const left=avail-r.used;
    if(decor&&left>100)row.insertAdjacentHTML("beforeend",DECOR[ri%DECOR.length]);
    host.append(row);
    starts.forEach(([e,g])=>{const p=document.createElement("div");p.className="glabel";p.textContent=g;p.style.left=Math.max(14,e.offsetLeft)+"px";row.append(p)});
  });
}
/* ---------- scroll-driven room ---------- */
document.documentElement.classList.add("js");
/* the lamp is the light switch: click it to turn the lights off (dark mode) or on (light mode) */
const mqDark=matchMedia("(prefers-color-scheme: dark)");
const isDark=()=>{const t=document.documentElement.dataset.theme;return t==="dark"||(t!=="light"&&mqDark.matches)};
function syncLamp(){const l=$("#lamp");if(!l)return;l.dataset.lit=isDark()?"off":"on";l.setAttribute("aria-checked",String(isDark()))}
function applyTheme(t){
  const root=document.documentElement;
  root.classList.add("theming");clearTimeout(applyTheme.t);applyTheme.t=setTimeout(()=>root.classList.remove("theming"),700);
  if(t==="auto")delete root.dataset.theme;else root.dataset.theme=t;
  try{if(t==="auto")localStorage.removeItem("qurio.theme");else localStorage.setItem("qurio.theme",t)}catch(e){}
  syncLamp();
}
$("#lamp").innerHTML=LAMP;
$("#lamp").onclick=()=>{
  applyTheme(isDark()?"light":"dark");
  if(!RM.matches)$("#lamp").animate([{rotate:"0deg"},{rotate:"-28deg"},{rotate:"22deg"},{rotate:"-14deg"},{rotate:"8deg"},{rotate:"-3deg"},{rotate:"0deg"}],{duration:1700,easing:"ease-in-out"});
  if($("#profile").firstChild)drawProfile();
};
mqDark.addEventListener("change",syncLamp);
$("#h1").innerHTML="QURIO".split("").map((c,i)=>`<span style="animation-delay:${i*90}ms" aria-hidden="true">${c}</span>`).join("");
document.querySelectorAll("section[id]").forEach(s=>s.style.scrollMarginTop="48px");
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const seg=(p,a,b)=>clamp((p-a)/(b-a));
const ease=t=>t*t*(3-2*t);
const lerp=(a,b,t)=>a+(b-a)*t;

/* hero strip: one row of topic books */
function drawHero(){
  const host=$("#heroRow");host.innerHTML="";
  const avail=Math.max(150,host.parentElement.clientWidth-80-84);let used=0; /* 84px kept free for the vase, so it never hangs off the shelf */
  TOPICS.forEach((t,i)=>{
    if(used+t.w+3>avail)return;used+=t.w+3;
    const e=bookEl(t,"topic");e.style.setProperty("--i",i);e.onclick=()=>openDesk({topic:t,from:e});host.append(e);
  });
  host.insertAdjacentHTML("beforeend",DECOR[1]);
}
/* story shelf */
let gapEl=null;
const STORY_BOOK={id:"trust",title:"Learning to Trust",ci:0,w:56,h:150};
function drawStoryShelf(){
  const host=$("#sShelf");host.innerHTML="";
  const n=Math.max(6,Math.min(13,Math.floor((host.clientWidth-100)/58)));const gapAt=Math.floor(n/2);
  host.insertAdjacentHTML("beforeend",DECOR[0]);host.firstChild.style.marginLeft="0";host.firstChild.style.marginRight="auto";
  for(let i=0;i<n;i++){
    if(i===gapAt){gapEl=document.createElement("div");gapEl.style.cssText="width:56px;flex:0 0 auto";host.append(gapEl);continue}
    const b={id:"s"+i,title:TOPICS[i%TOPICS.length].title,ci:(i*3+2)%TONES.length,w:42+((i*7)%5)*3,h:104+((i*13)%6)*10};
    b.id=TOPICS[i%TOPICS.length].id;
    const e=bookEl(b,"topic");e.tabIndex=-1;e.style.pointerEvents="none";host.append(e);
  }
  host.insertAdjacentHTML("beforeend",DECOR[4]);
}
function fillStoryBook(){
  const t=toneOf(STORY_BOOK);
  fillSpine(sSpine,STORY_BOOK);
  sSpine.style.setProperty("--w","56px");
  sCover.style.setProperty("--c",t.bg);sCover.style.setProperty("--ci",t.ink);
  sCover.innerHTML=`<div class="cvic">${iconSvg(STORY_BOOK)}</div><span>${esc(STORY_BOOK.title)}</span>`;
}
function fillStoryVerse(){
  ready().then(()=>{const i=VM["94:5"];if(i==null)return;const d=DATA.v[i];
    $("#sAr").textContent=d[2];$("#sEn").textContent=d[3];$("#sRef").textContent="Surah "+DATA.s[93][2]+" (94:5)"});
}
const stage=$("#stage"),sSpine=$("#sSpine"),sNb=$("#sNb"),sNbIn=$("#sNbIn"),sCover=$("#sCover"),sText=$("#sText"),sCard=$("#sCard"),story=$("#story"),sL=$(".sn-l"),sR=$(".sn-r");
const caps=[...document.querySelectorAll(".s-cap div")];
let spinePos=null;
function measureStory(){
  if(!gapEl)return;
  const sr=stage.getBoundingClientRect(),gr=gapEl.getBoundingClientRect();
  const h=Math.min(150,gr.height||150);
  sSpine.style.setProperty("--h",h+"px");
  spinePos={x:gr.left-sr.left,y:gr.bottom-sr.top-h,w:56,h,W:sr.width,H:sr.height,nbW:sNb.offsetWidth,nbH:sNb.offsetHeight};
  sSpine.style.left=spinePos.x+"px";sSpine.style.top=spinePos.y+"px";
}
function updateStory(){
  if(!spinePos)return;
  const r=story.getBoundingClientRect();
  const total=story.offsetHeight-innerHeight;
  const p=clamp(-r.top/total);
  const {W,H,nbW,nbH}=spinePos;
  // 0-.10 the spine is pulled out, .10-.18 it hands over to the notebook cover
  const pull=ease(seg(p,0,.10));
  const swap=seg(p,.10,.18);
  sSpine.style.transform=`translateY(${pull*16}px) scale(${1+pull*.14})`;
  sSpine.style.opacity=1-swap;
  sSpine.style.boxShadow=`inset 4px 0 0 rgba(255,255,255,.16),inset -5px 0 0 rgba(0,0,0,.1),${3+pull*8}px ${pull*14}px ${6+pull*16}px rgba(0,0,0,.4)`;
  // .18-.5 the closed notebook (a cover half the width of the open spread) grows from the spine to the middle
  const fly=ease(seg(p,.18,.5));
  const sx=spinePos.x+spinePos.w/2,sy=spinePos.y+spinePos.h/2+16;
  const tx=(sx-W/2)*(1-fly),ty=(sy-H*.62)*(1-fly);
  const kx=lerp(spinePos.w*1.14/(nbW/2),1,fly),ky=lerp(spinePos.h*1.14/nbH,1,fly);
  sNb.style.opacity=swap>0?1:0;
  sNb.style.transform=`translate(calc(-50% + ${tx}px),calc(-50% + ${ty}px)) rotate(${lerp(-12,0,fly)}deg) scale(${kx},${ky})`;
  sCover.style.setProperty("--ct",seg(fly,.55,1));
  // .5-.72 the cover swings open and the book slides to the middle of the spread
  const open=ease(seg(p,.5,.72));
  sNbIn.style.transform=`translateX(${-25*(1-open)}%)`;
  sCover.style.transform=`rotateY(${-open*180}deg)`;
  sCover.style.visibility=open>=.995?"hidden":"visible";
  sR.style.opacity=seg(open,.05,.45);
  sL.style.opacity=seg(open,.45,.95);
  const wr=ease(seg(p,.72,.92));
  sText.style.setProperty("--wr",(100-wr*100)+"%");
  const c=ease(seg(p,.86,1));
  sCard.style.opacity=c;sCard.style.transform=`translateY(${(1-c)*40}px) rotate(${lerp(-6,1.2,c)}deg)`;
  const ci=p<.5?0:p<.8?1:2;
  caps.forEach((el,i)=>el.classList.toggle("on",i===ci));
}
/* parallax + progress + nav */
const parEls=[...document.querySelectorAll("[data-par]")];
const navLinks=[...document.querySelectorAll(".nav nav a")];
const secs=["home","shelf","ramadan","topics","recent"].map(id=>$("#"+id));
function onScroll(){
  const vh=innerHeight;
  parEls.forEach(el=>{
    const sec=el.closest("section");if(!sec)return;
    const r=sec.getBoundingClientRect();
    if(r.bottom<-200||r.top>vh+200)return;
    el.style.transform=`translate3d(0,${(-r.top*parseFloat(el.dataset.par)).toFixed(1)}px,0)`;
  });
  updateStory();
  const max=document.documentElement.scrollHeight-vh;
  $("#prog").style.transform=`scaleX(${max>0?clamp(scrollY/max):0})`;
  let act="home";
  secs.forEach(s=>{if(s.getBoundingClientRect().top<vh*.45)act=s.id});
  if(act==="home"&&$("#story").getBoundingClientRect().top<vh*.45)act="";
  navLinks.forEach(a=>{
    const id=a.getAttribute("href").slice(1);
    const on=id===act||(id==="profile"&&act==="recent"&&location.hash==="#profile");
    const base=(id==="recent"&&act==="recent"&&location.hash==="#profile");
    a.setAttribute("aria-current",String(on&&!base));
  });
  const cur=document.querySelector('.nav nav a[aria-current="true"]'),nv=cur&&cur.parentElement;
  if(nv&&nv.scrollWidth>nv.clientWidth+2&&cur!==onScroll.lastNav){onScroll.lastNav=cur;nv.scrollTo({left:cur.offsetLeft-(nv.clientWidth-cur.offsetWidth)/2,behavior:"smooth"})}
}
let tick=false;
addEventListener("scroll",()=>{if(!tick){tick=true;requestAnimationFrame(()=>{tick=false;onScroll()})}},{passive:true});
/* reveal on scroll */
const io="IntersectionObserver" in window?new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add("on");io.unobserve(e.target)}}),{threshold:.12,rootMargin:"0px 0px -6% 0px"}):null;
document.querySelectorAll(".rv").forEach(el=>io?io.observe(el):el.classList.add("on"));
$("#logo").onclick=()=>scrollTo({top:0,behavior:RM.matches?"auto":"smooth"});
/* ---------- shelf views ---------- */
let shelfFilter="";
function drawShelf(){
  const host=$("#shelfHost");
  const f=shelfFilter.trim().toLowerCase();
  const mine=notebooks.filter(n=>!n.kind);
  const list=mine.filter(n=>!f||n.title.toLowerCase().includes(f));
  if(!mine.length){
    host.innerHTML=`<div class="shelfrow"><div class="empty" style="width:100%"><div class="hand">Your bookshelf is waiting.</div><p>Create your first notebook.</p><button class="btn" id="first">New notebook</button></div></div>`;
    $("#first").onclick=newNotebook;return;
  }
  if(!list.length){host.innerHTML=`<div class="shelfrow"><div class="empty" style="width:100%"><p>No notebook matches that. Try another word.</p></div></div>`;return}
  fillShelf(host,list,"nb",(b,el)=>openDesk({nb:b,from:el}),f?null:newNotebook,true);
}
function drawTopics(){fillShelf($("#topicHost"),TOPICS,"topic",(t,el)=>openDesk({topic:t,from:el}),null,true,8)}
function newNotebook(){
  const nb={id:uid(),title:"Untitled",auto:true,ci:notebooks.length%TONES.length,w:48+Math.floor(Math.random()*4)*5,h:146+Math.floor(Math.random()*5)*9,k:1+Math.floor(Math.random()*3),created:Date.now(),entries:[{id:uid(),text:"",date:Date.now(),themes:[],ids:[],pick:null,why:{}}]};
  notebooks.push(nb);saveNB();shelfFilter="";$("#nbq").value="";drawShelf();
  openDesk({nb,from:$(`#shelfHost .book[data-id="${nb.id}"]`),fresh:true});
}
$("#newnb").onclick=newNotebook;
$("#nbq").oninput=e=>{shelfFilter=e.target.value;drawShelf()};
$("#tq").onsubmit=e=>{e.preventDefault();topicSearch($("#tqi").value)};

/* ---------- desk: the book comes off the shelf, lands on the table, opens ---------- */
let D=null,saveT=null;
const nbEl=$("#nb"),deskEl=$("#desk"),flyEl=$("#nbfly");
const MQ_SINGLE="(max-width:640px)";
/* where the closed notebook sits: its cover is the right half of the spread, centred (the whole page on phones) */
function closedRect(){
  const r=flyEl.getBoundingClientRect();
  if(matchMedia(MQ_SINGLE).matches)return r;
  return {left:r.left+r.width/4,top:r.top,width:r.width/2,height:r.height};
}
function fly(from,to,ms,after){
  if(!from||RM.matches){after&&after();return}
  const a=from.getBoundingClientRect();
  if(a.bottom<0||a.top>innerHeight||!a.width){after&&after();return}
  const b=closedRect();
  const sx=Math.max(.05,a.width/b.width),sy=Math.max(.05,a.height/b.height);
  const dx=a.left+a.width/2-(b.left+b.width/2),dy=a.top+a.height/2-(b.top+b.height/2);
  const small=`translate(${dx}px,${dy}px) scale(${sx},${sy})`;
  const kf=to?[{transform:"none"},{transform:small}]:[{transform:small},{transform:"none"}];
  flyEl.animate(kf,{duration:ms,easing:"cubic-bezier(.4,.1,.2,1)",fill:"both"}).onfinish=function(){this.cancel();after&&after()};
}
function lock(on){document.documentElement.style.overflow=on?"hidden":""}
function openDesk(o){
  D=Object.assign({ei:0},o);
  const src=o.nb||o.topic;
  const tone=toneOf(src);
  nbEl.style.setProperty("--c",tone.bg);nbEl.style.setProperty("--ci",tone.ink);
  $("#cvic").innerHTML=iconSvg(src);
  $("#covertitle").textContent=src.title;
  nbEl.classList.remove("open","show");nbEl.dataset.tab="write";
  deskEl.classList.add("on");lock(true);
  if(o.from)o.from.classList.add("ghosted");
  buildPages();
  fly(o.from,false,dur(700),()=>{
    nbEl.classList.add("open");
    if(o.fresh&&!matchMedia(MQ_SINGLE).matches)setTimeout(()=>$("#paper")&&$("#paper").focus(),dur(900));
  });
  $("#deskclose").onclick=closeDesk;
}
/* rebuilding a shelf empties it for a moment, which can shorten the page and make the browser jump the scroll position */
function keepScroll(fn){const y=scrollY;fn();if(Math.abs(scrollY-y)>1)scrollTo({top:y,behavior:"instant"})}
function closeDesk(){
  if(!D)return;
  const d=D;D=null;clearTimeout(saveT);
  if(d.nb)commitText(d,true);
  let gone=false;
  if(d.nb&&!d.nb.kind&&d.nb.entries.every(e=>!e.text.trim())){notebooks=notebooks.filter(n=>n!==d.nb);delete saved["n:"+d.nb.id];saveNB();saveSaved();gone=true}
  nbEl.classList.remove("open");
  setTimeout(()=>{
    keepScroll(()=>{drawShelf();drawRamadan()});$("#greet").textContent=greetText();
    /* redrawn spines must not replay their drop-in, or the book would fly to a spine that is still mid-fall */
    document.querySelectorAll("#shelfHost .shelfrow,#topicHost .shelfrow,#ramJ .shelfrow,#ramT .shelfrow").forEach(r=>r.classList.remove("drop"));
    const key=d.nb?d.nb.id:d.topic.id;
    const target=gone?null:document.querySelector(`#shelfHost .book[data-id="${key}"],#topicHost .book[data-id="${key}"],#ramJ .book[data-id="${key}"],#ramT .book[data-id="${key}"]`);
    if(target){const tr=target.getBoundingClientRect();if(tr.bottom<80||tr.top>innerHeight-40)target.scrollIntoView({block:"center",behavior:"instant"})}
    const finish=()=>{deskEl.classList.remove("on");lock(false);if(target)target.classList.remove("ghosted");
      document.querySelectorAll(".book.ghosted").forEach(b=>b.classList.remove("ghosted"));
      if(gone)toast("Empty notebook put away");nbEl.classList.remove("show")};
    if(target){target.classList.add("ghosted");fly(target,true,dur(600),finish)}else finish();
  },dur(750));
}
function tabsHtml(t){return `<div class="tabs-m"><button class="btn small ${t==="write"?"":"ghost"}" data-t="write">${D.nb?"Write":"About"}</button><button class="btn small ${t==="verses"?"":"ghost"}" data-t="verses">Verses</button></div>`}
function wireTabs(){document.querySelectorAll(".tabs-m button").forEach(b=>b.onclick=()=>{nbEl.dataset.tab=b.dataset.t;document.querySelectorAll(".tabs-m").forEach(t=>t.querySelectorAll("button").forEach(x=>x.classList.toggle("ghost",x.dataset.t!==b.dataset.t)))})}
function buildPages(){
  const L=$("#pgL"),R=$("#pgR");
  if(D.nb&&D.nb.kind==="ramadan"){buildRamPages();return}
  if(D.nb){
    const nb=D.nb,e=nb.entries[D.ei];
    L.innerHTML=tabsHtml("write")+`<div class="pghead"><div class="sticky"><input id="ttl" type="text" maxlength="30" value="${esc(nb.title)}" aria-label="Notebook title"></div><div class="pgnav"><button class="btn small ghost" id="prev" aria-label="Previous page" ${D.ei?"":"disabled"}>&lsaquo;</button><span class="note" style="font-style:normal">Page ${D.ei+1} of ${nb.entries.length}</span><button class="btn small ghost" id="next" aria-label="Next page" ${D.ei<nb.entries.length-1?"":"disabled"}>&rsaquo;</button><button class="btn small ghost" id="addpg">+ Page</button></div></div>
    <textarea id="paper" class="paper ${nb.blank?"blank":""}" maxlength="20000" placeholder="What's been on your mind lately? Write it down. Take your time." aria-label="Your page" spellcheck="true">${esc(e.text)}</textarea>
    <div class="pgfoot"><button class="btn small" id="find">Find verses</button><button class="btn small ghost" id="done">Done</button><button class="btn small ghost" id="lines">${nb.blank?"Add lines":"Blank page"}</button><button class="btn small ghost" id="delpg">Delete page</button><button class="btn small ghost" id="delnb">Delete notebook</button><span class="saved" id="saved" aria-live="polite">Saved on this device</span></div>`;
    R.innerHTML=tabsHtml("verses")+`<div class="pghead"><h3>Your Quranic exploration</h3><div class="seg" id="ordseg" role="group" aria-label="Order of the verses" hidden><button data-o="match">Best match</button><button data-o="surah">Surah order</button></div></div><div id="rbody" class="results"></div>`;
    wireTabs();wireNotebook();renderRight();
  }else{
    const t=D.topic;
    L.innerHTML=tabsHtml("write")+`<div class="pghead"><h3 style="font-size:32px">${esc(t.title)}</h3></div><p style="font-family:var(--disp);font-size:19px;margin:6px 0 14px 18px">${esc(t.desc)}</p><p style="margin-left:18px">This book is a starting point. The verses on the next page are found by searching the text of the Quran for this theme, so each one comes straight from the dataset. Use <b>Save</b> on a verse and it stays at the top of this book. The rest are listed in the order of the surahs.</p><p class="note" style="margin-left:18px">${NOTE}</p><div class="pgfoot"><button class="btn small ghost" id="done">Back to bookshelf</button></div>`;
    R.innerHTML=tabsHtml("verses")+`<div class="pghead"><h3>Verses on ${esc(t.title.toLowerCase())}</h3></div><div id="rbody" class="results"></div>`;
    wireTabs();$("#done").onclick=closeDesk;
    D.ids=null;topicMore(true);
  }
}
/* ---------- saved verses: they always come first inside a book ---------- */
const bookKeyOf=d=>d.nb?"n:"+d.nb.id:"t:"+d.topic.id;
const isSaved=(bk,key)=>(saved[bk]||[]).includes(key);
const savedIdx=bk=>(saved[bk]||[]).map(k=>VM[k]).filter(i=>i!=null).sort((a,b)=>a-b);
function savedSection(bk,rich){
  const sv=savedIdx(bk);
  if(!sv.length)return"";
  return `<div class="sec-h"><span>Saved</span><span class="n">${sv.length}</span><span class="o">in surah order</span></div>`+sv.map(i=>verseCard(DATA.v[i][0],DATA.v[i][1],null,(rich||{})[DATA.v[i][0]+":"+DATA.v[i][1]],bk)).join("");
}
function onSaveClick(e){
  const b=e.target.closest&&e.target.closest(".savebtn");if(!b||!D)return;
  const bk=bookKeyOf(D),key=b.dataset.k;
  const list=saved[bk]||(saved[bk]=[]);
  const i=list.indexOf(key);
  if(i>=0){list.splice(i,1);if(!list.length)delete saved[bk]}else list.push(key);
  saveSaved();
  /* keep the reader's place: the card that was below this one stays where it was on screen */
  const rb=$("#rbody"),st=rb?rb.scrollTop:0;
  let anchor=null,off=0;
  if(rb){
    let n=b.closest(".verse");n=n&&n.nextElementSibling;
    while(n&&!n.querySelector(".savebtn"))n=n.nextElementSibling;
    if(n){anchor=n.querySelector(".savebtn").dataset.k;off=n.getBoundingClientRect().top-rb.getBoundingClientRect().top}
  }
  if(D.nb)renderRight();else renderTopicBook();
  const r2=$("#rbody");
  if(r2){
    r2.scrollTop=st;
    const el=anchor&&r2.querySelector(`.savebtn[data-k="${anchor}"]`);
    const card=el&&el.closest(".verse");
    if(card)r2.scrollTop+=card.getBoundingClientRect().top-r2.getBoundingClientRect().top-off;
  }
  toast(i>=0?"Removed from this book":"Saved. It is now at the top of this book.");
}
function renderTopicBook(){
  const rb=$("#rbody");if(!rb||!D||!D.topic)return;
  const bk=bookKeyOf(D),svSet=new Set(savedIdx(bk));
  const rest=(D.ids||[]).filter(i=>!svSet.has(i)).sort((a,b)=>a-b);
  rb.innerHTML=savedSection(bk)
    +(rest.length?`<div class="sec-h"><span>${svSet.size?"More verses":"Verses"}</span><span class="o">in surah order</span></div>`:"")
    +rest.map(i=>verseCard(DATA.v[i][0],DATA.v[i][1],null,null,bk)).join("")
    +`<button class="btn small ghost" id="more" style="color:#2B2320">Show 12 more</button>`;
  $("#more").onclick=()=>{$("#more").textContent="Looking…";topicMore(false)};
}
function topicMore(first){
  const rb=$("#rbody");if(first)rb.innerHTML=loadingHtml();
  ready().then(()=>{
    if(!D||!D.topic)return;
    const have=first?[]:D.ids;
    const r=runFind("",[D.topic.id],have.length,12);
    D.ids=have.concat(r.ids);
    renderTopicBook();
    if(!first&&!r.ids.length){$("#more").textContent="That is everything for now";$("#more").disabled=true}
    if(first){recent.unshift({k:"topic",q:D.topic.title,date:Date.now()});saveRecent();drawRecent()}
  });
}

/* ---------- notebook wiring ---------- */
function flashSaved(){const s=$("#saved");if(!s)return;s.classList.add("on");clearTimeout(flashSaved.t);flashSaved.t=setTimeout(()=>s.classList.remove("on"),1400)}
function commitText(d,final){
  const p=$("#paper");if(!p||!d.nb)return;
  const e=d.nb.entries[d.ei];if(!e)return;
  e.text=p.value;
  if(final&&d.nb.auto&&e.text.trim()&&d.nb.title==="Untitled")d.nb.title=titleFor(e.text);
  saveNB();
}
function wireNotebook(){
  const nb=D.nb,entry=()=>nb.entries[D.ei];
  $("#paper").oninput=e=>{entry().text=e.target.value;clearTimeout(saveT);saveT=setTimeout(()=>{saveNB();flashSaved()},500)};
  $("#ttl").oninput=e=>{nb.title=e.target.value.trim()||"Untitled";nb.auto=false;saveNB();$("#covertitle").textContent=nb.title;flashSaved()};
  const jump=i=>{commitText(D,false);D.ei=i;buildPages();nbEl.classList.add("show")};
  $("#prev").onclick=()=>jump(D.ei-1);
  $("#next").onclick=()=>jump(D.ei+1);
  $("#addpg").onclick=()=>{commitText(D,false);nb.entries.push({id:uid(),text:"",date:Date.now(),themes:[],ids:[],pick:null,why:{}});saveNB();jump(nb.entries.length-1);$("#paper").focus()};
  $("#lines").onclick=()=>{nb.blank=!nb.blank;saveNB();$("#paper").classList.toggle("blank",nb.blank);$("#lines").textContent=nb.blank?"Add lines":"Blank page"};
  $("#done").onclick=closeDesk;
  document.querySelectorAll("#ordseg button").forEach(b=>b.onclick=()=>{nb.order=b.dataset.o;saveNB();renderRight()});
  $("#find").onclick=()=>findForEntry();
  $("#delpg").onclick=()=>{
    if(nb.entries.length<2){toast("This is the only page. Delete the notebook instead.");return}
    ask("<h3>Delete this page?</h3><p>The page and its verses will be removed from this device.</p>",[{label:"Keep it",cls:"ghost"},{label:"Delete page",cls:"danger",fn:()=>{nb.entries.splice(D.ei,1);D.ei=Math.max(0,D.ei-1);saveNB();buildPages();nbEl.classList.add("show")}}]);
  };
  $("#delnb").onclick=()=>ask(`<h3>Delete “${esc(nb.title)}”?</h3><p>The whole notebook and its pages will be removed from this device. This can't be undone.</p>`,[{label:"Keep it",cls:"ghost"},{label:"Delete notebook",cls:"danger",fn:()=>{
    notebooks=notebooks.filter(n=>n!==nb);recent=recent.filter(r=>r.id!==nb.id);delete saved["n:"+nb.id];saveNB();saveRecent();saveSaved();
    const from=D.from;D=null;deskEl.classList.remove("on");lock(false);if(from)from.classList.remove("ghosted");
    drawShelf();drawRecent();toast("Notebook deleted");
  }}]);
}
const idxOf=e=>e.ids.map(([s,v])=>VM[s+":"+v]);
async function findForEntry(pick){
  const nb=D.nb,e=nb.entries[D.ei];
  commitText(D,true);
  const tt=$("#ttl");if(tt)tt.value=nb.title;
  $("#covertitle").textContent=nb.title;
  const q=queryOf(nb,e);
  if(!q.trim()){toast("Write a little first, or choose how you feel.");return}
  $("#rbody").innerHTML=loadingHtml(pick?"":"Reading your page and looking for close matches");nbEl.dataset.tab="verses";
  await ready();
  let res=pick?null:await smartFind(q,null);
  if(!D||D.nb!==nb)return;
  if(res){e.mode=res.mode||"claude";e.rich=res.rich||null;e.themes=res.themes;e.pick=null;e.summary=res.summary;e.ids=res.ids.map(i=>[DATA.v[i][0],DATA.v[i][1]]);e.why=res.why}
  else{const r=runFind(q,pick?[pick]:[],0,8);if(!pick){e.themes=r.themes;e.rich=null}e.pick=pick||null;e.mode=pick?"theme":"local";e.summary="";e.why={};e.ids=r.ids.map(i=>[DATA.v[i][0],DATA.v[i][1]])}
  saveNB();
  recent=recent.filter(x=>!(x.k==="nb"&&x.id===nb.id));
  recent.unshift({k:"nb",id:nb.id,title:nb.title,date:Date.now()});saveRecent();drawRecent();
  renderRight();flashSaved();
}
function renderRight(){
  const rb=$("#rbody");if(!rb||!D||!D.nb)return;
  const nb=D.nb,e=nb.entries[D.ei],bk="n:"+nb.id,ro=false;
  const draw=()=>{
    if(!D||D.nb!==nb||!$("#rbody"))return;
    const rich=(e.rich&&e.rich.v)||{};
    const svSet=new Set(savedIdx(bk));
    let rest=idxOf(e).filter(i=>i!=null&&!svSet.has(i));
    const bySurah=nb.order==="surah";
    if(bySurah)rest.sort((a,b)=>a-b);
    const seg=$("#ordseg");
    if(seg){seg.hidden=rest.length<2;seg.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String((b.dataset.o==="surah")===bySurah)))}
    let h=savedSection(bk,rich);
    if(!e.ids.length){
      h+=ro?`<p style="color:#6b5d50">Nothing was searched for this day.</p>`:`<p style="color:#6b5d50">${nb.kind==="ramadan"?"Write a little or tick how you feel, then tap <b>Find verses</b>.":"Write a little, then tap <b>Find verses</b>."} Your words stay exactly as you wrote them. The verses show up here, on their own page.${svSet.size?" Verses you saved from this book are kept at the top.":""}</p>`;
    }else{
      const chips=e.themes&&e.themes.length?`<div class="chips" role="group" aria-label="Themes">${e.themes.map(k=>`<button class="chip ${e.pick===k?"sel":""}" data-k="${k}">${THEMES[k].label}</button>`).join("")}</div>`:`<p class="note">No clear theme stood out, so these come from your own words.</p>`;
      const bd=e.mode==="saved"?"Verses matched to this page":e.mode==="server"?"Matched to your words using QURIO's sources":e.mode==="claude"?"Matched to your words with Claude":e.mode==="theme"?"Verses for this theme. Tap it again to go back.":"Keyword match. Claude matching wasn't available here.";
      h+=chips+`<div class="badge">${bd}${e.summary?` · Reading this as: ${esc(e.summary)}`:""}</div>`+richBlock(e.pick?null:e.rich);
      if(rest.length)h+=`<div class="sec-h"><span>${svSet.size?"More verses":"Verses"}</span><span class="o">${bySurah?"in surah order":"best match first"}</span></div>`;
      h+=rest.map(i=>{const k=DATA.v[i][0]+":"+DATA.v[i][1];return verseCard(DATA.v[i][0],DATA.v[i][1],(e.why||{})[k],rich[k],bk)}).join("")
        +(ro?"":`<button class="btn small ghost" id="more" style="color:#2B2320">Show more</button>`)+`<p class="note">${NOTE}</p>`;
    }
    rb.innerHTML=h;
    if(ro)rb.querySelectorAll(".chip").forEach(c=>c.disabled=true);else rb.querySelectorAll(".chip").forEach(c=>c.onclick=()=>findForEntry(e.pick===c.dataset.k?null:c.dataset.k));
    const more=$("#more");
    if(more)more.onclick=async()=>{
      const ex=new Set(idxOf(e));let res=null;
      $("#more").textContent="Looking…";
      if((e.mode==="claude"||e.mode==="server")&&!e.pick)res=await smartFind(queryOf(nb,e),ex);
      if(!D)return;
      if(res){e.ids=e.ids.concat(res.ids.map(i=>[DATA.v[i][0],DATA.v[i][1]]));e.why=Object.assign(e.why||{},res.why);if(res.rich){e.rich=e.rich||{v:{}};Object.assign(e.rich.v,res.rich.v)}}
      else{const r=runFind(queryOf(nb,e),e.pick?[e.pick]:(e.themes||[]),0,6,ex);e.ids=e.ids.concat(r.ids.map(i=>[DATA.v[i][0],DATA.v[i][1]]))}
      saveNB();renderRight();
    };
  };
  if(VM)draw();else{rb.innerHTML=loadingHtml();ready().then(draw)}
}

/* ---------- free topic search ---------- */
let tState=null;
async function topicSearch(q,more){
  q=q.trim();if(!q)return;
  const box=$("#tres");
  if(!more){tState={q,ids:[],why:{},mode:"local",summary:"",themes:[],rich:null};box.innerHTML=`<div class="in" style="padding-block:50px">${loadingHtml("Looking through the pages")}</div>`;recent.unshift({k:"topic",q,date:Date.now()});saveRecent();drawRecent();box.scrollIntoView({behavior:RM.matches?"auto":"smooth",block:"start"})}
  await ready();
  const ex=new Set(tState.ids);
  let res=null;
  if(!more||tState.mode==="claude"||tState.mode==="server")res=await smartFind(q,more?ex:null);
  if(res){tState.mode=res.mode||"claude";tState.ids=tState.ids.concat(res.ids);Object.assign(tState.why,res.why);if(!more){tState.summary=res.summary;tState.themes=res.themes;tState.rich=res.rich||null}else if(res.rich){tState.rich=tState.rich||{v:{}};Object.assign(tState.rich.v,res.rich.v)}}
  else{
    const th=themesFor(q),tt=[...new Set(th.flatMap(k=>THEMES[k].q))];
    const ids=search(tt.length?[]:termsFrom(q),tt,more?6:8,0,ex);
    tState.ids=tState.ids.concat(ids);if(!more){tState.themes=th;tState.mode="local"}
  }
  const t=tState;
  box.innerHTML=`<div class="in" style="padding-block:50px 70px"><h2>What the Quran says about “${esc(q)}”</h2>
    <p class="muted" style="margin:8px 0">${esc(badgeFor(t.mode))}${t.summary?` · Reading this as: ${esc(t.summary)}`:""}</p>
    ${t.themes.length?`<div class="chips">${t.themes.map(k=>`<span class="chip">${THEMES[k].label}</span>`).join("")}</div>`:""}
    ${t.rich?`<div class="richwrap">${richBlock(t.rich)}</div>`:""}${t.ids.length?`<div class="tgrid">${t.ids.map(i=>verseCard(DATA.v[i][0],DATA.v[i][1],t.why[DATA.v[i][0]+":"+DATA.v[i][1]],(t.rich&&t.rich.v||{})[DATA.v[i][0]+":"+DATA.v[i][1]])).join("")}</div><p style="margin-top:28px"><button class="btn" id="tmore">Keep exploring</button></p>`:`<p class="muted">Nothing close turned up. Try a single word like “patience” or “family”.</p>`}
    <p class="note muted" style="color:var(--ink2)">${NOTE}</p></div>`;
  $("#tmore")&&($("#tmore").onclick=()=>{$("#tmore").textContent="Looking…";topicSearch(t.q,true)});
}

/* ---------- recent and settings ---------- */
function drawRecent(){
  const box=$("#recentBox");
  box.innerHTML="<h3>Recent explorations</h3>";
  const items=recent.filter(r=>r.k==="topic"||notebooks.some(n=>n.id===r.id)).slice(0,12);
  if(!items.length){box.insertAdjacentHTML("beforeend",`<p class="muted" style="margin:0">Nothing here yet. Open a notebook or a topic book and it will show up.</p>`);return}
  items.forEach(r=>{
    const row=document.createElement("div");row.className="rrow";
    const nbk=r.k==="nb"?notebooks.find(n=>n.id===r.id):null;
    row.innerHTML=`<div><b>${esc(nbk?nbk.title:r.q)}</b><div class="muted" style="font-size:13px">${r.k==="nb"?"Notebook":"Topic"} · ${dateStr(r.date)}</div></div>`;
    const b=document.createElement("button");b.className="btn small";b.textContent=r.k==="nb"?"Open notebook":"Explore";
    b.onclick=()=>{
      if(nbk){const room=nbk.kind==="ramadan"?"ramadan":"shelf";$("#"+room).scrollIntoView({behavior:"auto"});const i=nbk.kind==="ramadan"?ramTodayIndex(nbk):-1;setTimeout(()=>openDesk({nb:nbk,ei:i>0?i:0,from:document.querySelector(`#shelfHost .book[data-id="${nbk.id}"],#ramJ .book[data-id="${nbk.id}"]`)}),50)}
      else{$("#topics").scrollIntoView({behavior:"auto"});$("#tqi").value=r.q;topicSearch(r.q)}
    };
    row.append(b);box.append(row);
  });
}
function drawWho(){
  const w=$("#who");if(!w)return;
  if(!ME){w.hidden=true;return}
  w.hidden=false;
  w.innerHTML=`<span class="av" aria-hidden="true">${esc(firstName()[0]||"?").toUpperCase()}</span><span class="nm">${esc(firstName())}</span><button id="signout">Sign out</button>`;
  $("#signout").onclick=signOut;
}
async function signOut(){
  try{await pushNow(true)}catch(e){}
  try{await fetch("/api/auth/logout",{method:"POST"})}catch(e){}
  location.replace("/login.html");
}
function drawProfile(){
  const th=localStorage.getItem("qurio.theme")||"auto";
  const box=$("#profile");
  const acct=ME?`<div class="rrow"><div><b>Account</b><div class="muted" style="font-size:13px">Signed in as ${esc(ME.displayName)} (${esc(ME.username)})</div></div><button class="btn small ghost" id="so2">Sign out</button></div>
  <div class="rrow"><div><b>Keep notebooks in your account</b><div class="muted" style="font-size:13px">${syncOn()?"On. Notebooks and saved verses are stored on this QURIO server under your account, so they follow you to other devices.":"Off. Notebooks and saved verses stay only in this browser."} <span id="syncmsg">${esc(syncMsg)}</span></div></div><button class="btn small ${syncOn()?"ghost":""}" id="syncbtn">${syncOn()?"Turn off":"Turn on"}</button></div>`
    :`<div class="rrow"><div><b>Not signed in</b><div class="muted" style="font-size:13px">The server could not be reached, so notebooks are saved only in this browser.</div></div></div>`;
  box.innerHTML=`<h3>Settings</h3><p class="muted" style="margin:0">Only when you tap Find verses, and only if you allow it below, the text of that page is sent to QURIO’s server to match verses and find sources. It is not stored there by the matching service.</p>${acct}
  <div class="rrow"><div><b>Send text to QURIO’s server</b><div class="muted" style="font-size:13px">${hasConsent()?"Allowed. Used only when you tap Find verses.":"Off. Matching stays on this device."}</div></div><button class="btn small ${hasConsent()?"ghost":""}" id="cons">${hasConsent()?"Turn off":"Allow"}</button></div>
  <div class="rrow"><div><b>Look</b><div class="muted" style="font-size:13px">You can also click the lamp at the top of the page.</div></div><div class="menu">${["auto","light","dark"].map(t=>`<button class="btn small ${th===t?"":"ghost"}" data-th="${t}">${t[0].toUpperCase()+t.slice(1)}</button>`).join("")}</div></div>
  <div class="rrow"><div><b>Delete everything</b><div class="muted" style="font-size:13px">${notebooks.length} notebook${notebooks.length===1?"":"s"} and ${Object.values(saved).reduce((n,a)=>n+a.length,0)} saved verse${Object.values(saved).reduce((n,a)=>n+a.length,0)===1?"":"s"}</div></div><button class="btn small danger" id="wipe">Delete all</button></div>`;
  $("#cons").onclick=()=>{setConsent(!hasConsent());consentAsked=false;drawProfile()};
  const so=$("#so2");if(so)so.onclick=signOut;
  const sb=$("#syncbtn");if(sb)sb.onclick=()=>{const on=!syncOn();store.set("sync",on);if(on)pushNow();drawProfile()};
  box.querySelectorAll("[data-th]").forEach(b=>b.onclick=()=>{applyTheme(b.dataset.th);drawProfile()});
  $("#wipe").onclick=()=>ask("<h3>Delete all notebooks and saved verses?</h3><p>Every notebook, page, saved verse and recent search will be removed from this device and from your account. This can't be undone.</p>",[{label:"Keep them",cls:"ghost"},{label:"Delete all",cls:"danger",fn:()=>{notebooks=[];recent=[];saved={};saveNB();saveRecent();saveSaved();drawShelf();drawRecent();drawProfile();$("#greet").textContent=greetText();toast("Everything deleted")}}]);
}

/* ---------- start ---------- */
addEventListener("keydown",e=>{if(e.key==="Escape"){if($("#dlg").classList.contains("on")){$("#dlg").classList.remove("on");const f=ASK_ESC;ASK_ESC=null;f&&f()}else if(D)closeDesk()}});
function layoutAll(){drawHero();drawStoryShelf();measureStory();if(!D){drawShelf();drawTopics();drawRamadan()}onScroll()}
let rz=null;addEventListener("resize",()=>{if(!started)return;clearTimeout(rz);rz=setTimeout(layoutAll,200)});
deskEl.addEventListener("click",onSaveClick);
addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden"&&ME&&pushT){pushNow(true)}});
addEventListener("pagehide",()=>{if(ME&&pushT)pushNow(true)});
function startApp(){
  started=true;
  $("#greet").textContent=greetText();
  syncLamp();drawWho();drawRecent();ramInit();drawProfile();fillStoryBook();layoutAll();fillStoryVerse();
  document.fonts&&document.fonts.ready.then(()=>{measureStory();onScroll()});
}
boot();
