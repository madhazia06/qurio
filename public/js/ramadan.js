"use strict";
/* ---------- Ramadan: calendar, daily journal, topic books, look back ---------- */
const RAM_MOODS=[
  ["grateful","Grateful","#E8A838"],["peaceful","Peaceful","#6FA3D6"],["hopeful","Hopeful","#8FB580"],["tired","Tired","#A08FD0"],
  ["hungry","Hungry","#E8735A"],["distracted","Distracted","#9A9AA2"],["emotional","Emotional","#E58FA6"],["struggling","Struggling","#3F5568"]
];
const MOOD_BY=Object.fromEntries(RAM_MOODS.map(m=>[m[0],m]));
const DAYMS=864e5;
const pad2=n=>String(n).padStart(2,"0");
const isoOf=d=>`${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
const fromIso=s=>{const [y,m,d]=String(s).split("-").map(Number);return new Date(y,m-1,d)};
const midnight=d=>new Date(d.getFullYear(),d.getMonth(),d.getDate());
const addDays=(d,n)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+n);
const daysBetween=(a,b)=>Math.round((midnight(b)-midnight(a))/DAYMS);
const longDate=d=>d.toLocaleDateString(undefined,{weekday:"long",day:"numeric",month:"long",year:"numeric"});

/* Hijri dates come from the browser's Umm al-Qura calendar. Countries that follow local moon sighting can start a day later, so the start date can be changed. */
const HJ=(()=>{try{return new Intl.DateTimeFormat("en-u-ca-islamic-umalqura",{day:"numeric",month:"numeric",year:"numeric"})}catch(e){return null}})();
function hijri(d){
  if(!HJ)return null;
  const o={};for(const p of HJ.formatToParts(d))if(p.type!=="literal")o[p.type]=parseInt(p.value,10);
  return o.year&&o.month&&o.day?o:null;
}
function computedStart(today){
  if(!HJ)return null;
  for(let i=-34;i<=420;i++){
    const d=addDays(today,i),h=hijri(d);
    if(h&&h.month===9&&h.day===1&&daysBetween(d,today)<=33)return d;
  }
  return null;
}
function ramStart(){
  const today=midnight(new Date()),c=computedStart(today),o=store.get("ram",null);
  if(o&&o.start){const od=fromIso(o.start);if(!c||Math.abs(daysBetween(c,od))<=4)return od}
  return c;
}
const ramYearOf=d=>d.getFullYear();
function ramPhase(){
  const start=ramStart();if(!start)return {phase:"unknown"};
  const n=daysBetween(start,midnight(new Date()))+1;
  if(n<1)return {phase:"before",start,n};
  if(n<=30)return {phase:"during",start,n};
  return {phase:"eid",start,n:31};
}
const ramJournals=()=>notebooks.filter(n=>n.kind==="ramadan").sort((a,b)=>b.year-a.year);
const findRamJournal=y=>notebooks.find(n=>n.kind==="ramadan"&&n.year===y);
const blankRamEntry=i=>({id:uid(),day:i+1,text:"",mood:[],date:Date.now(),themes:[],ids:[],pick:null,why:{}});
function ensureRamJournal(){
  const start=ramStart();if(!start)return null;
  let nb=findRamJournal(ramYearOf(start));
  if(!nb){
    const h=hijri(start);
    nb={id:uid(),kind:"ramadan",title:"Ramadan "+ramYearOf(start),year:ramYearOf(start),hijri:h?h.year:null,start:isoOf(start),icon:"ramadan",ci:9,w:54,h:176,k:1,created:Date.now(),entries:Array.from({length:31},(_,i)=>blankRamEntry(i))};
    notebooks.push(nb);saveNB();
  }
  return nb;
}
/* the evening of days 20, 22, 24, 26 and 28 begins the odd nights 21 to 29 (the night comes before its day) */
function dayInfo(nb,day){
  const d=addDays(fromIso(nb.start),day-1);
  const g=d.toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short",year:"numeric"});
  const hy=nb.hijri?" "+nb.hijri:"";
  if(day>=31)return {title:"Eid al-Fitr",sub:`1 Shawwal${hy} · ${g}`,ten:false,night:0};
  const ten=day>=20&&day<=29;
  return {title:`Day ${day} of Ramadan`,sub:`${day} Ramadan${hy} · ${g}`,ten,night:ten&&day%2===0?day+1:0};
}
const ordinal=n=>{const s=["th","st","nd","rd"],v=n%100;return n+(s[(v-20)%10]||s[v]||s[0])};
const RAM_PROMPTS=["How did the fast feel today, in your body and in your heart?","What are you grateful for at iftar tonight?","What pulled your attention away today, and what brought you back?","Who do you want to make dua for tonight?","One thing you want to do better tomorrow.","What did you read or hear from the Quran today?","Something small that made today easier.","What is on your heart that you haven't said out loud?"];
function ramPrompt(day){
  if(day>=31)return "How does the end of this month feel? What do you want to carry forward?";
  if(day>=20&&day<=29&&day%2===0)return "Tonight may be one of the odd nights. What dua do you want to make?";
  return RAM_PROMPTS[(day-1)%RAM_PROMPTS.length];
}
function ramTodayIndex(nb){
  const n=daysBetween(fromIso(nb.start),midnight(new Date()))+1;
  if(n<1||n>33)return -1;
  return Math.min(n,31)-1;
}
const moodSentence=e=>(e.mood&&e.mood.length)?"Feeling: "+e.mood.join(", ")+".":"";
/* what gets matched against the Quran: the page text plus the feelings ticked for the day */
const queryOf=(nb,e)=>nb.kind==="ramadan"?[e.text.trim(),moodSentence(e)].filter(Boolean).join("\n"):e.text;

/* ---------- topics for Ramadan (each one searches the Quran text, nothing is written by hand) ---------- */
const RAM_TOPICS=[
  ["fasting","Fasting","What the fast is for, and what it asks of you."],
  ["ramsabr","Patience Through Hunger","Staying steady when the day is long."],
  ["dua","Dua","Calling out, and the promise that it is heard."],
  ["qadr","Night of Decree","The night better than a thousand months."],
  ["charity","Charity","Giving, feeding and looking after others."],
  ["ramquran","The Quran","The month it came down, and what it does for the heart."],
  ["ramforgive","Forgiveness at Dawn","Asking, returning and being forgiven."],
  ["taqwa","Taqwa","Being mindful of Allah in the small things."],
  ["eid","Eid and Thanks","Completing the month and giving thanks."]
].map((t,i)=>({id:t[0],title:t[1],desc:t[2],group:"Ramadan topics",ci:(i*3+2)%TONES.length,w:44+((i*7)%5)*3,h:142+((i*11)%6)*9,k:1+(i%3)}));

/* ---------- journals that arrive filled in (added once to a test account, then they behave like any other journal) ---------- */
function makeSeed(year,hijriYear,startIso,ci,rows){
  const st=fromIso(startIso);
  const entries=Array.from({length:31},(_,i)=>({id:uid(),day:i+1,text:"",mood:[],date:addDays(st,i).getTime()+43200000,themes:[],ids:[],pick:null,why:{}}));
  rows.forEach(([day,text,mood,verses,themes,summary])=>{
    const e=entries[day-1];
    e.text=text;e.mood=mood;e.themes=themes;e.summary=summary;e.mode="saved";
    e.ids=verses.map(v=>v[0].split(":").map(Number));
    verses.forEach(v=>{e.why[v[0]]=v[1]});
  });
  return {id:uid(),kind:"ramadan",title:"Ramadan "+year,year,hijri:hijriYear,start:startIso,icon:"ramadan",ci,w:52,h:170,k:1,created:addDays(st,30).getTime(),seedv:2,entries};
}
const WHYS={"2:183":"Might speak to why the fast is asked of us.","2:184":"May speak to ease for those who are unwell.","2:185":"May speak to ease being the intention, and to giving thanks at the end.","2:186":"Might speak to Allah being near and answering.","2:152":"May speak to remembering and being remembered.","2:153":"May speak to help through patience and prayer.","2:155":"Might speak to being tested, with good news for the patient.","2:156":"May speak to loss, and returning to Allah.","2:286":"Might speak to a soul not being burdened beyond what it can carry.","94:5":"May speak to ease arriving with hardship.","94:6":"Might speak to the promise of ease, repeated.","94:7":"May speak to standing up for worship after finishing your work.","65:3":"Might speak to provision from where we don't expect.","14:7":"May speak to gratitude and increase.","13:28":"Might speak to hearts finding calm in remembrance.","17:82":"May speak to the Quran as healing and mercy.","17:24":"Might speak to mercy and humility toward parents.","40:60":"May speak to calling upon Allah and being answered.","49:10":"Might speak to the bond between believers and making peace.","4:110":"May speak to forgiveness after a wrong.","51:18":"Might speak to asking forgiveness before dawn.","39:53":"May speak to never despairing of mercy.","97:3":"Might speak to the worth of the Night of Decree.","3:134":"May speak to holding back anger and pardoning people.","3:139":"Might speak to not losing heart.","50:16":"May speak to Allah being nearer than we think.","30:21":"Might speak to tranquility and mercy between spouses.","25:74":"May speak to asking for comfort in one's family.","76:9":"Might speak to giving for Allah's sake alone.","20:25":"May speak to asking for an open heart before a task.","20:26":"Might speak to asking for ease in a task.","59:10":"May speak to asking for a heart free of resentment."};
const V=(...ks)=>ks.map(k=>[k,WHYS[k]]);
const mother2026=()=>makeSeed(2026,1447,"2026-02-19",7,[
    [1,"First Ramadan with the baby. I fasted, but I mostly stood in the kitchen at 4 am rocking her with one arm and stirring oats with the other. I'm not sure what this month looks like for me yet.",["tired","hopeful"],[["2:185","May speak to ease being the intention for this month."],["2:286","Might speak to not being burdened beyond capacity."]],["hardship","hope"],"a first Ramadan with a newborn"],
    [3,"Slept in two-hour pieces. Missed taraweeh again. I keep feeling I'm doing this month wrong.",["tired","struggling"],[["2:286","May speak to what a soul is able to carry."],["94:5","Might speak to ease arriving with hardship."],["2:153","Could speak to seeking help through patience and prayer."]],["hardship","patience"],"exhaustion and a feeling of falling short"],
    [6,"Prayed two rakah on the prayer mat with her asleep on my shoulder. It was the calmest I've felt all week.",["peaceful","grateful"],[["13:28","May speak to hearts finding rest in remembrance."],["25:74","Might speak to asking for comfort in the family."]],["calm","family"],"calm in a short prayer"],
    [9,"My mother called to say she'd been making dua for me every night. I cried at my desk. I didn't know how much I needed to hear it.",["emotional","grateful"],[["17:24","May speak to mercy for parents."],["31:14","Might speak to a mother's care and weakness upon weakness."]],["family","mercy"],"a mother's dua"],
    [12,"Hunger isn't the hard part this year. Being needed every hour is. I caught myself irritable and snapped at my husband, then apologised.",["tired","distracted"],[["3:134","May speak to restraining anger and pardoning."],["49:10","Might speak to making peace between people."]],["character","relationships"],"irritability and an apology"],
    [15,"Halfway. I finished one page of Quran today, only one, but I read it aloud to her and she went quiet and looked at me.",["hopeful","peaceful"],[["17:82","May speak to the Quran as healing and mercy."],["73:4","Might speak to reciting with measured recitation."]],["knowledge","calm"],"reading Quran aloud to the baby"],
    [19,"A hard day. She was unwell and I was frightened. We went to the clinic at iftar time and I broke my fast with water in the car.",["struggling","emotional"],[["2:155","May speak to being tested, with good news for the patient."],["65:3","Might speak to trust and provision."],["94:6","Could speak to ease with hardship."]],["hardship","trust"],"a scare and a rushed iftar"],
    [20,"She's better. Last ten nights tomorrow. I won't be able to stand for hours but I'll do what I can, sitting if I need to.",["hopeful","grateful"],[["2:286","May speak to what a soul can bear."],["14:7","Might speak to gratitude and increase."],["40:60","Could speak to calling upon Allah."]],["gratitude","hope"],"relief and a modest plan for the last ten"],
    [24,"I made a list of duas on my phone and read it by the light of her night lamp, one hand on her back.",["peaceful","hopeful"],[["2:186","May speak to Allah being near and answering."],["25:74","Might speak to comfort in family."]],["prayer","hope"],"night duas beside the cot"],
    [27,"Not sure which night this is, and I decided it doesn't matter. I asked for forgiveness, for her health, for patience with myself.",["emotional","peaceful"],[["97:3","May speak to the night's value."],["39:53","Might speak to never despairing of mercy."],["51:18","Could speak to asking forgiveness before dawn."]],["forgiveness","calm"],"asking for forgiveness and patience"],
    [30,"Last fast. I'm sad, which surprised me. This month looked nothing like I planned and still felt full.",["grateful","emotional"],[["2:185","May speak to completing the month and giving thanks."],["14:7","Might speak to gratitude."]],["gratitude","fasting"],"a month that looked different and still felt full"],
    [31,"Eid. Her first one. Her tiny outfit, my mother's biryani, my husband holding her up to the window to see the sky. I'm so thankful.",["grateful","hopeful","emotional"],[["2:185","May speak to glorifying Allah for guidance."],["14:7","Might speak to gratitude."],["93:11","Could speak to speaking of your Lord's favour."]],["gratitude","family"],"Eid with the baby"]
  ]);
const worker2025=()=>makeSeed(2025,1446,"2025-03-01",5,[
    [1,"First fast done. The house smelled of pakoras and I almost cried at the first sip of water. I want this month to change something in me, not just my schedule.",["grateful","hopeful"],[["2:183","Might speak to why the fast is asked of us at all."],["2:185","May speak to the month itself, and to ease being the intention."]],["fasting","gratitude"],"a hopeful start to the month"],
    [2,"Headache by 3pm and a very short temper at work. I snapped at a colleague and felt terrible about it afterwards.",["tired","hungry"],[["3:134","May speak to holding back anger and pardoning people."],["2:153","Might speak to asking for help through patience and prayer."]],["character","patience"],"tiredness and a short temper"],
    [3,"Opened the Quran app and ended up scrolling for twenty minutes instead. Why is it so easy to be distracted right when I want to focus?",["distracted"],[["57:16","May speak to hearts being ready to soften at remembrance."],["13:28","Might speak to calm that comes through remembrance."],["33:41","May speak to remembering Allah often, in small ways."]],["prayer","character"],"distraction when trying to focus"],
    [5,"Tarawih tonight felt different. I stood next to an old uncle who was crying quietly and it softened something in me.",["peaceful","emotional"],[["17:109","Might speak to being moved to tears by the Quran."],["13:28","May speak to hearts finding rest."]],["prayer","calm"],"a moment of tenderness in prayer"],
    [7,"Missed my father today. This is the first Ramadan without him at the iftar table. I set his dates aside again out of habit.",["emotional","struggling"],[["2:156","May speak to grief and returning to Allah."],["2:155","Might speak to being tested, with good news for the patient."],["94:5","Could speak to ease arriving with hardship."],["93:3","Might speak to not being abandoned."]],["hardship","patience"],"grief at the iftar table"],
    [9,"Worked late, skipped suhoor and nearly broke my fast out of exhaustion. I didn't. A small win.",["tired"],[["2:185","May speak to ease being the intention for the month."],["2:286","Might speak to not being burdened beyond capacity."]],["hardship","fasting"],"exhaustion and a small win"],
    [12,"Finished juz 11. Slowly I'm starting to hear the Quran again, not just read it.",["hopeful","peaceful"],[["17:82","May speak to the Quran as healing and mercy."],["2:185","Might speak to the Quran being the point of the month."]],["knowledge","hope"],"hearing the Quran again"],
    [15,"Halfway. Called my sister who lives abroad and we laughed about how we used to fight over the last samosa.",["grateful","emotional"],[["14:7","Might speak to gratitude and increase."],["2:152","May speak to remembering and being remembered."]],["gratitude","family"],"gratitude for family"],
    [19,"A work deadline ate three days. My prayer felt rushed and my mind was somewhere else. I feel like I'm failing the second half.",["distracted","struggling","tired"],[["3:139","May speak to not losing heart."],["39:53","Might speak to never despairing of mercy."],["2:286","Could speak to what a soul is able to carry."],["94:5","May speak to ease coming with hardship."]],["hardship","hope"],"feeling behind in the second half"],
    [20,"The last ten start tonight. My plan: phone off after isha. I'll pray for my father, for patience, and for a job that doesn't drain me.",["hopeful"],[["2:186","May speak to Allah being near and answering."],["40:60","Might speak to calling upon Him."],["65:3","Could speak to provision from where we don't expect it."]],["prayer","provision"],"a plan for the last ten nights"],
    [22,"A quiet night. I cried in sujood for no reason I could name and felt lighter after.",["peaceful"],[["13:28","May speak to hearts finding calm."],["2:186","Might speak to nearness."],["97:3","Could speak to the value of the night."]],["calm","prayer"],"a quiet night and a lighter heart"],
    [26,"I stayed up until fajr for the first time in years. I asked forgiveness for things I'd stopped thinking about.",["grateful","emotional"],[["51:18","Might speak to asking forgiveness before dawn."],["39:53","May speak to not despairing of mercy."],["97:3","Could speak to the night's worth."]],["forgiveness","repentance"],"seeking forgiveness before dawn"],
    [29,"Almost over and I'm not ready. I want to keep these evenings.",["tired","grateful"],[["2:185","May speak to completing the month and giving thanks."],["14:7","Might speak to gratitude."]],["gratitude","fasting"],"not ready for it to end"],
    [31,"Eid. Prayed with Ammi and my brothers, then went to my father's grave with them. Sad and full at the same time. Grateful for every one of these days.",["grateful","hopeful","emotional"],[["2:185","May speak to completing the period and glorifying Allah."],["14:7","Might speak to being grateful."],["2:156","Could speak to returning to Allah in loss."]],["gratitude","hardship"],"Eid, grief and gratitude together"]
  ]);
const student2024m=()=>makeSeed(2024,1445,"2024-03-11",2,[
    [1,"My first Ramadan away from home. I cooked daal in a shared kitchen and had iftar alone with a video call playing in the background.",["emotional","hopeful"],[["2:186","May speak to Allah being near, wherever you are."],["2:183","Might speak to the fast as something shared across time."],["13:28","Could speak to the heart finding rest."]],["hope","calm"],"the first Ramadan away from home"],
    [3,"Lecture at 9, lab until 6, and nobody around me is fasting. It is quiet in a way I wasn't ready for.",["struggling"],[["2:153","May speak to help through patience and prayer."],["94:5","Might speak to ease with hardship."],["2:286","Could speak to what a soul can bear."]],["hardship","patience"],"loneliness and a heavy schedule"],
    [6,"Thirst is harder than hunger. I keep counting hours instead of praying. I'm trying to notice that.",["hungry","tired"],[["2:155","Might speak to being tested with hunger, and good news to the patient."],["2:153","May speak to patience and prayer."]],["ramsabr","patience"],"thirst and counting the hours"],
    [8,"Found a small masjid ten minutes away. A stranger handed me dates and said welcome, brother.",["grateful","peaceful"],[["49:10","May speak to the bond between believers."],["14:7","Might speak to gratitude."]],["gratitude","relationships"],"a stranger's welcome"],
    [11,"Exam week. I'm reading Quran in five-minute pieces between study blocks. Not enough, but not zero.",["distracted","tired"],[["94:7","May speak to standing up for worship after finishing your work."],["2:286","Might speak to not being burdened beyond capacity."]],["knowledge","prayer"],"small pieces of Quran during exams"],
    [14,"Missing Ammi's paratha at suhoor. I called home and she made me promise to eat properly.",["emotional"],[["17:24","May speak to mercy for parents."],["2:152","Might speak to remembering."]],["family","mercy"],"missing home and parents"],
    [18,"I passed my midterm after all the worry. I slept three hours straight and woke up early for suhoor. Grateful.",["hopeful","grateful"],[["65:3","May speak to provision from where we don't expect."],["14:7","Might speak to gratitude."]],["trust","gratitude"],"relief after worry"],
    [20,"We start the last ten with the little masjid community tonight. I made a long list of duas on my phone.",["peaceful","hopeful"],[["2:186","May speak to Allah answering."],["40:60","Might speak to calling upon Him."]],["prayer","hope"],"beginning the last ten nights"],
    [24,"I slipped into old habits late at night and felt ashamed and far away.",["struggling"],[["39:53","May speak to not despairing of mercy."],["4:110","Might speak to forgiveness after a wrong."]],["repentance","forgiveness"],"shame after slipping"],
    [26,"I prayed until my legs shook. I felt close, even this far from home.",["peaceful","hopeful"],[["97:3","May speak to the Night of Decree."],["13:28","Might speak to calm in remembrance."],["50:16","Could speak to Allah being near."]],["prayer","calm"],"feeling close to Allah"],
    [31,"Eid. A video call with the whole family at 5 am my time, then biryani with the students from the masjid. Home is also here, it turns out.",["grateful","emotional"],[["2:185","May speak to completing the month and giving thanks."],["14:7","Might speak to gratitude."]],["gratitude","family"],"Eid across two homes"]
  ]);

const grad2026=()=>makeSeed(2026,1447,"2026-02-19",7,[
  [1,"Ramadan begins and I still have no job offer. Eight applications this week, two rejections. I'm trying to treat the fast as a reset.",["struggling","hopeful"],V("65:3","94:5"),["trust","hardship"],"job hunting at the start of the month"],
  [4,"Interview tomorrow. I made dua after fajr and then couldn't sleep. I've done the preparing; the rest isn't mine to carry.",["hopeful","tired"],V("65:3","2:286"),["trust","hope"],"the night before an interview"],
  [8,"Rejected after the interview. I sat in the car for ten minutes. Then I went to taraweeh anyway and stood at the back.",["struggling","emotional"],V("94:5","94:6","2:153"),["hardship","patience"],"a rejection and going to taraweeh anyway"],
  [12,"Dad asked how it's going and I said fine. It isn't, but I didn't want to add to his worry. Small things: I prayed all five on time today.",["tired","grateful"],V("14:7","2:286"),["gratitude","family"],"keeping worry from Dad"],
  [17,"My friend Hamza got an offer. I was happy for him and jealous in the same breath. I asked Allah to take the jealousy out of my heart.",["emotional","distracted"],V("59:10","2:286"),["character","forgiveness"],"jealousy and happiness together"],
  [21,"Last ten. Phone on silent, job portals closed for the night. I asked for provision, for patience, for my parents.",["peaceful","hopeful"],V("2:186","65:3","17:24"),["prayer","trust"],"asking for provision and patience"],
  [27,"An email: second interview after Eid. I'm not celebrating yet, but I said alhamdulillah out loud in the empty room.",["grateful","hopeful"],V("14:7","94:6"),["gratitude","hope"],"a second interview"],
  [31,"Eid. Prayed with Dad and my brothers, then lunch at my uncle's. Whatever comes, I'm grateful for a month that made me slow down.",["grateful","peaceful"],V("2:185","14:7"),["gratitude","family"],"Eid and gratitude"]
]);
const nurse2025=()=>makeSeed(2025,1446,"2025-03-01",5,[
  [1,"First fast in a night-shift week. I'll break it on the ward between a medication round and charting. Dates in my pocket.",["hopeful","tired"],V("2:185","2:286"),["fasting","hardship"],"a first fast on night shift"],
  [5,"A patient thanked me today and I nearly cried. I was too tired to feel anything all week and then that.",["grateful","emotional"],V("14:7","76:9"),["gratitude","service"],"a patient's thanks"],
  [9,"Lost a patient tonight, an old man whose daughter wasn't there in time. I held his hand. I came home and couldn't pray for a while, then I did.",["struggling","emotional"],V("2:156","2:155","94:5"),["hardship","grief"],"losing a patient"],
  [13,"I sleep in the day and wake for iftar. My body doesn't know what time it is. I read the Quran in small bits in the break room.",["tired","distracted"],V("17:82","2:286"),["knowledge","hardship"],"reading in small bits between shifts"],
  [18,"Swapped a shift so I could pray taraweeh with my mum. We stood shoulder to shoulder and she held my hand through the whole qiyam.",["peaceful","grateful"],V("13:28","17:24"),["family","calm"],"praying beside my mother"],
  [23,"Hard shift. I snapped at a junior colleague. I apologised and she smiled and said we're all running on fumes.",["tired","struggling"],V("3:134","4:110"),["character","forgiveness"],"snapping and apologising"],
  [27,"I asked Allah to accept the small things: a held hand, a glass of water given, a late-night kindness.",["hopeful","peaceful"],V("97:3","2:186","51:18"),["prayer","hope"],"asking for small deeds to be accepted"],
  [31,"Eid morning after nights. I slept until eleven, then made my mum's kheer. A good, plain, grateful day.",["grateful","peaceful"],V("2:185","14:7"),["gratitude","family"],"a plain, grateful Eid"]
]);
const student2024f=()=>makeSeed(2024,1445,"2024-03-11",2,[
  [1,"Exams in three weeks and Ramadan starts today. My sisters made a timetable for the house: study, iftar duty, Quran, sleep (mostly).",["hopeful","tired"],V("2:183","94:7"),["knowledge","fasting"],"exams and Ramadan begin together"],
  [4,"I couldn't focus on chemistry and read the same page six times. A walk after asr cleared my head a little.",["distracted","tired"],V("20:25","20:26"),["knowledge","calm"],"struggling to focus before exams"],
  [8,"Made dua before my mock exam, rabbi ishrah li sadri. The mark wasn't great but I understood where I went wrong. That counts.",["hopeful"],V("20:25","20:26","94:6"),["knowledge","hope"],"a dua before a mock exam"],
  [12,"I fell out with my sister over the bathroom schedule, of all things. Silly, but it hurt. Later she left a bowl of fruit chaat outside my door.",["emotional","grateful"],V("49:10","3:134"),["family","relationships"],"a small quarrel and a kind gesture"],
  [16,"Half the month gone and I haven't read what I planned to. I feel behind.",["struggling","distracted"],V("2:286","3:139","39:53"),["hardship","hope"],"feeling behind"],
  [22,"Last ten. We turned off the TV and Abu led a small taraweeh in the lounge, just the five of us. I'll remember this.",["peaceful","grateful"],V("13:28","2:186"),["family","calm"],"taraweeh at home with my family"],
  [26,"I cried after isha for no reason. I think the exam stress was leaving. I asked for ease and forgiveness.",["emotional","peaceful"],V("94:5","51:18"),["hardship","forgiveness"],"stress leaving, asking for ease"],
  [31,"Eid. Henna on my hands, a new kameez, and exams two weeks away. I'm not afraid of them right now.",["grateful","hopeful"],V("2:185","94:6"),["gratitude","hope"],"a calm Eid before exams"]
]);
const carer2026=()=>makeSeed(2026,1447,"2026-02-19",8,[
  [1,"Mama's chemo cycle ended on Sunday. Ramadan starts and she wants to fast. The doctor said no. We argued quietly, then she laughed and said fine, you fast for me.",["emotional","hopeful"],V("2:184","2:185"),["family","fasting"],"a mother who wants to fast"],
  [5,"Iftar for two in the hospital cafeteria. She managed three bites of rice and I counted them. I'm ashamed of how I counted them.",["struggling","tired"],V("94:5","2:155"),["hardship","patience"],"counting bites at iftar"],
  [9,"She slept most of the day and I read Surah Yasin beside her. I don't know if she heard it, but my own heart settled.",["peaceful"],V("13:28","17:82"),["calm","family"],"reading beside her bed"],
  [14,"My brother flew in for the weekend. I felt less alone and a bit resentful that he gets to leave. I'm not proud of that.",["emotional","distracted"],V("4:110","17:24"),["family","forgiveness"],"relief and resentment"],
  [19,"A good day: Mama ate a small meal and asked for her old Quran. I read to her until she fell asleep.",["grateful","hopeful"],V("14:7","17:82"),["gratitude","family"],"a good day with Mama"],
  [23,"She was in pain at 3 am. I called the nurse, made dua, held her feet. I begged Allah for ease for her.",["struggling","emotional"],V("2:186","94:6","40:60"),["prayer","hardship"],"a night of pain and dua"],
  [27,"I don't know which night this is. I asked for her health and, if not health, her ease. And for me, to hold this gently.",["peaceful","emotional"],V("97:3","2:156"),["prayer","grief"],"asking for her ease"],
  [31,"Eid at her bedside with the whole family around. She wore her green dupatta. I don't know how many more of these there will be, so I'm memorising this one.",["grateful","emotional"],V("2:185","14:7"),["gratitude","family"],"Eid at her bedside"]
]);
const bride2025=()=>makeSeed(2025,1446,"2025-03-01",3,[
  [1,"My first Ramadan in my husband's family home. Seven women in one kitchen and so many opinions on how the dal should taste. I stirred and smiled.",["hopeful","tired"],V("2:185","2:186"),["family","hope"],"a first Ramadan in a new home"],
  [4,"I miss my mother's iftar table, her pakoras, the way she laughs at the stove. I called her and heard her kitchen behind the crackle.",["emotional"],V("30:21","17:24"),["family","calm"],"missing my mother's table"],
  [8,"My mother-in-law corrected how I fold samosas in front of everyone. I said nothing and went to breathe. Then she gave me an extra bowl of kheer, so maybe it was love.",["struggling","distracted"],V("3:134","49:10"),["character","relationships"],"a correction and a bowl of kheer"],
  [12,"My husband noticed I was quiet and took me for a walk after taraweeh. We didn't say much. He bought me a mango kulfi and told me I'm doing well.",["grateful","peaceful"],V("30:21","14:7"),["relationships","gratitude"],"a walk and a kulfi"],
  [16,"I've found my rhythm: wake early, help with suhoor, pray, some Quran in the afternoon while the house naps.",["peaceful","hopeful"],V("13:28","17:82"),["calm","knowledge"],"finding a rhythm"],
  [21,"Last ten. My sister-in-law and I stayed up together making duas. It's the first time I've felt I have a sister here.",["grateful","hopeful"],V("2:186","49:10"),["relationships","hope"],"a sister in a new home"],
  [26,"I asked Allah to put love and mercy in this house, and to make me patient with myself.",["peaceful","hopeful"],V("30:21","25:74"),["family","prayer"],"asking for love and mercy at home"],
  [31,"Eid. Henna on my hands, my own mother on a video call laughing and crying, and nine people pretending not to watch me wipe my eyes. Home is getting bigger.",["grateful","emotional"],V("2:185","14:7"),["gratitude","family"],"Eid in a growing home"]
]);
const return2024=()=>makeSeed(2024,1445,"2024-03-11",4,[
  [1,"I haven't kept a full Ramadan since I was nineteen. I'm thirty-two. I'm doing this not out of guilt but because I miss something I can't name.",["hopeful","emotional"],V("2:183","39:53"),["hope","fasting"],"coming back after many years"],
  [3,"Day three and I'm exhausted and weirdly proud. I prayed dhuhr and asr at work in the stairwell. Nobody noticed.",["tired","hopeful"],V("2:153","2:286"),["patience","prayer"],"praying at work for the first time"],
  [7,"Reading the Quran with a translation for the first time as an adult. Some verses felt written for this exact week.",["peaceful","hopeful"],V("17:82","94:5"),["knowledge","hope"],"reading with a translation"],
  [11,"I slipped on a prayer and skipped isha. I felt the old voice say see, you can't do this. I made wudu and prayed it late anyway.",["struggling","distracted"],V("39:53","4:110"),["repentance","hope"],"slipping and praying late anyway"],
  [15,"A colleague asked why I wasn't eating and I explained, shyly. She said it sounds peaceful. I said it is, mostly.",["peaceful","grateful"],V("13:28","14:7"),["calm","gratitude"],"explaining the fast to a colleague"],
  [19,"A heavy day of old regrets. I let myself think about the years I wasn't praying and, instead of shame, I asked for forgiveness and carried on.",["emotional","struggling"],V("39:53","4:110","94:6"),["repentance","hope"],"regret turning into forgiveness"],
  [25,"I prayed qiyam for the first time ever, ten minutes, sitting down when I got tired. I cried in sujood and didn't know why.",["emotional","peaceful"],V("97:3","2:186","50:16"),["prayer","calm"],"my first qiyam"],
  [31,"Eid. I wore the green abaya I bought years ago and never wore. I prayed with my cousin's family. I think I'm back, slowly.",["grateful","hopeful"],V("2:185","14:7"),["gratitude","hope"],"a quiet return"]
]);
const RAM_SEEDS=user=>({
  amina:()=>[mother2026(),nurse2025(),student2024f()],
  yusuf:()=>[grad2026(),worker2025(),student2024m()],
  maryam:()=>[carer2026(),bride2025(),return2024()]
}[String(user||"").toLowerCase()]||(()=>[]))();


/* ---------- the journal pages ---------- */
function buildRamPages(){
  const L=$("#pgL"),R=$("#pgR"),nb=D.nb,e=nb.entries[D.ei],info=dayInfo(nb,e.day),today=ramTodayIndex(nb);
  const badge=info.night?`<div class="rbadge">Tonight begins the ${ordinal(info.night)} night. Many people look for Laylat al-Qadr on the odd nights of the last ten.</div>`
    :info.ten?`<div class="rbadge">The last ten nights</div>`:"";
  L.innerHTML=tabsHtml("write")+`<div class="pghead"><div class="sticky ramday"><b>${esc(info.title)}</b><small>${esc(info.sub)}</small></div>
    <div class="pgnav"><button class="btn small ghost" id="prev" aria-label="Previous day" ${D.ei?"":"disabled"}>&lsaquo;</button><span class="note" style="font-style:normal">${D.ei+1} of ${nb.entries.length}</span><button class="btn small ghost" id="next" aria-label="Next day" ${D.ei<nb.entries.length-1?"":"disabled"}>&rsaquo;</button>${today>=0&&today!==D.ei?'<button class="btn small ghost" id="rtoday">Today</button>':""}</div></div>
    ${badge}
    <div class="moods" role="group" aria-label="How are you feeling?">${RAM_MOODS.map(m=>`<button class="mood" data-m="${m[0]}" style="--mc:${m[2]}" aria-pressed="${(e.mood||[]).includes(m[0])}" >${m[1]}</button>`).join("")}</div>
    <textarea id="paper" class="paper blank" maxlength="20000" placeholder="${esc(ramPrompt(e.day))}" aria-label="Your page for ${esc(info.title)}" spellcheck="true">${esc(e.text)}</textarea>
    <div class="pgfoot"><button class="btn small" id="find">Find verses</button><button class="btn small ghost" id="done">Done</button><button class="btn small ghost" id="delnb">Delete journal</button><span class="saved" id="saved" aria-live="polite">Saved on this device</span></div>`;
  R.innerHTML=tabsHtml("verses")+`<div class="pghead"><h3>Your Quranic exploration</h3><div class="seg" id="ordseg" role="group" aria-label="Order of the verses" hidden><button data-o="match">Best match</button><button data-o="surah">Surah order</button></div></div><div id="rbody" class="results"></div>`;
  wireTabs();wireRam();renderRight();
}
function wireRam(){
  const nb=D.nb,entry=()=>nb.entries[D.ei];
  const jump=i=>{commitText(D,false);D.ei=i;buildPages();nbEl.classList.add("show")};
  $("#prev").onclick=()=>jump(D.ei-1);
  $("#next").onclick=()=>jump(D.ei+1);
  const t=$("#rtoday");if(t)t.onclick=()=>jump(ramTodayIndex(nb));
  $("#done").onclick=closeDesk;
  document.querySelectorAll("#ordseg button").forEach(b=>b.onclick=()=>{nb.order=b.dataset.o;saveNB();renderRight()});
  $("#paper").oninput=e=>{entry().text=e.target.value;clearTimeout(saveT);saveT=setTimeout(()=>{saveNB();flashSaved();drawRamLook()},500)};
  document.querySelectorAll(".mood").forEach(b=>b.onclick=()=>{
    const e=entry(),m=b.dataset.m;e.mood=e.mood||[];
    const i=e.mood.indexOf(m);if(i>=0)e.mood.splice(i,1);else e.mood.push(m);
    b.setAttribute("aria-pressed",String(i<0));saveNB();flashSaved();drawRamLook();
  });
  $("#find").onclick=()=>findForEntry();
  $("#delnb").onclick=()=>ask(`<h3>Delete “${esc(nb.title)}”?</h3><p>All of its pages, moods and saved verses will be removed from this device and your account. This can't be undone.</p>`,[{label:"Keep it",cls:"ghost"},{label:"Delete journal",cls:"danger",fn:()=>{
    notebooks=notebooks.filter(n=>n!==nb);delete saved["n:"+nb.id];saveNB();saveSaved();ramSkip(nb.year);
    const from=D.from;D=null;deskEl.classList.remove("on");lock(false);if(from)from.classList.remove("ghosted");
    drawRamadan();toast("Journal deleted");
  }}]);
}

/* ---------- the Ramadan room: countdown card, shelf, look back ---------- */
let ramTimer=null;
const crescentSvg='<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M46 38A20 20 0 1 1 26 10a16 16 0 0 0 20 28z" fill="#FFE7A8"/><path d="M47 12l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.5 5-.7z" fill="#FFE7A8"/></svg>';
function openRamToday(){
  const nb=ensureRamJournal();if(!nb){toast("Set the date Ramadan starts for you first.");return}
  const i=ramTodayIndex(nb);
  openDesk({nb,from:document.querySelector(`#ramJ .book[data-id="${nb.id}"]`),ei:i>=0?i:0});
}
function countdownText(start){
  const ms=start-new Date();
  if(ms<=0)return "Today";
  const d=Math.floor(ms/DAYMS),h=Math.floor((ms%DAYMS)/36e5);
  if(d>=1)return `${d} day${d===1?"":"s"}${h?`, ${h} hour${h===1?"":"s"}`:""}`;
  const m=Math.floor((ms%36e5)/6e4);
  return h?`${h} hour${h===1?"":"s"}, ${m} min`:`${m} min`;
}
function drawRamStat(){
  const box=$("#ramStat");if(!box)return;
  clearInterval(ramTimer);ramTimer=null;
  const ph=ramPhase();let main="";
  if(ph.phase==="unknown"){
    main=`<div class="ramcount">${crescentSvg}<div><div class="big">Set your start date</div><div>Your browser can't work out the Islamic calendar. Pick the day Ramadan begins for you below.</div></div></div>`;
  }else{
    const h=hijri(ph.start),hy=h?h.year:"",year=ramYearOf(ph.start);
    if(ph.phase==="before"){
      main=`<div class="ramcount">${crescentSvg}<div><div class="kick">Ramadan is coming</div><div class="big" id="ramBig">${countdownText(ph.start)}</div><div>until Ramadan ${hy} begins, expected ${esc(longDate(ph.start))}.</div></div></div>
      ${findRamJournal(year)?`<div class="ramact"><button class="btn" id="ramOpen">Open my Ramadan ${year} journal</button></div>`:`<p class="ramnote">Your Ramadan ${year} journal is put on the shelf for you two months before it starts.</p>`}`;
      ramTimer=setInterval(()=>{const b=$("#ramBig");if(b)b.textContent=countdownText(ph.start)},30000);
    }else if(ph.phase==="during"){
      const info=dayInfo({start:isoOf(ph.start),hijri:hy},ph.n);
      main=`<div class="ramcount">${crescentSvg}<div><div class="kick">${esc(info.sub)}</div><div class="big">Day ${ph.n} of Ramadan</div>
        <div class="bar" role="img" aria-label="Day ${ph.n} of 30"><i style="width:${Math.round(ph.n/30*100)}%"></i></div>
        ${info.night?`<div>Tonight begins the ${ordinal(info.night)} night, one of the odd nights of the last ten.</div>`:info.ten?"<div>The last ten nights are here.</div>":"<div>Write down how today felt before it slips away.</div>"}</div></div>
      <div class="ramact"><button class="btn" id="ramOpen">Write today's page</button></div>`;
    }else{
      main=`<div class="ramcount">${crescentSvg}<div><div class="kick">Ramadan ${hy} is complete</div><div class="big">Eid Mubarak</div><div>Write a last page about how the month felt and what you want to carry forward.</div></div></div>
      <div class="ramact"><button class="btn" id="ramOpen">Write my Eid page</button></div>`;
    }
  }
  const cur=store.get("ram",null),start=ramStart();
  box.innerHTML=main+`<details class="ramset"><summary>Change the start date</summary><p>Dates follow the Umm al-Qura calendar. If your country begins Ramadan a day earlier or later, set the day your Day 1 falls on.</p>
    <div class="rampick"><label for="ramDate">Day 1 of Ramadan</label><input type="date" id="ramDate" value="${start?isoOf(start):""}"><button class="btn small" id="ramSave">Save</button>${cur&&cur.start?'<button class="btn small ghost" id="ramReset">Use the calendar</button>':""}</div></details>`;
  const o=$("#ramOpen");if(o)o.onclick=openRamToday;
  $("#ramSave").onclick=()=>{
    const v=$("#ramDate").value;if(!v){toast("Pick a date first.");return}
    const d=fromIso(v);store.set("ram",{start:v});
    notebooks.filter(n=>n.kind==="ramadan"&&n.year===ramYearOf(d)).forEach(n=>{n.start=v});saveNB();
    drawRamadan();toast("Day 1 is now "+d.toLocaleDateString(undefined,{day:"numeric",month:"long"}));
  };
  const r=$("#ramReset");if(r)r.onclick=()=>{
    store.set("ram",null);const c=computedStart(midnight(new Date()));
    if(c)notebooks.filter(n=>n.kind==="ramadan"&&n.year===ramYearOf(c)).forEach(n=>{n.start=isoOf(c)});saveNB();
    drawRamadan();toast("Using the calendar date");
  };
}
function drawRamShelf(){
  const host=$("#ramHost");if(!host)return;
  host.innerHTML='<div id="ramJ" style="margin-bottom:40px"></div><div id="ramT"></div>';
  const items=ramJournals().map(n=>Object.assign({},n,{_nb:n,group:"My journals"}));
  if(!items.length)$("#ramJ").innerHTML='<p class="muted" style="padding:18px 22px;color:#FBF0D8">Your journals will appear here.</p>';
  else fillShelf($("#ramJ"),items,"nb",(it,el)=>{
    const nb=it._nb,first=nb.entries.findIndex(e=>e.text.trim());
    const i=ramTodayIndex(nb);
    openDesk({nb,from:el,ei:i>=0?i:Math.max(0,first)});
  },null,false);
  fillShelf($("#ramT"),RAM_TOPICS,"topic",(t,el)=>openDesk({topic:t,from:el}),null,true,9);
}
function ramStats(nb){
  const es=nb.entries,counts={};
  let written=0,run=0,best=0;
  es.forEach(e=>{
    const w=!!(e.text.trim()||(e.mood&&e.mood.length));
    if(w){written++;run++;best=Math.max(best,run)}else run=0;
    (e.mood||[]).forEach(m=>counts[m]=(counts[m]||0)+1);
  });
  return {written,best,counts,savedN:(saved["n:"+nb.id]||[]).length};
}
function drawRamLook(){
  const box=$("#ramLook");if(!box)return;
  const has=n=>n.entries.some(e=>e.text.trim()||(e.mood&&e.mood.length));
  const nb=ramJournals().find(has)||ramJournals()[0];
  if(!nb){box.innerHTML="";return}
  const st=ramStats(nb),today=ramTodayIndex(nb);
  const dots=nb.entries.map((e,i)=>{
    const w=!!(e.text.trim()||(e.mood&&e.mood.length));
    const m=(e.mood||[])[0],col=m?MOOD_BY[m][2]:"#8a7f6a";
    const day=e.day,ten=day>=20&&day<=29;
    const label=`${dayInfo(nb,day).title}${w?(m?", "+MOOD_BY[m][1].toLowerCase():", written"):", empty"}`;
    return `<button class="dot ${w?"on":""} ${ten?"ten":""} ${i===today?"today":""}" data-i="${i}" style="--mc:${col}" aria-label="${esc(label)}" title="${esc(label)}">${day>=31?"E":day}</button>`;
  }).join("");
  const top=Object.entries(st.counts).sort((a,b)=>b[1]-a[1]);
  const max=top.length?top[0][1]:1;
  const bars=top.length?top.map(([m,c])=>`<div class="mb"><span>${MOOD_BY[m][1]}</span><i style="--w:${Math.round(c/max*100)}%;--mc:${MOOD_BY[m][2]}"></i><b>${c}</b></div>`).join(""):'<p class="muted">Tick how you feel on a day and it will show up here.</p>';
  box.innerHTML=`<div class="lbhead"><div><h3>Your month at a glance</h3><p class="muted">${esc(nb.title)}</p></div><button class="btn small ghost" id="lbOpen">Open ${esc(nb.title)}</button></div>
    <div class="dots" role="group" aria-label="Pages of the journal">${dots}</div>
    <p class="muted dotkey">Filled days have an entry, coloured by the first feeling you chose. A dashed ring marks the last ten nights.</p>
    <div class="lbcols"><div><h4>Feelings</h4>${bars}</div><div><h4>Numbers</h4><ul class="lbnum"><li><b>${st.written}</b> of 31 pages written</li><li><b>${st.best}</b> day${st.best===1?"":"s"} in a row, at best</li><li><b>${st.savedN}</b> verse${st.savedN===1?"":"s"} saved</li></ul></div></div>`;
  const open=i=>{
    const from=document.querySelector(`#ramJ .book[data-id="${nb.id}"]`);
    openDesk({nb,from,ei:i});
  };
  $("#lbOpen").onclick=()=>open(Math.max(0,ramTodayIndex(nb)>=0?ramTodayIndex(nb):nb.entries.findIndex(e=>e.text.trim())));
  box.querySelectorAll(".dot").forEach(d=>d.onclick=()=>open(+d.dataset.i));
}
function drawRamadan(){keepScroll(()=>{autoRamJournal();drawRamStat();drawRamShelf();drawRamLook()})}

/* ---------- the journal makes itself, two months before Ramadan ---------- */
const ramSkipped=y=>{const o=store.get("ram",null);return !!(o&&(o.skip||[]).includes(y))};
function ramSkip(y){const o=store.get("ram",null)||{};o.skip=(o.skip||[]).concat(y);store.set("ram",o)}
function autoRamJournal(){
  const ph=ramPhase();if(ph.phase==="unknown")return;
  const y=ramYearOf(ph.start);
  if(findRamJournal(y)||ramSkipped(y))return;
  const days=daysBetween(midnight(new Date()),ph.start);
  if(days<=61)ensureRamJournal();
}
async function seedRamBooks(){
  if(store.get("ramSeeded2",false))return;
  try{
    const r=await fetch("/api/auth/config",{cache:"no-store"});
    const c=r.ok?await r.json():null;
    if(!c||!(c.testAccounts||[]).length)return;
  }catch(e){return}
  /* earlier builds gave every account the same journals: remove those if they were never edited */
  const old=["First Ramadan with the baby.","First fast done.","My first Ramadan away from home."];
  notebooks=notebooks.filter(n=>{
    if(n.kind!=="ramadan"||n.seedv||n.year>2026)return true;
    const f=(n.entries||[])[0];const same=f&&old.some(o=>String(f.text||"").startsWith(o));
    if(same){delete saved["n:"+n.id];return false}
    return true;
  });
  const have=new Set(notebooks.filter(n=>n.kind==="ramadan").map(n=>n.year));
  RAM_SEEDS(ME&&ME.username).forEach(n=>{if(!have.has(n.year)&&!ramSkipped(n.year))notebooks.push(n)});
  saveNB();saveSaved();store.set("ramSeeded2",true);
}
async function ramInit(){
  await seedRamBooks();
  autoRamJournal();
  drawRamadan();
}
