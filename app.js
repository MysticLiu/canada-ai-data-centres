const paths={
 map:'M2 5l6-2 8 3 6-2v15l-6 2-8-3-6 2z M8 3v15 M16 6v15',
 table:'M3 4h18v16H3z M3 10h18M3 15h18M10 4v16',
 book:'M12 6Q7 2 2 5v15q5-3 10 0 5-3 10 0V5q-5-3-10 1v14',
 download:'M12 3v12M7 10l5 5 5-5M3 15v5h18v-5',reset:'M3 4v6h6 M3 10a9 9 0 1 1 2 8',
 expand:'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',plus:'M4 12h16M12 4v16',minus:'M4 12h16',
 left:'M3 4v6h6M3 10a9 9 0 1 1 2 8',right:'M21 4v6h-6M21 10a9 9 0 1 0-2 8',
 search:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M16 16l6 6',x:'M5 5l14 14M19 5 5 19',check:'M4 12l5 5L20 6',
 sliders:'M3 7h6M14 7h7M3 17h11M19 17h2 M14 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M19 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
 link:'M7.5 12.5l-2 2a4 4 0 0 0 5.7 5.7l4.3-4.3a4 4 0 0 0 0-5.7M16.5 11.5l2-2a4 4 0 0 0-5.7-5.7L8.5 8.1a4 4 0 0 0 0 5.7M9 15l6-6',
 pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
};
const icon=(name,n=17)=>'<svg width="'+n+'" height="'+n+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(name==='check'?3:1.8)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
document.querySelectorAll('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i));
const provinces={AB:'Alberta',BC:'British Columbia',MB:'Manitoba',NB:'New Brunswick',NL:'Newfoundland and Labrador',NT:'Northwest Territories',NS:'Nova Scotia',ON:'Ontario',PE:'Prince Edward Island',QC:'Québec',SK:'Saskatchewan'};
const types={AI:'Dedicated AI',Mixed:'Mixed use',Ready:'Watchlist',Research:'Research'};
const stageDefs={online:'An active AI service or research system is reported. A site may still be ramping. For the optional watchlist, only the host facility or a prior deployment is documented.',building:'Construction, site work, conversion or equipment installation is reported. This can include a completed shell awaiting servers.',planning:'A schedule, utility application, land-use process or regulatory review is documented. Approval and financing can still be outstanding.',proposed:'An earlier concept or conditional proposal without sufficient evidence for the other stages. Off by default.'};
const stages=Object.keys(colors),statusTag=s=>'<span class="tag" style="--c:'+colors[s]+'"><i class="dot"></i>'+stageNames[s]+'</span>';
const normal=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const where=d=>d.city+', '+d.prov;
const flags=d=>[types[d.scope],!point(d)?'Unmapped':d.region?'Region only':d.hosted?'Hosted':''].filter(Boolean).join(' · ');
const defs={share:['Share of eligible IT load in use',5,100,5,100,'%'],pue:['PUE for gross facility power',1.05,1.65,.05,1.25,'×'],shell:['Powered shell · C$ per kW/month',45,150,1,94,''],colo:['Colocation · US$ per kW/month',80,250,5,150,''],gpu:['GPU cloud · US$M per IT MW/year',5,25,.5,15,'']},FX=1.4371;
let assumptions={},filtered=[],subset=[],active=null,groupTitle='',stageSet,tab=false,tableSort='',asc=true;
const ids=new Map(sites.map(d=>[d.id,d]));
const money=n=>n==null?'Undisclosed':'C$'+(n<1?Math.round(n*1000).toLocaleString('en-CA')+'K':n>=1000?(n/1000).toFixed(2)+'B':n.toFixed(1)+'M');
function scenario(d){
 if(!d.mw||d.scope==='Research'||d.region||d.nonSite||d.stage==='proposed')return null;
 let it=d.it??(d.basis==='IT'?d.mw:(d.treatGross||d.basis==='Facility')?d.mw/assumptions.pue:null);
 if(!it)return null;
 let load=it*assumptions.share*.01;
 return {it,load,shell:d.noShell||d.own||d.rent?null:load*assumptions.shell*.012,colo:d.noColoScenario||d.colo?null:load*assumptions.colo*.012*FX,gpu:d.skipGpu||d.gpuRev||d.scope==='Ready'?null:load*assumptions.gpu*FX};
}
function figure(d,key){
 let a=d[key];if(!a)return null;return {v:a[0]*(a[1]==='US'?FX:1),label:a[2]};
}
function headline(d,k){
 let a=figure(d,k);if(a)return a;
 if(k==='rent'&&d.own)return {v:null,label:'Owner-operated'};
 if(k==='rent'&&d.id==='bc7')return {v:null,label:'5% or minimum'};
 if(d.scope==='Research')return {v:null,label:'Research'};
 if(k==='rent'&&d.id==='qc0')return {v:null,label:'See colocation'};
 if(k==='colo'&&d.id==='ab18')return {v:null,label:'See project range'};
 if(k==='gpuRev'&&d.id==='ab19')return {v:null,label:'See site target'};
 if(d.id==='ab3'&&k==='gpuRev')return {v:null,label:'Internal use'};
 if(['ab0','pe0'].includes(d.id)&&k==='gpuRev')return {v:null,label:'See currency note'};
 let v=scenario(d)?.[{rent:'shell',colo:'colo',gpuRev:'gpu'}[k]];
 return v!=null?{v,label:'Scenario only'}:{v:null,label:'Undisclosed'}
}
function inputSetup(){
 $('inputs').innerHTML=Object.entries(defs).map(([key,[label,a,b,step,def,unit]])=>{
  assumptions[key]=def;return '<label>'+label+'<output id="output'+key+'">'+def+unit+'</output><input type="range" id="input'+key+'" min="'+a+'" max="'+b+'" value="'+def+'" step="'+step+'" aria-label="'+label+'"></label>'
 }).join('');
 for(let k in defs)$('input'+k).oninput=e=>{assumptions[k]=+e.target.value;$('output'+k).textContent=assumptions[k]+defs[k][5];refreshEcon()}
}
function refreshEcon(){if(active){let top=$('detail').scrollTop;show(active,false);$('detail').scrollTop=top}if(tab)table()}
function method(edit=false){let dl=$('methodDialog');dl.showModal();let b=dl.querySelector('.dialogbody');b.scrollTop=edit?$('assumptions').offsetTop-b.offsetTop-10:0}
$('defaults').onclick=()=>{inputSetup();refreshEcon()};$('method').onclick=()=>method();$('editAssumptions').onclick=()=>method(true);
document.querySelector('.close').onclick=()=>$('methodDialog').close();
$('methodDialog').onclick=e=>{if(e.target===$('methodDialog')){let b=e.target.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)e.target.close()}};
$('coverage').textContent='This is a public-source snapshot as of 11 December 2026. The default view covers reported AI use and announced AI projects, including mixed-use and research sites. It excludes early proposals and the optional watchlist of unverified deployments, AI-ready facilities and potential conversions. Use All types and enable Proposed for the full '+sites.length+'-record dataset. No qualifying site was verified in Yukon or Nunavut. The Northwest Territories proposal appears under Proposed. Undisclosed private deployments and small internal clusters can be missing.';
$('stageDefs').innerHTML=stages.map(s=>'<p>'+statusTag(s)+' '+stageDefs[s]+'</p>').join('');
for(let [code,name] of Object.entries(provinces))$('province').add(new Option(name,code));
for(let d of sites)d.text=normal([d.id,d.name,d.city,d.prov,provinces[d.prov],d.owner,d.provider,d.note,d.econ,d.gpuType,types[d.scope]].join(' '));
for(let s of stages){let b=document.createElement('button');b.id=s;b.className='filter';b.style.setProperty('--c',colors[s]);b.title=stageDefs[s];b.innerHTML='<span class="mark">'+icon('check',13)+'</span>'+stageNames[s]+' <span class="ct"></span>';b.onclick=()=>{stageSet.has(s)?stageSet.delete(s):stageSet.add(s);apply()};$('stageFilters').append(b)}
function matches(d){
 let type=$('kind').value,pr=$('province').value,term=normal($('search').value.trim());
 return (!pr||d.prov===pr)&&(type==='all'||(!type&&d.scope!=='Ready')||(type==='core'&&['AI','Mixed'].includes(d.scope))||type===d.scope||(type==='deals'&&d.financial)||(type==='facilities'&&d.scope!=='Research'&&d.scope!=='Ready'&&!d.hosted&&!d.region&&!d.nonSite&&point(d)))&&(!term||term.split(/\s+/).every(s=>d.text.includes(s)))
}
function sortList(rows){
 let k=$('sort').value;
 return [...rows].sort((a,b)=>(k==='feature'?a.rank-b.rank||stages.indexOf(a.stage)-stages.indexOf(b.stage):k==='mw'?(b.mw??-1)-(a.mw??-1):k==='prov'?a.prov.localeCompare(b.prov):k==='stage'?stages.indexOf(a.stage)-stages.indexOf(b.stage):0)||a.name.localeCompare(b.name))
}
function showing(){return sortList(subset.length?subset:filtered)}
function apply(refit=false){
 let valid=sites.filter(matches);filtered=valid.filter(d=>stageSet.has(d.stage));active=null;subset=[];groupTitle='';
 for(let s of stages){$(s).setAttribute('aria-pressed',stageSet.has(s));$(s).querySelector('.ct').textContent=valid.filter(d=>d.stage===s).length}
 atlas.set(filtered);atlas.select(null);if(refit&&!tab){if($('province').value||$('search').value.trim())atlas.fit(filtered);else atlas.home()}
 list();if(tab)table();$('export').disabled=!filtered.length
}
function reset(){
 stageSet=new Set(stages.slice(0,3));$('kind').value='';$('search').value='';$('sort').value='feature';$('province').value='';tableSort='';apply();atlas.home()
}
$('province').onchange=()=>apply(true);$('kind').onchange=()=>apply(true);$('search').oninput=()=>apply(true);$('reset').onclick=reset;$('sort').onchange=list;
const empty='<div class="empty">No matching records. Check whether the relevant project stage is enabled. <button class="resetAll">Reset filters</button></div>';
function list(){
 $('sidebar').hidden=tab;$('directory').hidden=tab;$('detail').hidden=true;
 let rows=showing();$('count').textContent=rows.length;let missing=rows.filter(d=>!point(d)).length;
 $('limits').hidden=!missing;$('limits').innerHTML=missing+' without a confirmed locality · <button id="seeUnknown">View records</button>';
 $('seeUnknown').onclick=()=>{subset=rows.filter(d=>!point(d));groupTitle='Unmapped';atlas.select(null,subset);list()};if(groupTitle==='Unmapped')$('limits').hidden=true;$('subset').hidden=!subset.length;
 $('subset').innerHTML=subset.length?'<span>'+esc(groupTitle)+' · '+subset.length+' of '+filtered.length+'</span><button id="allRows" aria-label="Clear map group">'+icon('x')+'</button>':'';
 if(subset.length)$('allRows').onclick=clearSubset;
 $('list').innerHTML=rows.map(d=>'<button class="row" data-id="'+d.id+'"><strong>'+esc(d.name)+'</strong><span class="value">'+mw(d)+'</span><span class="city">'+esc(where(d))+'</span><span class="basis">'+(d.mw?d.basis:'')+'</span><span class="last">'+statusTag(d.stage)+(d.scope!=='AI'||d.region||d.hosted||!point(d)?'<span class="extra">'+esc(!point(d)?'Unmapped':d.region?'Region only':d.hosted?'Hosted':types[d.scope])+'</span>':'')+'</span></button>').join('')||empty;
 $('list').scrollTop=0;
 for(let el of $('list').querySelectorAll('.row')){el.onmouseenter=()=>atlas.highlight(ids.get(el.dataset.id));el.onmouseleave=()=>atlas.highlight(null)}
}
function clearSubset(){subset=[];groupTitle='';active=null;atlas.select(null);list();if(tab)table()}
function selectGroup(g){
 if(g.rows.length===1){subset=[];show(g.rows[0])}
 else{active=null;subset=g.rows;groupTitle=g.title;atlas.select(null,subset);list();if(innerWidth<=760)$('sidebar').scrollIntoView({block:'start'})}
}
const metric=(label,v,desc='')=>'<div class="metric"><div>'+esc(label)+(desc?'<small>'+esc(desc)+'</small>':'')+'</div><b class="'+(v==null?'na':'')+'">'+money(v)+'</b></div>';
function financials(d){
 let s=scenario(d),a='';
 if(d.scope==='Research')return '<p>Research infrastructure. Commercial lease income and compute sales are unavailable. No rental model is applied.</p>';
 if(d.rent)a+=metric('Property rent',figure(d,'rent').v,d.rent[2]);
 else if(d.id==='qc0')a+='<p class="footnote">WhiteFiber owns the property and bills its tenant for colocation.</p>';else if(d.own)a+='<p class="footnote">Owner-operated facility. No separate property rent assumed.</p>';
 else a+='<p class="footnote">Property rent is undisclosed.</p>';
 if(d.colo)a+=metric('Colocation / facility',figure(d,'colo').v,d.colo[2]);
 if(d.gpuRev)a+=metric('Compute provider',figure(d,'gpuRev').v,d.gpuRev[2]);
 else a+='<p class="footnote">'+(d.id==='ab3'?'Meta uses this capacity internally. No separate compute sales.':'Site-level compute revenue is undisclosed.')+'</p>';
 if(d.econ)a+='<p class="footnote">'+esc(d.econ)+'</p>';
 if(s&&[s.shell,s.colo,s.gpu].some(x=>x!=null)){
  let basis=d.it?'Published IT block':d.basis==='IT'?(d.estimated?'Estimated IT block':'Reported IT block'):d.treatGross?'Rating treated as gross power':'Gross facility power';
  a+='<details class="sim" open><summary>Illustrative annual scenario</summary><p class="footnote">'+basis+' · '+fmt(s.it)+' MW IT'+(d.basis!=='IT'&&!d.it?' at '+assumptions.pue+' PUE':'')+' · '+assumptions.share+'% utilized.</p>';
  if(s.shell!=null)a+=metric('Powered-shell rent',s.shell);
  if(s.colo!=null)a+=metric('Colocation revenue',s.colo);
  if(s.gpu!=null)a+=metric('GPU cloud equivalent',s.gpu);
  a+='<p class="footnote">Hypothetical full-year values. '+(d.stage!=='online'?'Requires completion and occupancy. ':'')+(d.scope==='Mixed'?'The site includes other workloads. The default applies the model to the whole eligible block. ':'')+(s.colo!=null&&s.shell!=null?'Shell and colocation are alternative cases. ':'')+'No contract is implied.</p><button class="bare model">'+icon('sliders')+'Change assumptions</button></details>';
 }else if(!d.econ&&!d.gpuRev&&!d.colo&&!d.rent&&d.id!=='ab3')a+='<p class="footnote">Insufficient load or transaction detail to model this site.</p>';
 return a
}
let lastScroll=0,lastView=null;
function show(d,move=true){
 if(!active){lastScroll=$('list').scrollTop;lastView=tab?null:atlas.save();}
 active=d;$('sidebar').hidden=false;$('directory').hidden=true;$('detail').hidden=false;atlas.select(d);
 if(move&&!tab&&point(d))atlas.locate(d);
 const src=d.sources.map(([label,link])=>'<a target="_blank" rel="noopener noreferrer" href="'+esc(link)+'">'+icon('link',15)+esc(label)+'</a>').join('');
 $('detail').innerHTML='<div class="detailnav"><button id="back">'+icon('x',16)+(tab?'Back to table':subset.length?'Back to group':'Back to directory')+'</button>'+(point(d)?'<button id="locate">'+icon('pin',16)+'Locate</button>':'')+'</div><div class="detailmain"><div class="line">'+statusTag(d.stage)+'<span class="muted">'+esc(flags(d))+'</span></div><h2>'+esc(d.name)+'</h2><p class="sub">'+esc(where(d))+'</p><div class="power">'+mw(d)+' <small>'+esc(d.mw?d.basis+' '+(d.basis==='Power'?'rating':d.basis==='System'?'consumption':'capacity'):'capacity')+'</small></div>'+(d.gpu?'<p class="sub">'+(d.estimatedGpu?'Estimated · ':'')+d.gpu.toLocaleString('en-CA')+' × '+esc(d.gpuType||'GPUs')+'</p>':'')+'<section><div class="field"><label>Landlord, owner or sponsor</label>'+esc(d.owner)+'</div><div class="field"><label>Compute provider / tenant</label>'+esc(d.provider)+'</div><p>'+esc(d.note)+'</p></section><section><h3>Annual economics · CAD</h3>'+financials(d)+'</section><section class="sources"><h3>Evidence</h3><p class="footnote">Source or review month · '+esc(d.date)+'</p>'+src+'<button class="bare model">'+icon('book')+'Methodology & assumptions</button></section></div>';
 $('detail').scrollTop=0;$('back').onclick=back;
 if($('locate'))$('locate').onclick=()=>{if(tab)view(false,true);atlas.locate(d);$('maparea').scrollIntoView({block:'center'})};
 for(let b of $('detail').querySelectorAll('.model'))b.onclick=()=>method(true);
 if(move&&innerWidth<=760&&!tab)$('sidebar').scrollIntoView({block:'start'})
}
function back(){if(!tab)atlas.restore(lastView);active=null;atlas.select(null,subset);list();$('list').scrollTop=lastScroll;if(innerWidth<=760&&!tab)$('sidebar').scrollIntoView({block:'start'})}
function view(t,preserve=false){
 tab=t;$('views').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.id===(t?'tableMode':'mapMode')));
 $('layout').classList.toggle('tableView',t);$('maparea').hidden=t;$('grid').hidden=!t;
 $(t?'tableSearch':'find').append(document.querySelector('.searchbox'));
 if(!preserve)active=null;
 if(t){list();table()}else{atlas.resize();atlas.select(active,subset);if(active)show(active,false);else list();if(!preserve){if($('province').value||$('search').value)atlas.fit(filtered);else atlas.home()}}
}
$('mapMode').onclick=()=>view(false);$('tableMode').onclick=()=>view(true);
document.addEventListener('click',e=>{let el=e.target.closest('[data-id]');if(el)show(ids.get(el.dataset.id));if(e.target.closest('.resetAll'))reset()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('methodDialog').open){if(active)back();else if(subset.length)clearSubset()}});
const cols=[['name','Site / deployment'],['city','Location'],['stage','Stage'],['mw','Capacity'],['owner','Landlord / sponsor'],['provider','Compute provider / tenant'],['rent','Rent · C$/yr'],['colo','Colocation · C$/yr'],['gpuRev','Compute · C$/yr']];
function table(){
 const get=(d,k)=>['rent','colo','gpuRev'].includes(k)?headline(d,k).v:k==='stage'?stages.indexOf(d.stage):d[k];
 let arr=showing();
 if(tableSort)arr.sort((a,b)=>{let x=get(a,tableSort),y=get(b,tableSort);return x==null?y==null?0:1:y==null?-1:(asc?1:-1)*(typeof x==='number'?x-y:x.localeCompare(y))});
 $('gridCount').innerHTML=arr.length+' records'+(subset.length?' · <button class="bare" id="clearSelection">Clear group</button>':'');if(subset.length)$('clearSelection').onclick=clearSubset;
 document.querySelector('thead').innerHTML='<tr>'+cols.map(([key,title])=>'<th><button data-sort="'+key+'">'+title+(tableSort===key?(asc?' ▲':' ▼'):'')+'</button></th>').join('')+'</tr>';
 for(let el of document.querySelectorAll('th button'))el.onclick=()=>{let k=el.dataset.sort;asc=tableSort===k?!asc:!['mw','rent','colo','gpuRev'].includes(k);tableSort=k;table()};
 document.querySelector('tbody').innerHTML=arr.map(d=>'<tr data-id="'+d.id+'"><td><button>'+esc(d.name)+'</button><small>'+esc(flags(d))+'</small></td><td>'+esc(where(d))+'</td><td>'+statusTag(d.stage)+'</td><td class="num">'+mw(d)+'<small>'+(d.mw?d.basis:'')+'</small></td><td>'+esc(d.owner)+'</td><td>'+esc(d.provider)+'</td>'+['rent','colo','gpuRev'].map(k=>{let x=headline(d,k);return '<td class="num">'+(x.v==null?'—':money(x.v))+'<small>'+esc(x.label)+'</small></td>'}).join('')+'</tr>').join('')||'<tr><td colspan="9">'+empty+'</td></tr>'
}
function exportRow(d,original=false){
 const r={...d.record};
 if(!original && Object.entries(defs).some(([key,def])=>assumptions[key]!==def[4])){
  const s=scenario(d);
  const cad=v=>v==null?'':Math.round(v*1e6);
  Object.assign(r,{
   'Scenario IT MW':s?.it.toFixed(4)??'',
   'Scenario IT MW in use':s?Number(s.load.toFixed(4)):'',
   'Scenario shell CAD yearly':cad(s?.shell),'Scenario colo CAD yearly':cad(s?.colo),
   'Scenario compute CAD yearly':cad(s?.gpu),'Scenario use %':assumptions.share,
   'PUE assumption':assumptions.pue,'Shell CAD per kW mo':assumptions.shell,
   'Colo USD per kW mo':assumptions.colo,'GPU USD millions per IT MW yr':assumptions.gpu
  });
 }
 return columns.map(k=>r[k]);
}
function csv(original=false){
 const rows=original?sites:showing();
 const header=columns,a=rows.map(d=>exportRow(d,original));
 const quote=s=>'"'+String(s??'').replace(/"/g,'""')+'"';
 let url=URL.createObjectURL(new Blob(['\ufeff'+[header,...a].map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}));let el=document.createElement('a');el.href=url;el.download=original?'Canada_AI_Data_Centres_Full_2026-12-11_verified.csv':'Canada_AI_Data_Centres_2026-12-11_filtered_'+rows.length+'.csv';document.body.append(el);el.click();el.remove();setTimeout(()=>URL.revokeObjectURL(url),5000)
}
$('fullExport').onclick=()=>csv(true);$('export').onclick=()=>csv();inputSetup();reset()
