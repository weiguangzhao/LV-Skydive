'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const stamp=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const menu=$('#menu'), nav=$('#navigation');
function toggleMenu(open){menu.setAttribute('aria-expanded',String(open));nav.classList.toggle('open',open)}
menu.onclick=()=>toggleMenu(!nav.classList.contains('open'));
$('header').addEventListener('click',e=>{if(e.target.closest('a'))toggleMenu(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&nav.classList.contains('open')){toggleMenu(false);menu.focus()}});
const links=$$('nav a');
function section(){
 const sections=links.filter(a=>$(a.hash).getBoundingClientRect().top<=140);
 const curr=scrollY+innerHeight>=document.documentElement.scrollHeight-4?links.at(-1):sections.at(-1)||links[0];
 for(const a of links){if(a===curr)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current')}
}
addEventListener('scroll',section,{passive:true});addEventListener('resize',section);
section();

const teaser=$('#teaser'), scrub=$('#scrub'), toggle=$('#toggle'), clip=$('#recording'), play=$('#start');
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
let manualPause=reduce||navigator.connection?.saveData, visible=false;
function loadReel(){if(!teaser.getAttribute('src'))teaser.src='tissue-preview.mp4'}
function tryPlay(video){video.play().catch(()=>{})}
function manageReel(){
 if(visible&&!document.hidden&&!manualPause&&clip.paused){loadReel();tryPlay(teaser)}
 else teaser.pause()
}
new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;manageReel()},{threshold:.16}).observe(teaser);
document.addEventListener('visibilitychange',manageReel);
toggle.onclick=()=>{
 if(teaser.paused){clip.pause();manualPause=false;loadReel();tryPlay(teaser)}
 else {manualPause=true;teaser.pause()}
};
function indicate(){
 toggle.querySelector('use').setAttribute('href',teaser.paused?'#play':'#pause');
 toggle.setAttribute('aria-label',teaser.paused?'Play preview':'Pause preview');
}
teaser.onplay=teaser.onpause=indicate;
scrub.oninput=()=>{loadReel();teaser.currentTime=+scrub.value};
teaser.addEventListener('loadedmetadata',async()=>{
 if(seekable(teaser)||location.protocol==='file:')return;
 try{
  const response=await fetch(teaser.src);
  if(!response.ok)return;
  const blob=await response.blob();
  if(seekable(teaser))return;
  const t=teaser.currentTime;
  teaser.src=URL.createObjectURL(blob);
  teaser.currentTime=t;
  manageReel()
 }catch{}
},{once:true});
teaser.ontimeupdate=()=>{
 scrub.value=teaser.currentTime;
 scrub.style.setProperty('--played',(teaser.currentTime/20*100)+'%');
 const t=teaser.currentTime;
 $('#reelSpeed').textContent=(t<5.5?10:t<10.5?40:t<16.5?4:t<18.5?10:2)+'×';
 $('#elapsed').textContent=stamp(t)
};
const groups=[
 [
 ['tissue','Tissue into box',74,'Variable · 2–12×','Dropping a tissue into a box','The fingertip signals fade as the hand opens. The wrist view confirms the landing. The final shot shows a separate take of the case being removed.',[[0,'Instruction'],[9,'Locate tissue'],[20,'Grasp'],[53,'Release'],[64,'Landing'],[69,'Separate take']]],
 ['case','Pencil case',51,'Variable · 3–10×','Lifting the blue pencil case','The fingers already overlap the case before contact builds. Watch for the gap below the case and the responses on three fingertips.',[[0,'Instruction'],[6,'Locate case'],[19,'Contact'],[32,'Lift'],[40,'Point cloud']]],
 ['count','Number gestures',34,'Variable · 1–12×','Counting with both hands','Each hand follows a different sequence. Compare the joint targets with the fingers shown in the front camera.',[[0,'Instruction'],[5,'Joint targets'],[10,'Front camera'],[22,'Second sequence']]],
 ['game','Rock, paper, scissors',20,'Variable · 1.5–10×','Playing rock, paper, scissors','The robot’s left hand appears on the right of the front view. It plays paper against rock, then scissors against paper.',[[0,'Instruction'],[9,'Round one'],[14,'Change poses'],[16,'Round two']]]
 ],
 [
 ['toast','Bread transfer',61,'4×','Taking bread out of a toaster','The slice slips back into the toaster on the first lift. Watch the left gripper reposition, lift the slice again and release it over the black plate.',[[0,'Start'],[12,'First lift'],[44,'Regrasp'],[54,'Transfer']]],
 ['tube','Test tube',76,'4×','Lifting a capped tube from a rack','The wrist camera frames the yellow cap. The grippers approach the tube from opposite sides as it rises above the rack.',[[0,'Start'],[8,'Wrist view'],[25,'Both grippers'],[57,'Lift'],[69,'Contact maps']]],
 ['opening','Gripper opening',25,'1×','Setting the gripper opening to 30%','The right gripper reports 29.8% for a 30% target. Compare the encoder readout with the four displacement maps below the cameras.',[[0,'Start'],[12,'Set target'],[17,'Read encoder']]],
 ['bottle','Find bottle',62,'1× → 3× at 0:12','Finding the green bottle','Follow the bottle in the external view and the right wrist camera as the gripper approaches it.',[[0,'Start'],[12,'Approach'],[37,'Alignment'],[52,'Wrist view']]]
 ]
];
let group=-1,selection=-1,chapterButtons=[];
const groupButtons=$$('#groups button'), choices=$('#choices'), chapters=$('#chapters');
function selectGroup(g){
 group=g;selection=-1;
 groupButtons.forEach((btn,i)=>btn.setAttribute('aria-pressed',g===i));
 choices.replaceChildren();
 groups[g].forEach(([key,name,duration],i)=>{
  const el=document.createElement('button');
  el.className='card';el.id='demo-'+key;el.setAttribute('aria-controls','trial');
  el.innerHTML='<span class="thumb"><img loading="lazy" alt="" src="'+key+'.webp"><span class="duration">'+stamp(duration)+'</span></span>'+name;
  el.onclick=()=>{selectTrial(i);if(innerWidth<760)$('#trial').scrollIntoView({block:'start'})};
  choices.append(el)
 })
}
// Minimal static servers sometimes return 200 for a byte range. In that case
// cache just the selected recording locally to enable normal chapter seeking.
let cachedURL=null, request=null, pendingTime=0;
function seekable(v){return v.seekable.length && v.seekable.end(0)>0}
function playFrom(t){
 pendingTime=t||0;
 if(clip.readyState>=1 && seekable(clip)){clip.currentTime=pendingTime;pendingTime=0}
 tryPlay(clip)
}
clip.onloadedmetadata=async()=>{
 if(!cachedURL && !seekable(clip) && location.protocol!=='file:'){
  const source=clip.src;
  request=new AbortController();
  try{
   const res=await fetch(source,{signal:request.signal});
   if(!res.ok)return;
   const blob=await res.blob();
   if(source!==clip.src||seekable(clip))return;
   const keepPlaying=!clip.paused;
   pendingTime=pendingTime||clip.currentTime;
   cachedURL=URL.createObjectURL(blob);
   clip.src=cachedURL;
   clip.load();
   if(keepPlaying)tryPlay(clip);
   return
  }catch{return}
 }
 if(pendingTime>0)clip.currentTime=pendingTime;
 pendingTime=0
};
function selectTrial(i){
 if(i===selection)return;
 selection=i;
 if(request)request.abort();
 if(cachedURL)URL.revokeObjectURL(cachedURL);
 cachedURL=null;pendingTime=0;
 const [key,,duration,rate,title,note,moments]=groups[group][i];
 Array.from(choices.children).forEach((btn,j)=>btn.setAttribute('aria-pressed',i===j));
 clip.pause();clip.controls=false;clip.poster=key+'.webp';clip.src=key+'.mp4';clip.setAttribute('aria-label',title);
 clip.parentElement.classList.add('waiting');play.hidden=false;play.setAttribute('aria-label','Play '+title);
 $('#trialTitle').textContent=title;$('#trialNote').textContent=note;
 $('#speed').textContent=stamp(duration)+'  ·  '+rate;
 chapters.replaceChildren();
 chapterButtons=moments.map(([t,label])=>{
  const btn=document.createElement('button');
  btn.innerHTML='<time>'+stamp(t)+'</time>'+label;
  btn.onclick=()=>playFrom(t);
  chapters.append(btn);
  return {t,btn}
 });
 const link=document.createElement('a');link.href=key+'.mp4';link.target='_blank';link.rel='noopener';
 link.innerHTML='Open video <svg><use href="#arr"/></svg>';chapters.append(link);
}
function launch(id){
 const g=groups.findIndex(a=>a.some(v=>v[0]===id));
 if(g===-1)return;
 if(group!==g)selectGroup(g);
 selectTrial(groups[g].findIndex(v=>v[0]===id));
 $('#trial').scrollIntoView({block:'start'});playFrom(0)
}
groupButtons.forEach((btn,g)=>btn.onclick=()=>{if(g!==group){selectGroup(g);selectTrial(0)}});
play.onclick=()=>playFrom(0);
clip.onplay=()=>{teaser.pause();play.hidden=true;clip.controls=true;clip.parentElement.classList.remove('waiting')};
clip.onpause=manageReel;
clip.ontimeupdate=()=>{
 const curr=chapterButtons.filter(({t})=>clip.currentTime>=t).at(-1);
 for(const entry of chapterButtons){
  if(entry===curr&&!play.hidden)entry.btn.setAttribute('aria-current','time');else entry.btn.removeAttribute('aria-current')
 }
};
selectGroup(0);selectTrial(0);
$('figcaption a').onclick=e=>{e.preventDefault();launch('tissue')};
if(location.hash.startsWith('#demo-'))launch(location.hash.slice(6));

$('#copy').onclick=async()=>{
 const pre=$('#bib'),lbl=$('#copy span');
 try{await navigator.clipboard.writeText(pre.textContent);lbl.textContent='Copied'}
 catch{const range=document.createRange();range.selectNodeContents(pre);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
  lbl.textContent=document.execCommand('copy')?'Copied':'Text selected'}
 setTimeout(()=>lbl.textContent='Copy BibTeX',1800)
};

// Orthographic viewer of the recorded two-camera reconstruction.
// XYZ are signed 16-bit coordinates followed by the three original color bytes.
const model=$('#model'),canvas=$('#cloud'), views=$$('#perspectives button');
const watch=new IntersectionObserver(([entry])=>{
 if(!entry.isIntersecting)return;
 watch.disconnect();
 const script=document.createElement('script');
 script.onload=initCloud;script.src='cloud.js';
 script.onerror=()=>{$('#hint').textContent='Still view';$('.tools').hidden=true;$('#perspectives').hidden=true};
 document.head.append(script)
},{rootMargin:'520px'});watch.observe(model);
function initCloud(){
 const bytes=Uint8Array.from(atob(window.workspaceData),c=>c.charCodeAt(0));
 delete window.workspaceData;
 const data=new DataView(bytes.buffer),n=bytes.length/9;
 const x=new Float32Array(n),y=new Float32Array(n),z=new Float32Array(n),rgb=new Uint32Array(n);
 for(let j=0;j<n;j++){
  const off=j*9;
  x[j]=data.getInt16(off,true)/30000;y[j]=data.getInt16(off+2,true)/30000;z[j]=data.getInt16(off+4,true)/30000;
  rgb[j]=0xff000000|bytes[off+6]|bytes[off+7]<<8|bytes[off+8]<<16
 }
 const ctx=canvas.getContext('2d',{alpha:false});
 const presets=[[-22,20],[0,3],[0,89.9]];
 let [yaw,pitch]=presets[0], zoom=1, image,pixels,depth,base,w,h,pending=false;
 function draw(){
  pending=false;
  const a=yaw*Math.PI/180,b=pitch*Math.PI/180,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
  const scale=w*.59*zoom,r=Math.max(1,Math.round(scale*.0038)),cx=w/2,cy=h/2;
  pixels.set(base);depth.fill(-Infinity);
  for(let i=0;i<n;i++){
   const u=x[i]*ca+y[i]*sa,v=x[i]*sa-y[i]*ca;
   const px=Math.round(cx+scale*u),py=Math.round(cy+scale*(v*sb-z[i]*cb)),d=v*cb+z[i]*sb;
   if(px<r||py<r||px>=w-r||py>=h-r)continue;
   for(let ay=-r;ay<=r;ay++){
    const row=(py+ay)*w+px;
    const radius=Math.floor(Math.sqrt(r*r+r*.5-ay*ay));
    for(let j=row-radius;j<=row+radius;j++){
     if(depth[j]<d){depth[j]=d;pixels[j]=rgb[i]}
    }
   }
  }
  ctx.putImageData(image,0,0)
 }
 function invalidate(){if(!pending){pending=true;requestAnimationFrame(draw)}}
 new ResizeObserver(()=>{
  w=canvas.width=Math.max(600,Math.min(1350,Math.round(canvas.clientWidth*2)));
  h=canvas.height=Math.round(w/1.5);
  const grad=ctx.createRadialGradient(w*.5,h*.4,0,w*.5,h*.4,w*.64);
  grad.addColorStop(0,'#304355');grad.addColorStop(1,'#101a28');ctx.fillStyle=grad;ctx.fillRect(0,0,w,h);
  image=ctx.getImageData(0,0,w,h);pixels=new Uint32Array(image.data.buffer);base=pixels.slice();depth=new Float32Array(w*h);
  invalidate()
 }).observe(model);
 function mark(idx){views.forEach((btn,i)=>btn.setAttribute('aria-pressed',idx===i))}
 function preset(i){[yaw,pitch]=presets[i];zoom=1;mark(i);invalidate()}
 function rotate(dx,dy){yaw+=dx;pitch=Math.min(90,Math.max(-72,pitch+dy));mark(-1);invalidate()}
 function magnify(k){if(!k)return preset(0);zoom=Math.min(2.6,Math.max(.6,zoom*k));invalidate()}
 views.forEach((btn,i)=>btn.onclick=()=>preset(i));$$('[data-zoom]').forEach(btn=>btn.onclick=()=>magnify(+btn.dataset.zoom));
 let pos=null;
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);pos=[e.clientX,e.clientY]};
 canvas.onlostpointercapture=()=>{pos=null};
 canvas.onpointermove=e=>{
  if(!pos||!canvas.hasPointerCapture(e.pointerId))return;
  rotate((e.clientX-pos[0])*.47,(e.clientY-pos[1])*.35);
  pos=[e.clientX,e.clientY]
 };
 canvas.onkeydown=e=>{
  const keys={ArrowLeft:()=>rotate(-8,0),ArrowRight:()=>rotate(8,0),ArrowUp:()=>rotate(0,6),ArrowDown:()=>rotate(0,-6),'+':()=>magnify(1.12),'=':()=>magnify(1.12),'-':()=>magnify(.89),Home:()=>preset(0)};
  if(Object.hasOwn(keys,e.key)){e.preventDefault();keys[e.key]()}
 }
}
