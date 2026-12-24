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
const trials=[
 ['tissue','Tissue into box',74,'Variable · 2–12×','Dropping a tissue into a box','The fingertip signals fade as the hand opens. The wrist view confirms the landing. The final shot shows a separate take of the case being removed.',[[0,'Instruction'],[9,'Locate tissue'],[20,'Grasp'],[53,'Release'],[64,'Landing'],[69,'Separate take']]],
 ['chip','Potato chip',57,'2× → 1× at 0:27','Lifting a single potato chip','The wrist camera shows the chip between the jaws. Watch the L1 and L2 tactile maps brighten as the left gripper closes. The side view then shows the chip clear of the tray.',[[0,'Start'],[3,'Locate chip'],[24,'Wrist view'],[28,'Close gripper'],[38,'Contact maps'],[51,'Lift']]],
 ['case','Pencil case',51,'Variable · 3–10×','Lifting the blue pencil case','The fingers already overlap the case before contact builds. Watch for the gap below the case and the responses on three fingertips.',[[0,'Instruction'],[6,'Locate case'],[19,'Contact'],[32,'Lift'],[40,'Point cloud']]],
 ['toast','Bread transfer',61,'4×','Taking bread out of a toaster','The slice slips back into the toaster on the first lift. Watch the left gripper reposition, lift the slice again and release it over the black plate.',[[0,'Start'],[12,'First lift'],[44,'Regrasp'],[54,'Transfer']]],
 ['tube','Test tube',76,'4×','Lifting a capped tube from a rack','The wrist camera frames the yellow cap. The grippers approach the tube from opposite sides as it rises above the rack.',[[0,'Start'],[8,'Wrist view'],[25,'Both grippers'],[57,'Lift'],[69,'Contact maps']]],
 ['count','Number gestures',34,'Variable · 1–12×','Counting with both hands','Each hand follows a different sequence. Compare the joint targets with the fingers shown in the front camera.',[[0,'Instruction'],[5,'Joint targets'],[10,'Front camera'],[22,'Second sequence']]],
 ['game','Rock, paper, scissors',20,'Variable · 1.5–10×','Playing rock, paper, scissors','The robot’s left hand appears on the right of the front view. It plays paper against rock, then scissors against paper.',[[0,'Instruction'],[9,'Round one'],[14,'Change poses'],[16,'Round two']]]
];
let selection=-1,chapterButtons=[];
const choices=$('#choices'), chapters=$('#chapters');
trials.forEach(([key,name,duration],i)=>{
 const el=document.createElement('button');
 el.className='card';el.id='demo-'+key;el.setAttribute('aria-controls','trial');
 el.innerHTML='<span class="thumb"><img loading="lazy" alt="" src="'+key+'.webp"><span class="duration">'+stamp(duration)+'</span></span>'+name;
 el.onclick=()=>{selectTrial(i);if(innerWidth<760)$('#trial').scrollIntoView({block:'start'})};
 choices.append(el)
});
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
 const [key,,duration,rate,title,note,moments]=trials[i];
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
 const index=trials.findIndex(([key])=>key===id);
 if(index===-1)return;
 selectTrial(index);
 $('#trial').scrollIntoView({block:'start'});playFrom(0)
}
play.onclick=()=>playFrom(0);
clip.onplay=()=>{teaser.pause();play.hidden=true;clip.controls=true;clip.parentElement.classList.remove('waiting')};
clip.onpause=manageReel;
clip.ontimeupdate=()=>{
 const curr=chapterButtons.filter(({t})=>clip.currentTime>=t).at(-1);
 for(const entry of chapterButtons){
  if(entry===curr&&play.hidden)entry.btn.setAttribute('aria-current','time');else entry.btn.removeAttribute('aria-current')
 }
};
selectTrial(0);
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

// Offline-only interactive version of the FR3 and W01 joint charts and digital twin.
const poseWatch=new IntersectionObserver(([entry])=>{
 if(!entry.isIntersecting)return;
 poseWatch.disconnect();
 const script=document.createElement('script');
 script.onload=()=>setupHand(window.THREE,window.waveAssets);
 script.onerror=()=>{$('#angleReadout').textContent='Robot preview unavailable. Reload to try again.'};
 script.src='wave.js?v=arm1';
 document.head.append(script);
},{rootMargin:'650px'});
poseWatch.observe($('#handDemo'));

function createTwin(T,{left,meshes,arm,bracket}){
 const view=$('#handView'), scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.01,10);
 const nodes={},pivots=[],geometry=new Map(),materials=new Map();
 const base=new T.Group(),center=new T.Group();
 scene.add(base);base.add(center);center.position.z=-.115;
 function shape(key){
  if(geometry.has(key))return geometry.get(key);
  const [n,lo,step,str]=meshes[key],buffer=Uint8Array.from(atob(str),s=>s.charCodeAt(0)).buffer;
  const xyz=Float32Array.from(new Uint16Array(buffer,0,3*n),(v,i)=>lo[i%3]+step[i%3]*v);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(xyz,3));
  g.setAttribute('normal',new T.BufferAttribute(new Int8Array(buffer,6*n,3*n),3,true));
  g.setIndex(new T.BufferAttribute(new Uint16Array(buffer,9*n+n%2),1));
  geometry.set(key,g);return g;
 }
 let renderer;
 if(view.getContext('webgl2',{alpha:true,antialias:true})){
  renderer=new T.WebGLRenderer({canvas:view,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
 }
 for(const [id,keys] of Object.entries(left.links)){
  const link=nodes[id]=new T.Group();
  if(renderer)for(const key of keys){
   const color=key.includes('elastomer')?0x29374a:key.includes('VL')||key.includes('flange')?0x576579:0x273141;
   if(!materials.has(color))materials.set(color,new T.MeshStandardMaterial({color,roughness:.39,metalness:.26}));
   link.add(new T.Mesh(shape(key),materials.get(color)));
  }
 }
 for(const [parent,child,offset,euler,index] of left.joints){
  const frame=new T.Group();nodes[parent].add(frame);
  frame.position.fromArray(offset);frame.rotation.set(...euler,'ZYX');frame.add(nodes[child]);
  if(index>=0)pivots[index]=nodes[child];
 }
 center.add(nodes.left_hand_flange);
 // FR3: the link transform is the fixed origin, then rotation about local Z.
 const origins=[[0,0,.333,0],[0,0,0,-1],[0,-.316,0,1],[.0825,0,0,1],[-.0825,.384,0,-1],[0,0,0,1],[.088,0,0,1]];
 const palette={'202_209_238':0xd2d9e3,'255_255_255':0xf2f3f5,'192_192_192':0x8796aa,'64_64_64':0x2c323d,
  '255_66_6':0xf2471d,'0_0_0':0x151921,'8_159_255':0x139aff,'128_255_128':0x10cf9a,'255_0_0':0xd33434,
  '0_174_255':0x1696ee,'210_210_239':0xc4cad4};
 let armMode=false;
 const links=arm.map(()=>new T.Group());
 base.add(links[0]);links[0].visible=false;
 origins.forEach(([x,y,z,tilt],i)=>{
  const frame=new T.Group();frame.position.set(x,y,z);frame.rotation.x=tilt*Math.PI/2;
  links[i].add(frame);frame.add(links[i+1]);
 });
 const flange=new T.Group(),adapter=new T.Group(),mount=new T.Group();
 links[7].add(flange);flange.position.z=.107;flange.add(adapter);
 adapter.rotation.set(Math.PI,0,-Math.PI/2,'ZYX');
 adapter.add(mount);mount.position.set(.004,0,-.078);
 const vec=(...p)=>new T.Vector3(...p);
 mount.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(vec(0,1,0),vec(0,0,1),vec(1,0,0)));
 mount.rotateZ(Math.PI/4);
 let built=false;
 function buildArm(){
  if(built||!renderer)return;
  built=true;
  arm.forEach((parts,i)=>parts.forEach(([key,tint])=>{
   const color=palette[tint];
   if(!materials.has(color))materials.set(color,new T.MeshStandardMaterial({color,roughness:.49,metalness:.22}));
   const part=new T.Mesh(shape(key),materials.get(color));
   if(i===7)part.rotation.z=Math.PI/4;
   links[i].add(part)
  }));
  const raw=new DataView(Uint8Array.from(atob(bracket),s=>s.charCodeAt(0)).buffer);
  const count=raw.getUint32(80,true),points=new Float32Array(9*count),origin=[31.5,64.04341,142.04341];
  for(let i=0;i<count;i++)for(let j=0;j<9;j++)points[i*9+j]=(raw.getFloat32(96+i*50+4*j,true)-origin[j%3])*.001;
  const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(points,3));g.computeVertexNormals();
  adapter.add(new T.Mesh(g,new T.MeshStandardMaterial({color:0x526177,metalness:.4,roughness:.45})))
 }
 const armLandmarks=[...links,flange,mount,...Object.entries(nodes).filter(([name])=>name.endsWith('_fingertip')).map(([,n])=>n)];
 function fit(){
  const aspect=w/h;
  let span=Math.max(.294,.264/aspect);
  base.position.set(0,0,0);
  if(armMode){
   base.rotation.set(pitch,0,yaw,'XYZ');
   base.updateMatrixWorld(true);
   const box=new T.Box3(),p=new T.Vector3();
   armLandmarks.forEach((node,i)=>{
    node.getWorldPosition(p);
    const r=i===0?.105:i<8?.084:i<10?.065:.024;
    box.expandByPoint(p.clone().addScalar(r));box.expandByPoint(p.clone().addScalar(-r))
   });
   const mid=box.getCenter(vec()),size=box.getSize(vec());
   span=Math.max(.99,1.22*size.z,1.11*size.x/aspect);
   base.position.set(-mid.x,0,-mid.z-.014*span);
  }else{
   base.rotation.set(pitch,0,-Math.PI/2+yaw,'XYZ');base.position.x=.028*Math.cos(yaw)
  }
  camera.left=-span*aspect/2;camera.right=-camera.left;camera.top=span/2;camera.bottom=-camera.top;
  camera.updateProjectionMatrix()
 }
 camera.position.set(0,-3,0);camera.up.set(0,0,1);camera.lookAt(0,0,0);camera.updateMatrixWorld();
 scene.add(new T.HemisphereLight(0xf4f8ff,0xcad9ef,1.6));
 for(const [col,power,x,y,z] of [[0xfff8ed,2.6,-2,-3,5],[0xc9ddff,1.7,4,-1,1],[0xe6f1ff,3,1,3,2],[0xffffff,.9,-3,-2,-2],[0xdbeaff,1.6,-4,2,.9]]){
  const light=new T.DirectionalLight(col,power);light.position.set(x,y,z);scene.add(light);
 }
 let yaw=-.34,pitch=.08,drag=null,w=0,h=0;
 // Project the same joints as a schematic when WebGL is unavailable.
 function schematic(){
  const c=view.getContext('2d');scene.updateMatrixWorld();
  const xy=node=>{const p=node.getWorldPosition(new T.Vector3()).project(camera);return [(1+p.x)*w/2,(1-p.y)*h/2]};
  c.clearRect(0,0,w,h);c.lineJoin=c.lineCap='round';
  const fingers=[[0,2,4],[5,7,8],[9,11,12],[13,15,16],[17,18,20,21]];
  const stroke=(points,color,size)=>{c.beginPath();for(const p of points)c.lineTo(...p);c.lineWidth=size;c.strokeStyle=color;c.stroke()};
  const unit=Math.min(w,h)*(armMode?.22:1);
  if(armMode){
   const segments=[...links,flange,mount].map(xy);
   stroke(segments,'#485c77',.48*unit);stroke(segments,'#f3f5f9',.35*unit);
   for(const [x,y] of segments){c.beginPath();c.arc(x,y,.18*unit,0,2*Math.PI);c.fillStyle='#3d5068';c.fill()}
  }
  const palm=[0,5,9,13,18,17].map(i=>xy(pivots[i]));
  stroke(palm,'#35455a',.06*unit);c.fillStyle='#35455a';c.fill();
  stroke([xy(nodes.left_hand_flange),xy(nodes.left_hand_C_MC)],'#35455a',.17*unit);
  fingers.forEach((joints,i)=>{
   const tip=nodes['left_'+['thumb','index','middle','ring','pinky'][i]+'_fingertip'];
   const path=joints.map(j=>xy(pivots[j])).concat([xy(tip)]);
   stroke(path,'#233751',.055*unit);
   for(const [x,y] of path){c.beginPath();c.arc(x,y,.016*unit,0,2*Math.PI);c.fillStyle='#a2bddc';c.fill()}
  });
 }
 function draw(){
  if(!w||!h)return;
  fit();
  if(renderer)renderer.render(scene,camera);else schematic()
 }
 new ResizeObserver(()=>{
  w=view.clientWidth;h=view.clientHeight;if(!w||!h)return;
  if(renderer)renderer.setSize(w,h,false);else{view.width=w*2;view.height=h*2;view.getContext('2d').scale(2,2)}
  draw()
 }).observe(view.parentElement);
 const home=()=>{yaw=armMode?-.48:-.34;pitch=armMode?.24:.08;draw()};
 const turn=(a,b)=>{yaw+=a;pitch=Math.max(-1.2,Math.min(1.2,pitch+b));draw()};
 $('#handHome').onclick=home;
 view.onpointerdown=e=>{if(!e.isPrimary||e.button!==0)return;view.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY]};
 view.onpointermove=e=>{if(!drag||!view.hasPointerCapture(e.pointerId))return;turn((e.clientX-drag[0])*.012,(e.clientY-drag[1])*.009);drag=[e.clientX,e.clientY]};
 view.onlostpointercapture=()=>{drag=null};
 view.onkeydown=e=>{
  const fn={ArrowLeft:()=>turn(-.2,0),ArrowRight:()=>turn(.2,0),ArrowUp:()=>turn(0,.16),ArrowDown:()=>turn(0,-.16),Home:home}[e.key];
  if(fn){e.preventDefault();fn()}
 };
 return (q,isArm)=>{
  const changed=armMode!==isArm;
  armMode=isArm;
  if(changed){
   if(armMode)buildArm();
   links[0].visible=armMode;
   (armMode?mount:center).add(nodes.left_hand_flange);
  }
  if(armMode)q.forEach((v,i)=>links[i+1].rotation.z=v*Math.PI/180);
  else pivots.forEach((node,i)=>node.rotation.z=q[i]*Math.PI/180);
  if(changed)home();else draw()
 };
}
function setupHand(T,data){
 const twin=createTwin(T,data);
 const buttons=$$('#deviceSwitch button'),saved=[null,null];
 let dispose;
 function chooseDevice(armMode){
  if(dispose)dispose();
  buttons.forEach((button,i)=>button.setAttribute('aria-pressed',i===Number(armMode)));
  $('.handBadge').textContent=(armMode?'FR3':'W01')+' · Offline preview';
  $('#jointKeys').setAttribute('aria-label',armMode?'Arm joint angles':'Left hand joint angles');
  $('#handView').setAttribute('aria-label',(armMode?'Virtual FR3 arm':'Virtual left hand')+'. Drag or use the arrow keys to rotate. Home restores the view.');
  dispose=jointEditor(armMode)
 }
 buttons.forEach((button,i)=>button.onclick=()=>{if(button.getAttribute('aria-pressed')!=='true')chooseDevice(i===1)});
 chooseDevice(false);
 function jointEditor(armMode){
 const render=q=>twin(q,armMode);
 delete window.waveAssets;
 const plot=$('#jointPlot'),box=plot.parentElement,c=plot.getContext('2d'),readout=$('#angleReadout');
 const first=armMode?[0,1,2,3,4,5,6,7]:[0,5,9,13,17,22], names=armMode?['J1','J2','J3','J4','J5','J6','J7']:['Thumb','Index','Middle','Ring','Little'];
 const n=armMode?7:22,high=armMode?285:110,range=armMode?480:145;
 const tenth=x=>Math.round(10*x)/10, degrees=x=>x*180/Math.PI, clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
 const bounds=armMode?data.armBounds.map(([a,b])=>[Math.ceil(degrees(a)*10)/10,Math.floor(degrees(b)*10)/10]):data.handBounds.map(pair=>pair.map(x=>tenth(degrees(x))));
 function limits(q,i){
  const [lo,hi]=bounds[i],table=armMode?null:data.lateral[i];
  if(!table)return [lo,hi];
  const x=clamp(q[i-1]+49,0,table.length-1),a=Math.floor(x),b=Math.ceil(x),t=x-a;
  const value=k=>degrees((1-t)*table[a][k]+t*table[b][k]);
  return [Math.max(lo,Math.ceil(value(0)*10)/10),Math.min(hi,Math.floor(value(1)*10)/10)]
 }
 function bounded(q){
  const out=q.slice();
  out.forEach((v,i)=>out[i]=clamp(tenth(v),...limits(out,i)));
  return out
 }
 const open=()=>armMode?[0,-45,0,-135,0,90,45]:Array(n).fill(0);
 const example=armMode?[20,-12,16,-103,18,112,70]:open();if(!armMode)example.splice(5,8,72,18,68,64,66,18,80,72);
 let current=bounded(saved[+armMode]||example),goal=current.slice(),draft=null,active=-1,last=null,frame=0,replaying=false;
 let w,h,left,topY,bottomY,step,small;
 const x=i=>left+(i+.5)*step, y=angle=>topY+(high-angle)/range*(bottomY-topY);
 const controls=bounds.map(([lo,hi],i)=>{
  const input=document.createElement('input');input.type='range';input.min=lo;input.max=hi;input.step=.1;
  input.setAttribute('aria-label',(armMode?'Arm':names[first.findIndex(v=>i<v)-1])+' joint '+(i+1));
  input.onfocus=()=>{active=i;paint();describe(i)};
  input.onblur=()=>{active=-1;paint()};
  input.oninput=()=>{const q=goal.slice();q[i]=+input.value;move(q);describe(i)};
  $('#jointKeys').append(input);return input
 });
 function paint(){
  if(!w)return;
  const q=draft||goal;
  c.clearRect(0,0,w,h);c.lineCap=c.lineJoin='round';c.textBaseline='middle';
  function text(label,xx,yy,sz,color,bold=false,align='center'){
   c.font=(bold?'600 ':'400 ')+sz+'px "Helvetica Neue", Arial, sans-serif';c.textAlign=align;c.fillStyle=color;c.fillText(label,xx,yy)
  }
  function line(pts,color,width=1,dash=[]){
   c.strokeStyle=color;c.lineWidth=width;c.setLineDash(dash);c.beginPath();
   pts.forEach(([xx,yy])=>c.lineTo(xx,yy));c.stroke();c.setLineDash([])
  }
  names.forEach((name,j)=>{
   const start=left+first[j]*step,span=(first[j+1]-first[j])*step;
   const selected=active>=first[j]&&active<first[j+1];
   c.fillStyle=j%2?'#f3f6fa':'#fafbfd';c.fillRect(start,topY,span,bottomY-topY);
   c.fillStyle=selected?'#e1ecff':'#edf2f8';c.fillRect(start+1,0,span-2,topY-2);
   text(armMode?Number(q[j].toFixed(1))+'°':name,start+span/2,topY/2,small?(armMode?9.4:10.5):13,selected?'#1d53b3':'#425670',true)
  });
  if(active>=0){c.fillStyle='#dceaff';c.fillRect(x(active)-step/2,topY,step,bottomY-topY)}
  for(const a of (armMode?[-180,-90,0,90,180,270]:[-30,0,30,60,90])){
   line([[left,y(a)],[w-3,y(a)]],a?'#d7e0eb':'#99acc5',1,a?[3,4]:[]);
   text(a+'°',left-5,y(a),small?10:12,'#596e89',!a,'right')
  }
  bounds.forEach((_,i)=>{
   const [lo,hi]=limits(q,i),xx=x(i);
   if(first.includes(i))line([[xx-step/2,topY],[xx-step/2,bottomY]],'#d7e0eb');
   line([[xx,y(lo)],[xx,y(hi)]],i===active?'#9abcfa':'#cdd9e7',Math.min(12,step*.4));
   text(armMode?'J'+(i+1):i+1,xx,(bottomY+h)/2,small?9.4:12,i===active?'#1744b7':'#556b86',i===active);
   controls[i].value=q[i];controls[i].setAttribute('aria-valuetext',q[i]+' degrees')
  });
  const path=arr=>arr.map((v,i)=>[x(i),y(v)]);
  line(path(q),'#fff',5);line(path(q),'#245de3',2.5);line(path(current),'#9848bf',1.8,[3,4]);
  current.forEach((a,i)=>{c.fillStyle='#9848bf';c.fillRect(x(i)-2,y(a)-2,4,4)});
  q.forEach((a,i)=>{
   c.beginPath();c.arc(x(i),y(a),i===active?5:small?2.4:3.6,0,2*Math.PI);
   c.fillStyle=i===active?'#245de3':'#fff';c.fill();c.lineWidth=1.7;c.strokeStyle='#245de3';c.stroke()
  })
 }
 function describe(i){
  const label=armMode?'FR3':names[first.findIndex(v=>i<v)-1];
  readout.textContent=label+' · J'+String(i+1).padStart(2,'0')+'　Target '+(draft||goal)[i]+'°　Pose '+tenth(current[i])+'°'
 }
 const resizer=new ResizeObserver(()=>{
  w=box.clientWidth;h=box.clientHeight;small=w<510;
  const d=Math.min(3,devicePixelRatio);plot.width=Math.round(w*d);plot.height=Math.round(h*d);c.setTransform(d,0,0,d,0,0);
  left=armMode?(small?34:42):(small?29:38);topY=small?24:32;bottomY=h-(small?23:28);step=(w-left-4)/n;
  controls.forEach((el,i)=>{el.style.left=(left+step*i)+'px';el.style.width=step+'px'});
  paint()
 });resizer.observe(box);
 function move(q){
  cancelAnimationFrame(frame);replaying=false;draft=null;goal=bounded(q);const from=current.slice(),start=performance.now();
  function tick(t){
   const f=reduce?1:clamp((t-start)/460,0,1),smooth=f*f*(3-2*f);
   current=bounded(goal.map((v,i)=>from[i]+smooth*(v-from[i])));
   paint();render(current);
   if(f<1)frame=requestAnimationFrame(tick);
   else{frame=0;if(active>=0)describe(active)}
  }
  frame=requestAnimationFrame(tick)
 }
 const point=e=>{
  const b=box.getBoundingClientRect();
  return [clamp(Math.floor((e.clientX-b.left-left)/step),0,n-1),high-(e.clientY-b.top-topY)/(bottomY-topY)*range]
 };
 function stroke(e){
  const [i,v]=point(e),[j,a]=last||[i,v];
  for(let k=Math.min(i,j);k<=Math.max(i,j);k++)draft[k]=i===j?v:a+(v-a)*(k-j)/(i-j);
  draft=bounded(draft);active=i;last=[i,v];paint();describe(i)
 }
 box.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0||!w)return;
  cancelAnimationFrame(frame);replaying=false;frame=0;goal=current.slice();draft=goal.slice();last=null;
  box.setPointerCapture(e.pointerId);stroke(e)
 };
 box.onpointermove=e=>{
  if(!last||!box.hasPointerCapture(e.pointerId))return;
  stroke(e)
 };
 box.onpointerup=e=>{
  if(!last||!box.hasPointerCapture(e.pointerId))return;
  stroke(e);last=null;active=-1;move(draft);readout.textContent='Pose updated. Draw again to adjust the joints.'
 };
 function discard(){
  if(!last&&!replaying)return;
  cancelAnimationFrame(frame);replaying=false;last=null;draft=null;active=-1;paint();readout.textContent='Stroke cancelled. The pose is unchanged.'
 }
 box.onlostpointercapture=box.onpointercancel=discard;
 const escape=e=>{if(e.key==='Escape')discard()};
 document.addEventListener('keydown',escape);
 $('#openHand').onclick=()=>{last=null;active=-1;move(open());readout.textContent='Drag across the chart to set a pose.'};
 $('#example').onclick=()=>{
  cancelAnimationFrame(frame);replaying=true;last=null;goal=open();current=open();render(current);draft=open();
  const start=performance.now();
  function replay(t){
   const end=armMode?7:13;
   const i=reduce?end:Math.min(end,Math.floor((t-start)/180)+(armMode?0:5));
   if(i<end){
    active=i;draft[i]=example[i];draft=bounded(draft);paint();describe(i);frame=requestAnimationFrame(replay)
   }else{
    active=-1;move(example);readout.textContent=armMode?'One stroke sets all seven arm targets.':'One stroke sets eight targets across two fingers.'
   }
  }
  frame=requestAnimationFrame(replay)
 };
 render(current);readout.textContent=armMode?'Drag across joints 1–7 to reposition the arm.':'Drag across joints 6–13 to bend the index and middle fingers.';
 return ()=>{
  saved[+armMode]=current.slice();
  cancelAnimationFrame(frame);resizer.disconnect();document.removeEventListener('keydown',escape);
  $('#jointKeys').replaceChildren()
 }
 }
}
