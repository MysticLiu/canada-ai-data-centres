const $=s=>document.getElementById(s), R=Math.PI/180, pow=Math.pow;
const stageNames={online:'Online',building:'Construction',planning:'Planning & permits',proposed:'Proposed'};
const colors={online:'#52efc2',building:'#ffba54',planning:'#66adff',proposed:'#bb96ff'};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>Number(n.toFixed(3)).toLocaleString('en-CA',{maximumFractionDigits:3});
const mw=d=>d.mw==null?'Unknown':(d.estimated?'≈ ':'')+(d.mw>=1000?fmt(d.mw/1000)+' GW':fmt(d.mw)+' MW');
const point=d=>d.lat!==null && d.lon!==null && Number.isFinite(d.lat)&&Number.isFinite(d.lon);
const proj=(lon,lat)=>{const n=.9007450595160101,t=(lon+96)*n*R,r=11256.49198305311/pow(Math.tan(Math.PI/4+R*lat/2),n);return [r*Math.sin(t),r*Math.cos(t)-3871.013939554583]};
for(const d of sites)if(point(d))d.xy=proj(d.lon,d.lat);
const atlas=(()=>{
 const canvas=$('map'),ctx=canvas.getContext('2d'),tip=$('tip'),terrain=new Image(),sin=Math.sin,cos=Math.cos;
 let w,h,dpr,scale,base,rot=0,pitch=37,cx=260,cy=90,items=[],groups=[],choice=null,over=null,focusSet=[],raf=0,zoom=1,small;
 let ca,sa,cp,sp;
 const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
 function frame(){if(!raf)raf=requestAnimationFrame(paint)}
 function config(){scale=base*zoom;ca=cos(rot);sa=sin(rot);cp=cos(pitch*R);sp=sin(pitch*R)}
 function screen(x,y,z=0){x-=cx;y-=cy;return [w/2+(ca*x-sa*y)*scale,h/2+(sa*x+ca*y)*scale*cp-z*sp]}
 function world(x,y){x=(x-w/2)/scale;y=(y-h/2)/(scale*cp);return [cx+ca*x+sa*y,cy-sa*x+ca*y]}
 function resize(){w=canvas.clientWidth;h=canvas.clientHeight;if(!w||!h)return;dpr=Math.min(2,devicePixelRatio||1);canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);small=w<610;base=Math.min(w/6030,h/3240);config();frame()}
 function home(){rot=0;cx=260;cy=90;zoom=1;setPitch(37);hide();frame()}
 function setPitch(p){pitch=p;if(p>0)$('pitch').value=p;$('pitchLabel').hidden=!p;
  $('three').setAttribute('aria-pressed',!!p);$('two').setAttribute('aria-pressed',!p);$('legendTitle').textContent=p?'Reported capacity':'Locations by stage';document.querySelector('.scale').hidden=!p;document.querySelector('#legend p').textContent=p?'Largest rating per stage · Counts show records':'Select a dot or a grouped location';config();frame()}
 function bounds(){cx=clamp(cx,-2970,3270);cy=clamp(cy,-2370,1790)}
 function zoomBy(f,x=w/2,y=h/2){const a=world(x,y);zoom=clamp(zoom*f,.8,65);config();const b=world(x,y);cx+=a[0]-b[0];cy+=a[1]-b[1];bounds();hide();frame()}
 function fit(data,detail=false){
  let pts=data.filter(point).map(d=>d.xy);if(!pts.length){home();return}
  rot=0;config();const xs=pts.map(v=>v[0]),ys=pts.map(v=>v[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
  zoom=clamp(Math.min(w*.73/(x1-x0+115),h*.6/((y1-y0)*cp+115))/base,1,detail?Math.max(zoom,5.2):12);
  config();cx=(x0+x1)/2;cy=(y0+y1)/2-12/scale;hide();frame()
 }
 function textLine(s,x,y,font,colour,halo=3){
  ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';ctx.lineWidth=halo;ctx.strokeStyle='#081725c9';if(halo)ctx.strokeText(s,x,y);ctx.fillStyle=colour;ctx.fillText(s,x,y)
 }
 function line(points,color,width=1){ctx.beginPath();for(const [x,y] of points)ctx.lineTo(x,y);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()}
 function poly(pts,fill,stroke){ctx.beginPath();for(let [x,y] of pts)ctx.lineTo(x,y);ctx.closePath();ctx.fillStyle=fill;ctx.fill();if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=.65;ctx.stroke()}}
 function ellipse(x,y,rx,ry,col,fill=false,width=1){ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,2*Math.PI);if(fill){ctx.fillStyle=col;ctx.fill()}else{ctx.strokeStyle=col;ctx.lineWidth=width;ctx.stroke()}}
 const names=[[-127,55.8,'B C','BRITISH COLUMBIA'],[-114.7,57.9,'A B','ALBERTA'],[-106,55.2,'S K','SASKATCHEWAN'],[-98.5,55.9,'M B','MANITOBA'],[-86,51.6,'O N','ONTARIO'],[-70,53.6,'Q C','QUÉBEC'],[-61.4,53.8,'N L','LABRADOR'],[-133,63.8,'Y T','YUKON'],[-115,64,'N T','NORTHWEST TERRITORIES'],[-93,64,'N U','NUNAVUT'],[-66.4,46.8,'N B','NEW BRUNSWICK'],[-62.8,45.3,'N S','NOVA SCOTIA'],[-56.4,48.8,'N L','NEWFOUNDLAND'],[-63.2,46.5,'P E','P.E.I.']];
 const usLabels=[[-101,44.4,'U N I T E D   S T A T E S'],[-83.8,57.9,'Hudson Bay'],[-132,47.8,'Pacific Ocean'],[-55,43,'Atlantic Ocean']];
 function baseMap(){
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#081523';ctx.fillRect(0,0,w,h);
  if(terrain.naturalWidth){
   ctx.save();ctx.translate(w/2,h/2);ctx.transform(scale*ca,scale*sa*cp,-scale*sa,scale*ca*cp,0,0);ctx.translate(-cx,-cy);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='medium';ctx.drawImage(terrain,-4200,-3200,8400,6400);ctx.restore()
  }
  ctx.save();ctx.setLineDash([2,5]);let step=zoom<4?10:zoom<10?5:1;
  for(let lat=30;lat<82;lat+=step/2){let pts=[];for(let lon=-160;lon<-30;lon+=2)pts.push(screen(...proj(lon,lat)));line(pts,'#99c8e81f',.8)}
  for(let lon=-160;lon<-30;lon+=step)line([screen(...proj(lon,25)),screen(...proj(lon,86))],'#9abcdd20',.8);
  ctx.restore();
  for(let [lo,la,abbr,full] of names){
   if((la<49&&zoom<3.5)||(w<530&&la>60))continue;
   let [x,y]=screen(...proj(lo,la));if(x<22||y<25||y>h-22||x>w-22||y<125&&x<350||groups.some(g=>Math.abs(g.x-x)<30&&y>g.y-60&&y<g.y+29))continue;
   let s=zoom>2.4&&w>660?full:abbr; textLine(s,x,y,'590 '+(small?11:12)+'px Inter, sans-serif','#aecadbab',1.2)
  }
  if(!small&&zoom<3.7)for(let [lo,la,s] of usLabels){let [x,y]=screen(...proj(lo,la));if(y<110&&x<330||x<48||x>w-48||small&&s.length>12)continue;
   textLine(s,x,y,s.includes('  ')?'530 12px Inter, sans-serif':'italic 16px Georgia, serif','#769bb2aa',0)
  }
 }
 function makeGroups(){
  const pts=items.filter(point).map(d=>{let [x,y]=screen(...d.xy);return {x,y,d}}).sort((a,b)=>a.d.rank-b.d.rank||(b.d.mw||0)-(a.d.mw||0));
  let gs=[],radius=small?27:32;
  for(let {x,y,d} of pts){
   let best,dist=radius;
   for(let g of gs){if(g.rows[0].prov!==d.prov&&w*zoom>700&&Math.hypot(g.x-x,g.y-y)>22)continue;let delta=Math.hypot(g.x-x,(g.y-y)*.93);if(delta<dist){best=g;dist=delta}}
   if(!best){best={x,y,rows:[]};gs.push(best)}
   best.rows.push(d)
  }
  for(let g of gs){
   g.active=g.rows.some(d=>d===choice||focusSet.includes(d));g.hover=g.rows.some(d=>d===over);
   if(g.active&&choice&&g.rows.includes(choice))[g.x,g.y]=screen(...choice.xy);
   g.kinds=Object.keys(colors).map(s=>g.rows.filter(d=>d.stage==s).sort((a,b)=>(b.mw||0)-(a.mw||0))).filter(a=>a.length);
   let d=g.rows[0];let label=d.city.split(/\s*\(|,| area| region| · /)[0];
   if(g.rows.length>1&&zoom<3.6){
    const near=(a,b)=>Math.hypot(d.lon-a,1.6*(d.lat-b))<1.4;
    if(near(-123,49.26))label='Vancouver';else if(near(-114.08,51.04))label='Calgary';else if(near(-113.5,53.55))label='Edmonton';else if(near(-79.4,43.66))label='Toronto';else if(near(-73.6,45.53))label='Montréal';else if(near(-71.2,46.81))label='Québec';else if(near(-104.6,50.48))label='Regina';else if(near(-97.1,49.9))label='Winnipeg';else if(near(-120.3,50.67))label='Kamloops';
   }
   let distinct=[...new Set(g.rows.map(d=>d.prov))];
   if(g.rows.length>1&&zoom<3){
    if(distinct.length>1&&small)label=distinct.slice(0,3).join(' / ');
    else if(d.prov==='BC'&&g.rows.some(r=>r.lon< -122.7&&r.lat<50)&&g.rows.some(r=>r.lon> -121))label='Southern BC';
    else if(d.prov==='AB'&&g.rows.some(r=>r.lat>53.3)&&g.rows.some(r=>r.lat<51.3))label='Alberta';
    else if(d.prov==='BC'&&g.rows.some(r=>r.lat>53)&&g.rows.some(r=>r.lat<50))label='BC';
   }
   g.title=label;g.id=g.rows.map(d=>d.id).join(' ');g.size=g.rows.length;
   g.height=0;g.width=(small?9:12)*g.kinds.length
  }
  return gs.filter(g=>g.x>-40&&g.x<w+40&&g.y>-40&&g.y<h+190)
 }
 function column(x,y,d,hi,size){
  let c=colors[d.stage],r=size/2;
  if(!pitch||!d.mw){ellipse(x,y,r,r*(pitch?cp:.98),'#081521',true);if(!pitch&&d.mw)ellipse(x,y,r-1,r-1,c,true);ellipse(x,y,r,r*(pitch?cp:.98),c,false,2);return r}
  const z=(small?.75:1)*(9+12.5*Math.pow(Math.log10(d.mw+1),1.68))*(hi?1.07:1),height=z*sp;
  const angle=rot+.54,a=[cos(angle)*r,sin(angle)*r*cp],b=[-sin(angle)*r,cos(angle)*r*cp];
  let low=[[1,1],[-1,1],[-1,-1],[1,-1]].map(([i,j])=>[x+i*a[0]+j*b[0],y+i*a[1]+j*b[1]]),top=low.map(p=>[p[0],p[1]-height]);
  ctx.save();ctx.shadowColor=c;ctx.shadowBlur=hi?17:8;poly([low[0],low[1],top[1],top[0]],c+'65');ctx.restore();
  for(let i=0;i<4;i++){let j=(i+1)%4;if(low[i][1]+low[j][1]<2*y)continue;
   let bright=low[i][0]+low[j][0]<2*x;let fill=ctx.createLinearGradient(x,y-height,x,y);fill.addColorStop(0,c);fill.addColorStop(1,c+'72');
   let pts=[low[i],low[j],top[j],top[i]];poly(pts,fill,c);if(!bright)poly(pts,'#03142152')
  }
  poly(top,c,'#ecffffbd');poly(top,'#ffffff55');return height+r*cp
 }
 function drawGroup(g){
  const {x,y}=g,hi=g.active||g.hover,n=g.kinds.length,u=small?9:12,rad=n*u*.57+3;
  let color=colors[g.rows[0].stage];ctx.save();let glow=ctx.createRadialGradient(x,y,0,x,y,rad*2.3);glow.addColorStop(0,color+(hi?'7a':'46'));glow.addColorStop(1,color+'00');ellipse(x,y,rad*2.3,rad*1.7,glow,true);
  if(pitch||hi)ellipse(x,y,rad,rad*(.36+.15*cp),hi?'#edfffc':color+'80',false,hi?2:1);
  if(hi)ellipse(x,y,rad+5,(rad+5)*.56,'#cefff992',false,1.2);
  for(let [i,rows] of g.kinds.entries()){let off=(i-(n-1)/2)*u;
   let ht=column(x+off,y,rows[0],hi,small?6.3:8.4);g.height=Math.max(g.height,ht)
  }ctx.restore()
 }
 function labels(){
  let avoid=groups.map(g=>[g.x-g.width*.55-4,g.y-g.height-4,g.x+g.width*.55+4,g.y+8]);
  avoid.push([0,0,small?245:294,small?78:112],[w-67,0,w,167],[0,h-68,small?290:360,h]);
  if(w>822)avoid.push([w-350,h-62,w,h]);
  for(let g of [...groups].sort((a,b)=>b.active-a.active||b.hover-a.hover||b.size-a.size||b.height-a.height)){
   g.box=null;let count=g.size>1?'  '+g.size:'',name=g.title;
   if(name.length>19)name=name.substring(0,18)+'…';
   let font='560 '+(small?11:12)+'px Inter, sans-serif';ctx.font=font;
   let len=ctx.measureText(name+count).width+12;
   const [x,y]=[g.x,g.y],dx=g.width/2+len/2+7;
   let cand=[[x,y+20],[x+dx,y],[x-dx,y],[x,y-g.height-14],[x+dx,y-17],[x-dx,y-17]];
   function free(a,b,k){return a-k/2>=4&&a+k/2<w-4&&b>11&&b<h-12&&!avoid.some(([x1,y1,x2,y2])=>a+k/2>x1&&a-k/2<x2&&b+10>y1&&b-10<y2)}
   let anchor=cand.find(([a,b])=>free(a,b,len));if(!anchor&&count){len=25;name='';count=String(g.size);anchor=cand.find(([a,b])=>free(a,b,len))}
   if(!anchor||g.x<0||g.x>w||g.y<0||g.y>h)continue;const [a,b]=anchor;g.box=[a-len/2,b-10,a+len/2,b+10];avoid.push(g.box);
   ctx.save();ctx.fillStyle=(g.active||g.hover)?'#23435a':g.size>1?'#071625d9':'#0e223390';ctx.beginPath();ctx.roundRect(a-len/2,b-9.5,len,19,5);ctx.fill();
   if(g.active||g.hover){ctx.lineWidth=1;ctx.strokeStyle='#bceadd';ctx.stroke()}
   let p=a-len/2+6;ctx.font=font;ctx.textBaseline='middle';ctx.textAlign='left';ctx.fillStyle='#f0f8ff';ctx.fillText(name,p,b+.5);
   ctx.fillStyle='#9cd8f8';ctx.fillText(count,p+ctx.measureText(name).width,b+.5);ctx.restore();
  }
 }
 function paint(){raf=0;if(!w||!h)return;config();groups=makeGroups().sort((a,b)=>a.y-b.y);baseMap();for(let g of groups)drawGroup(g);labels();$('compass').firstElementChild.style.transform='rotate('+rot+'rad)';$('zout').disabled=zoom<=.801;$('zin').disabled=zoom>=64.99}
 function hit(x,y){
  let best=null,min=10000;
  for(let g of groups){
   if(g.box&&x>=g.box[0]&&x<=g.box[2]&&y>=g.box[1]&&y<=g.box[3])return g;
   let dx=Math.abs(x-g.x),dy=Math.max(0,y-g.y,g.y-g.height-y);
   if(dx<Math.max(18,g.width/2+6)&&dy<15&&dx+dy<min){min=dx+dy;best=g}
  }return best
 }
 function hide(){tip.hidden=true;over=null;frame()}
 function hover(x,y){
  let g=hit(x,y);canvas.style.cursor=g?'pointer':'grab';over=g?.rows[0];frame();
  if(!g){tip.hidden=true;return}
  const precLabel={parcel:'Parcel',site:'Site',municipality:'Municipality',region:'Region',unmapped:'Unmapped'};
  const singleMeta=r=>'T'+r.tier+(r.timeline?.cod_year?' · COD '+r.timeline.cod_year:'')+' · '+(precLabel[r.precision]||r.precision);
  tip.innerHTML='<b>'+esc(g.size===1?g.rows[0].name:g.title+' · '+g.size+' records')+'</b>'+g.kinds.map(rows=>'<p style="color:'+colors[rows[0].stage]+'">'+stageNames[rows[0].stage]+(rows.length>1?' ('+rows.length+')':'')+' · '+mw(rows[0])+(rows.length>1&&rows[0].mw?' max':'')+'</p>').join('')+'<p>'+(g.size===1?esc(g.rows[0].city+', '+g.rows[0].prov)+' · '+esc(singleMeta(g.rows[0])):'Select to list these records')+'</p>';tip.hidden=false;tip.style.left=clamp(x+17,5,w-tip.offsetWidth-8)+'px';tip.style.top=clamp(y-tip.offsetHeight-15,5,h-tip.offsetHeight-10)+'px'
 }
 let drag=null,pointers=new Map(),pinch=0;
 const pos=e=>{let r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]};
 canvas.oncontextmenu=e=>e.preventDefault();
 canvas.onpointerdown=e=>{let [x,y]=pos(e);pointers.set(e.pointerId,[x,y]);canvas.setPointerCapture(e.pointerId);drag={x,y,sx:x,sy:y,rotate:e.button===2||e.shiftKey,moved:pointers.size>1};canvas.style.cursor='grabbing';hide();pinch=0};
 canvas.onpointermove=e=>{
  let [x,y]=pos(e);if(!drag){if(e.pointerType!=='touch')hover(x,y);return}
  pointers.set(e.pointerId,[x,y]);
  if(pointers.size>1){let [[x1,y1],[x2,y2]]=[...pointers.values()],s=Math.hypot(x1-x2,y1-y2);if(pinch>0)zoomBy(s/pinch,(x1+x2)/2,(y1+y2)/2);pinch=s;drag.moved=true;return}
  if(Math.hypot(x-drag.sx,y-drag.sy)>4)drag.moved=true;
  if(drag.moved){
   if(drag.rotate){rot+=(x-drag.x)/160;setPitch(clamp(pitch-(y-drag.y)*.2,10,68))}
   else{let a=world(drag.x,drag.y),b=world(x,y);cx+=a[0]-b[0];cy+=a[1]-b[1];bounds()}
   drag.x=x;drag.y=y;frame()
  }
 };
 canvas.onpointerup=e=>{let [x,y]=pos(e);pointers.delete(e.pointerId);if(drag&&!drag.moved&&!drag.rotate){let g=hit(x,y);if(g)selectGroup(g);else clearSubset()}
  if(!pointers.size){drag=null;canvas.style.cursor='grab'}else{[drag.x,drag.y]=[...pointers.values()][0];drag.moved=true}
 };
 canvas.onpointercancel=()=>{drag=null;pointers.clear();hide()};canvas.onpointerleave=hide;
 canvas.addEventListener('wheel',e=>{e.preventDefault();zoomBy(Math.exp(-clamp(e.deltaY,-200,200)*.0022),...pos(e))},{passive:false});
 canvas.ondblclick=e=>zoomBy(1.8,...pos(e));
 function turn(a){rot+=a;config();frame()}
 canvas.onkeydown=e=>{let k=e.key.toLowerCase();if(['arrowup','arrowdown','arrowleft','arrowright'].includes(k)){
  let o=world(w/2+({'arrowleft':-55,'arrowright':55}[k]||0),h/2+({'arrowup':-55,'arrowdown':55}[k]||0));[cx,cy]=o;bounds();frame()
 }else if(k==='+'||k==='=')zoomBy(1.5);else if(k==='-')zoomBy(1/1.5);else if(k==='a'||k==='d')turn(k==='a'?-.26:.26);else if(k==='home')home();else return;e.preventDefault()};
 $('home').onclick=home;$('zin').onclick=()=>zoomBy(1.65);$('zout').onclick=()=>zoomBy(1/1.65);$('leftturn').onclick=()=>turn(-15*R);$('rightturn').onclick=()=>turn(15*R);$('compass').onclick=()=>turn(-rot);
 $('two').onclick=()=>setPitch(0);$('three').onclick=()=>setPitch(+$('pitch').value);$('pitch').oninput=e=>setPitch(+e.target.value);
 terrain.onload=frame;terrain.src='terrain.webp';new ResizeObserver(resize).observe(canvas);document.fonts.ready.then(frame);resize();
 return {home,fit,resize,hide,save:()=>({cx,cy,rot,pitch,zoom}),restore:a=>{if(!a)return;({cx,cy,rot,pitch,zoom}=a);setPitch(pitch);hide()},set:rows=>{items=rows;hide()},select:(d,s=[])=>{choice=d;focusSet=s;hide()},highlight:d=>{over=d;frame()},locate:d=>{if(point(d))fit([d],true)}}
})();
