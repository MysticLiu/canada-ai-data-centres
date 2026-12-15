const paths={
 map:'M2 5l6-2 8 3 6-2v15l-6 2-8-3-6 2z M8 3v15 M16 6v15',
 table:'M3 4h18v16H3z M3 10h18M3 15h18M10 4v16',
 chart:'M3 3v18h18 M7 16v-5 M12 16V8 M17 16v-8',
 rss:'M4 11a9 9 0 0 1 9 9 M4 4a16 16 0 0 1 16 16 M5 19a1 1 0 1 0 0.01 0',
 book:'M12 6Q7 2 2 5v15q5-3 10 0 5-3 10 0V5q-5-3-10 1v14',
 download:'M12 3v12M7 10l5 5 5-5M3 15v5h18v-5',reset:'M3 4v6h6 M3 10a9 9 0 1 1 2 8',
 expand:'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',plus:'M4 12h16M12 4v16',minus:'M4 12h16',
 left:'M3 4v6h6M3 10a9 9 0 1 1 2 8',right:'M21 4v6h-6M21 10a9 9 0 1 0-2 8',
 search:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M16 16l6 6',x:'M5 5l14 14M19 5 5 19',check:'M4 12l5 5L20 6',
 sliders:'M3 7h6M14 7h7M3 17h11M19 17h2 M14 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M19 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0',
 link:'M7.5 12.5l-2 2a4 4 0 0 0 5.7 5.7l4.3-4.3a4 4 0 0 0 0-5.7M16.5 11.5l2-2a4 4 0 0 0-5.7-5.7L8.5 8.1a4 4 0 0 0 0 5.7M9 15l6-6',
 pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 copy:'M9 9h10v10H9z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'
};
const icon=(name,n=17)=>'<svg width="'+n+'" height="'+n+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(name==='check'?3:1.8)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[name]+'"/></svg>';
document.querySelectorAll('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i));

const provinces={AB:'Alberta',BC:'British Columbia',MB:'Manitoba',NB:'New Brunswick',NL:'Newfoundland and Labrador',NT:'Northwest Territories',NS:'Nova Scotia',ON:'Ontario',PE:'Prince Edward Island',QC:'Québec',SK:'Saskatchewan'};
const types={AI:'Dedicated AI',Mixed:'Mixed use',Ready:'Watchlist',Research:'Research'};
const stageDefs={online:'An active AI service or research system is reported. A site may still be ramping. For the optional watchlist, only the host facility or a prior deployment is documented.',building:'Construction, site work, conversion or equipment installation is reported. This can include a completed shell awaiting servers.',planning:'A schedule, utility application, land-use process or regulatory review is documented. Approval and financing can still be outstanding.',proposed:'An earlier concept or conditional proposal without sufficient evidence for the other stages. Off by default.'};
const roleLabels={campus:'Primary campus',phase:'Campus phase',hosted_deployment:'Hosted deployment',regional_cloud:'Regional cloud',unlocated_program:'Unlocated program',research_system:'Research system'};
const tierMeta=registryMeta.verification_tiers;
const precMeta=registryMeta.location_precisions;
const REPO_URL=registryMeta.repo_url||'https://github.com/MysticLiu/canada-ai-data-centres';

const stages=Object.keys(colors),statusTag=s=>'<span class="tag" style="--c:'+colors[s]+'"><i class="dot"></i>'+stageNames[s]+'</span>';
const tierBadge=(t,full=false)=>t?'<span class="tierBadge t'+t+'" title="'+esc(tierMeta[t].short+': '+tierMeta[t].description)+'">T'+t+(full?' · '+esc(tierMeta[t].short):'')+'</span>':'';
const normal=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const where=d=>d.city+', '+d.prov;
const flags=d=>[types[d.scope],!point(d)?'Unmapped':d.region?'Region only':d.hosted?'Hosted':d.parentId?'Phase':''].filter(Boolean).join(' · ');

const FX=registryMeta.fx.cad_per_usd;
const defs={
 share:['Share of eligible IT load in use',5,100,5,registryMeta.benchmarks.share_pct,'%','econ'],
 pue:['PUE for gross facility power',1.05,1.65,.05,registryMeta.benchmarks.pue,'×','econ'],
 shell:['Powered shell · C$ per kW/month',45,150,1,registryMeta.benchmarks.shell_cad_kw_mo,'','econ'],
 colo:['Colocation · US$ per kW/month',80,250,5,registryMeta.benchmarks.colo_usd_kw_mo,'','econ'],
 gpu:['GPU cloud · US$M per IT MW/year',5,25,.5,registryMeta.benchmarks.gpu_usd_m_per_it_mw_yr,'','econ'],
 pOnline:['Realization weight · Online',50,100,5,registryMeta.stage_probabilities.online,'%','prob'],
 pBuilding:['Realization weight · Construction',20,100,5,registryMeta.stage_probabilities.building,'%','prob'],
 pPlanning:['Realization weight · Planning & permits',0,100,5,registryMeta.stage_probabilities.planning,'%','prob'],
 pProposed:['Realization weight · Proposed',0,100,5,registryMeta.stage_probabilities.proposed,'%','prob']
};

let assumptions={},filtered=[],subset=[],active=null,groupTitle='',stageSet,mode='map',tableSort='',asc=true;
let anaBasis='it',anaWeight='raw',syncSuspended=false;
const ids=new Map(sites.map(d=>[d.id,d]));
const money=n=>n==null?'Undisclosed':'C$'+(n<1?Math.round(n*1000).toLocaleString('en-CA')+'K':n>=1000?(n/1000).toFixed(2)+'B':n.toFixed(1)+'M');
const fmtMw=n=>n>=1000?(n/1000).toFixed(2)+' GW':(n>=100?Math.round(n).toLocaleString('en-CA'):Number(n.toFixed(1)).toLocaleString('en-CA'))+' MW';
const stageProb=s=>({online:assumptions.pOnline,building:assumptions.pBuilding,planning:assumptions.pPlanning,proposed:assumptions.pProposed}[s]??0)/100;

function itEquivalentMw(d){
 if(!d.mw)return 0;
 if(d.it!=null)return d.it;
 if(d.basis==='IT')return d.mw;
 if(d.basis==='Facility'||d.treatGross)return d.mw/assumptions.pue;
 return 0;
}
function grossOtherMw(d){
 if(!d.mw)return 0;
 if(itEquivalentMw(d)>0)return 0;
 return d.mw;
}
function analyticsMw(d){
 const raw=anaBasis==='it'?itEquivalentMw(d):(itEquivalentMw(d)+grossOtherMw(d));
 return anaWeight==='weighted'?raw*stageProb(d.stage):raw;
}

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
 if(d.scope==='Research')return {v:null,label:'Research'};
 const fb=d.fallbacks?.[k];
 if(fb&&fb!=='Undisclosed'&&fb!=='Scenario only')return {v:null,label:fb};
 let v=scenario(d)?.[{rent:'shell',colo:'colo',gpuRev:'gpu'}[k]];
 return v!=null?{v,label:'Scenario only'}:{v:null,label:fb||'Undisclosed'};
}

function inputSetup(){
 const econRows=Object.entries(defs).filter(([,v])=>v[6]==='econ');
 const probRows=Object.entries(defs).filter(([,v])=>v[6]==='prob');
 const renderRow=([key,[label,a,b,step,def,unit]])=>{
  assumptions[key]=def;
  return '<label>'+label+'<output id="output'+key+'">'+def+unit+'</output><input type="range" id="input'+key+'" min="'+a+'" max="'+b+'" value="'+def+'" step="'+step+'" aria-label="'+label+'"></label>';
 };
 $('inputs').innerHTML='<div class="inputGroupTitle">Annual Revenue &amp; PUE Assumptions</div>'+econRows.map(renderRow).join('')+'<div class="inputGroupTitle">Analytics Pipeline Realization Weights</div>'+probRows.map(renderRow).join('');
 for(let k in defs)$('input'+k).oninput=e=>{assumptions[k]=+e.target.value;$('output'+k).textContent=assumptions[k]+defs[k][5];refreshEcon()};
}
function refreshEcon(){
 if(active){let top=$('detail').scrollTop;show(active,false);$('detail').scrollTop=top}
 if(mode==='table')table();
 if(mode==='analytics')renderAnalytics();
}

function openDialog(id,scrollToId=null){
 let dl=$(id);dl.showModal();
 let b=dl.querySelector('.dialogbody');
 b.scrollTop=scrollToId&&$(scrollToId)?$(scrollToId).offsetTop-b.offsetTop-10:0;
}
function renderChangelog(){
 $('chgCount').textContent=registryChangelog.length;
 const typeLabels={registry:'Registry',milestone:'Milestone',filing:'Regulatory Filing',stage_change:'Stage Change',correction:'Correction'};
 $('changelogList').innerHTML='<div class="chgList">'+registryChangelog.map(c=>{
  const site=c.site_id?ids.get(c.site_id):null;
  return '<article class="chgCard"><div class="chgTop"><span class="chgDate">'+esc(c.date)+'</span><span class="chgType">'+esc(typeLabels[c.type]||c.type)+'</span></div><h4>'+esc(c.title)+'</h4><p>'+esc(c.summary)+'</p><div class="chgActions">'+(site?'<button class="chgSiteBtn" data-open-site="'+esc(site.id)+'">View '+esc(site.name)+' →</button>':'')+(c.source_url?'<a href="'+esc(c.source_url)+'" target="_blank" rel="noopener noreferrer">'+icon('link',13)+' Primary source</a>':'')+'</div></article>';
 }).join('')+'</div>';
}

$('defaults').onclick=()=>{inputSetup();refreshEcon()};
$('method').onclick=()=>openDialog('methodDialog');
$('editAssumptions').onclick=()=>openDialog('methodDialog','assumptions');
$('changelogBtn').onclick=()=>openDialog('changelogDialog');
for(const dl of [$('methodDialog'),$('changelogDialog')]){
 dl.querySelector('[data-close]').onclick=()=>dl.close();
 dl.onclick=e=>{if(e.target===dl){let b=dl.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dl.close()}};
}

const fmtIsoDate=iso=>{if(!iso||!/^\d{4}-\d{2}-\d{2}$/.test(iso))return iso||'';const [y,m,d]=iso.split('-').map(Number);const mo=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m-1];return d+' '+mo+' '+y};
if($('datelineDate'))$('datelineDate').textContent=fmtIsoDate(registryMeta.registry_updated);
if($('fxSummary'))$('fxSummary').innerHTML='All headline amounts are in Canadian dollars at C$'+esc(registryMeta.fx.cad_per_usd)+' per US$1 from the <a href="'+esc(registryMeta.fx.source_url)+'" target="_blank" rel="noopener">Bank of Canada</a> ('+esc(registryMeta.fx.date)+'). <b>Rent</b> pays the property owner; <b>Colocation</b> pays the facility operator; <b>Compute revenue</b> pays for server/accelerator access. These cash flows overlap and must not be summed.';
$('coverage').textContent='Living Registry v'+registryMeta.registry_version+' (baseline snapshot '+registryMeta.snapshot_date+', updated '+registryMeta.registry_updated+'). The default view covers reported AI use and announced AI projects, including mixed-use and research sites, excluding early proposals and the optional watchlist. Use All types and enable Proposed for all '+sites.length+' records. No qualifying site was verified in Yukon or Nunavut.';
$('fullExportLabel').textContent='Download all '+sites.length+' records · '+columns.length+' columns (CSV)';
$('stageDefs').innerHTML=stages.map(s=>'<p>'+statusTag(s)+' '+stageDefs[s]+'</p>').join('');
$('tierDefs').innerHTML=[1,2,3,4].map(t=>'<p>'+tierBadge(t,true)+' — '+esc(tierMeta[t].description)+'</p>').join('');
$('precisionDefs').innerHTML=Object.entries(precMeta).map(([,v])=>'<p><b>'+esc(v.label)+'</b> — '+esc(v.description)+'</p>').join('');

for(let [code,name] of Object.entries(provinces))$('province').add(new Option(name,code));
for(let d of sites){
 const regStr=(d.regIds||[]).map(r=>r.authority+' '+r.id).join(' ');
 d.text=normal([d.id,d.name,d.city,d.prov,provinces[d.prov],d.owner,d.provider,d.note,d.econ,d.gpuType,types[d.scope],regStr,d.precision,d.timeline?.cod_label,d.hierarchy?.campus_group,'t'+d.tier].join(' '));
}
for(let s of stages){
 let b=document.createElement('button');b.id=s;b.className='filter';b.style.setProperty('--c',colors[s]);b.title=stageDefs[s];
 b.innerHTML='<span class="mark">'+icon('check',13)+'</span>'+stageNames[s]+' <span class="ct"></span>';
 b.onclick=()=>{stageSet.has(s)?stageSet.delete(s):stageSet.add(s);apply()};
 $('stageFilters').append(b);
}

function matches(d){
 let type=$('kind').value,pr=$('province').value,tr=$('tier').value,term=normal($('search').value.trim());
 const okProv=!pr||d.prov===pr;
 const okType=type==='all'||(!type&&d.scope!=='Ready')||(type==='core'&&['AI','Mixed'].includes(d.scope))||type===d.scope||(type==='deals'&&d.financial)||(type==='dedup'&&d.rollupEligible)||(type==='estimates'&&(d.evidence.hasSecondaryEstimate||d.capacityTier===4))||(type==='stale'&&d.evidence.stale60d)||(type==='facilities'&&d.scope!=='Research'&&d.scope!=='Ready'&&!d.hosted&&!d.region&&!d.nonSite&&point(d));
 const okTier=!tr||(tr==='12'?d.tier<=2:String(d.tier)===tr);
 const okTerm=!term||term.split(/\s+/).every(s=>d.text.includes(s));
 return okProv&&okType&&okTier&&okTerm;
}

function sortList(rows){
 let k=$('sort').value;
 return [...rows].sort((a,b)=>{
  if(k==='feature')return (a.rank-b.rank)||stages.indexOf(a.stage)-stages.indexOf(b.stage)||a.name.localeCompare(b.name);
  if(k==='mw')return (b.mw??-1)-(a.mw??-1)||a.name.localeCompare(b.name);
  if(k==='tier')return (a.tier-b.tier)||(b.mw??-1)-(a.mw??-1)||a.name.localeCompare(b.name);
  if(k==='cod'){
   const ya=a.timeline?.cod_year??9999,yb=b.timeline?.cod_year??9999;
   return (ya-yb)||(b.mw??-1)-(a.mw??-1)||a.name.localeCompare(b.name);
  }
  if(k==='prov')return a.prov.localeCompare(b.prov)||a.name.localeCompare(b.name);
  if(k==='stage')return stages.indexOf(a.stage)-stages.indexOf(b.stage)||a.name.localeCompare(b.name);
  return a.name.localeCompare(b.name);
 });
}
function showing(){return sortList(subset.length?subset:filtered)}

function syncUrl(){
 if(syncSuspended)return;
 try{
  const p=new URLSearchParams();
  if(mode!=='map')p.set('view',mode);
  if(active)p.set('site',active.id);
  if($('province').value)p.set('prov',$('province').value);
  if($('kind').value)p.set('kind',$('kind').value);
  if($('tier').value)p.set('tier',$('tier').value);
  const st=[...stageSet];
  if(st.length!==3||st.join(',')!=='online,building,planning')p.set('stages',st.join(','));
  if($('search').value.trim())p.set('q',$('search').value.trim());
  const qs=p.toString();
  if(location.protocol!=='file:'){
   history.replaceState(null,'',qs?'?'+qs:location.pathname);
  }else{
   const h=qs?'#'+qs:'';
   if(location.hash!==h)history.replaceState(null,'',h||location.pathname);
  }
 }catch{}
}

function apply(refit=false){
 let valid=sites.filter(matches);filtered=valid.filter(d=>stageSet.has(d.stage));
 if(active&&!filtered.includes(active))active=null;
 subset=[];groupTitle='';
 for(let s of stages){$(s).setAttribute('aria-pressed',stageSet.has(s));$(s).querySelector('.ct').textContent=valid.filter(d=>d.stage===s).length}
 atlas.set(filtered);atlas.select(active);
 if(refit&&mode==='map'){if($('province').value||$('search').value.trim())atlas.fit(filtered);else atlas.home()}
 if(active)show(active,false);else list();
 if(mode==='table')table();
 if(mode==='analytics')renderAnalytics();
 $('export').disabled=!filtered.length;
 syncUrl();
}

function reset(){
 stageSet=new Set(stages.slice(0,3));
 $('kind').value='';$('tier').value='';$('search').value='';$('sort').value='feature';$('province').value='';
 tableSort='';active=null;apply();if(mode==='map')atlas.home();
}

$('province').onchange=()=>apply(true);
$('kind').onchange=()=>apply(true);
$('tier').onchange=()=>apply(true);
$('search').oninput=()=>apply(true);
$('reset').onclick=reset;
$('sort').onchange=list;

const empty='<div class="empty">No matching records. Check whether the relevant stage or evidence tier is enabled. <button class="resetAll">Reset filters</button></div>';

function list(){
 const hideAside=mode!=='map';
 $('sidebar').hidden=hideAside;$('directory').hidden=hideAside;$('detail').hidden=true;
 let rows=showing();$('count').textContent=rows.length;let missing=rows.filter(d=>!point(d)).length;
 $('limits').hidden=!missing;$('limits').innerHTML=missing+' without a confirmed locality · <button id="seeUnknown">View records</button>';
 $('seeUnknown').onclick=()=>{subset=rows.filter(d=>!point(d));groupTitle='Unmapped';atlas.select(null,subset);list()};
 if(groupTitle==='Unmapped')$('limits').hidden=true;
 $('subset').hidden=!subset.length;
 $('subset').innerHTML=subset.length?'<span>'+esc(groupTitle)+' · '+subset.length+' of '+filtered.length+'</span><button id="allRows" aria-label="Clear map group">'+icon('x')+'</button>':'';
 if(subset.length)$('allRows').onclick=clearSubset;
 $('list').innerHTML=rows.map(d=>{
  const codChip=d.timeline?.cod_year&&d.stage!=='online'?'<span class="codPill">'+d.timeline.cod_year+'</span>':'';
  const extraLabel=!point(d)?'Unmapped':d.region?'Region only':d.hosted?'Hosted':d.parentId?'Phase':d.scope!=='AI'?types[d.scope]:'';
  return '<button class="row" data-id="'+d.id+'"><strong>'+esc(d.name)+'</strong><span class="value">'+mw(d)+'</span><span class="city">'+esc(where(d))+'</span><span class="basis">'+(d.mw?d.basis:'')+'</span><span class="last">'+statusTag(d.stage)+tierBadge(d.tier)+codChip+(extraLabel?'<span class="extra">'+esc(extraLabel)+'</span>':'')+'</span></button>';
 }).join('')||empty;
 $('list').scrollTop=0;
 for(let el of $('list').querySelectorAll('.row')){el.onmouseenter=()=>atlas.highlight(ids.get(el.dataset.id));el.onmouseleave=()=>atlas.highlight(null)}
}
function clearSubset(){subset=[];groupTitle='';active=null;atlas.select(null);list();if(mode==='table')table();syncUrl()}
function selectGroup(g){
 if(g.rows.length===1){subset=[];show(g.rows[0])}
 else{active=null;subset=g.rows;groupTitle=g.title;atlas.select(null,subset);list();if(innerWidth<=760)$('sidebar').scrollIntoView({block:'start'})}
}

const metric=(label,v,desc='')=>'<div class="metric"><div>'+esc(label)+(desc?'<small>'+esc(desc)+'</small>':'')+'</div><b class="'+(v==null?'na':'')+'">'+money(v)+'</b></div>';

function financials(d){
 let s=scenario(d),a='';
 if(d.scope==='Research')return '<p>Research infrastructure. Commercial lease income and compute sales are unavailable. No rental model is applied.</p>';
 if(d.rent)a+=metric('Property rent',figure(d,'rent').v,d.rent[2]);
 else if(d.fallbacks?.ownerNote)a+='<p class="footnote">'+esc(d.fallbacks.ownerNote)+'</p>';
 else if(d.own)a+='<p class="footnote">Owner-operated facility. No separate property rent assumed.</p>';
 else a+='<p class="footnote">Property rent is undisclosed.</p>';
 if(d.colo)a+=metric('Colocation / facility',figure(d,'colo').v,d.colo[2]);
 if(d.gpuRev)a+=metric('Compute provider',figure(d,'gpuRev').v,d.gpuRev[2]);
 else a+='<p class="footnote">'+esc(d.fallbacks?.computeNote||'Site-level compute revenue is undisclosed.')+'</p>';
 if(d.econ)a+='<p class="footnote">'+esc(d.econ)+'</p>';
 if(s&&[s.shell,s.colo,s.gpu].some(x=>x!=null)){
  let basis=d.it?'Published IT block':d.basis==='IT'?(d.estimated?'Estimated IT block':'Reported IT block'):d.treatGross?'Rating treated as gross power':'Gross facility power';
  a+='<details class="sim" open><summary>Illustrative annual scenario</summary><p class="footnote">'+basis+' · '+fmt(s.it)+' MW IT'+(d.basis!=='IT'&&!d.it?' at '+assumptions.pue+' PUE':'')+' · '+assumptions.share+'% utilized.</p>';
  if(s.shell!=null)a+=metric('Powered-shell rent',s.shell);
  if(s.colo!=null)a+=metric('Colocation revenue',s.colo);
  if(s.gpu!=null)a+=metric('GPU cloud equivalent',s.gpu);
  a+='<p class="footnote">Hypothetical full-year values. '+(d.stage!=='online'?'Requires completion and occupancy. ':'')+(d.scope==='Mixed'?'The site includes other workloads. The default applies the model to the whole eligible block. ':'')+(s.colo!=null&&s.shell!=null?'Shell and colocation are alternative cases. ':'')+'No contract is implied.</p><button class="bare model">'+icon('sliders')+'Change assumptions</button></details>';
 }else if(!d.econ&&!d.gpuRev&&!d.colo&&!d.rent&&!d.fallbacks?.computeNote)a+='<p class="footnote">Insufficient load or transaction detail to model this site.</p>';
 return a;
}

function hierarchyHtml(d){
 const parent=d.parentId?ids.get(d.parentId):null;
 const kids=(d.children||[]).map(cid=>ids.get(cid)).filter(Boolean);
 const rollStatus=d.rollupEligible
  ?'<span class="metaPill good">Included in deduplicated rollups</span>'
  :'<span class="metaPill warn">Excluded from rollups</span>';
 let links='';
 if(parent){
  links+='<button class="hierBtn" data-id="'+parent.id+'"><span>↑ Parent campus: '+esc(parent.name)+'</span><small>'+mw(parent)+'</small></button>';
 }
 if(kids.length){
  const totalMw=(d.mw||0)+kids.reduce((acc,k)=>acc+(k.mw||0),0);
  links+=kids.map(k=>'<button class="hierBtn" data-id="'+k.id+'"><span>↳ Phase: '+esc(k.name)+' ('+esc(stageNames[k.stage])+')</span><small>'+mw(k)+'</small></button>').join('');
  if(totalMw>0)links+='<div class="hierRow" style="margin-top:3px"><span>Combined incremental campus total</span><b>'+fmtMw(totalMw)+'</b></div>';
 }
 return '<section><h3>Campus hierarchy &amp; timeline</h3><div class="hierBox"><div class="hierRow"><span>Record role</span><b>'+esc(roleLabels[d.hierarchy.record_role]||d.hierarchy.record_role)+'</b></div><div class="hierRow"><span>Target COD / delivery</span><b>'+esc(d.timeline.cod_label||'Undisclosed')+'</b></div><div class="hierRow"><span>Coordinate precision</span><b>'+esc(precMeta[d.precision]?.label||d.precision)+'</b></div><div class="hierRow"><span>Rollup accounting</span><span>'+rollStatus+'</span></div>'+(d.hierarchy.rollup_exclusion_reason?'<p class="footnote" style="margin:0">'+esc(d.hierarchy.rollup_exclusion_reason)+'</p>':'')+(links?'<div class="hierLinks">'+links+'</div>':'')+'</div></section>';
}

function evidenceHtml(d){
 const regs=d.regIds||[];
 const regHtml=regs.length
  ?'<div class="regGrid">'+regs.map(r=>'<a class="regChip" target="_blank" rel="noopener noreferrer" href="'+esc(r.url)+'"><strong>'+esc(r.id)+'</strong><span>'+esc(r.authority)+' · '+esc(r.kind)+'</span></a>').join('')+'</div>'
  :'';
 const targetHtml=d.evidence.recommendedRegistry
  ?'<div class="targetHint"><b>Primary filing target:</b> '+esc(d.evidence.recommendedRegistry)+'</div>'
  :'';
 const srcHtml='<div class="sourceList">'+d.evidence.sources.map(s=>'<div class="sourceRow">'+tierBadge(s.tier)+'<div><a target="_blank" rel="noopener noreferrer" href="'+esc(s.url)+'">'+esc(s.title)+'</a><small>'+esc(s.kind)+'</small></div></div>').join('')+'</div>';
 const histHtml=(d.history&&d.history.length)
  ?'<div class="histList">'+d.history.map(h=>'<div class="histItem"><span class="histDate">'+esc(h.date)+'</span><b>'+esc(h.stage)+'</b> — '+esc(h.summary)+'</div>').join('')+'</div>'
  :'';
 const issueUrl=REPO_URL+'/issues/new?template=site-update.yml&site_id='+encodeURIComponent(d.id)+'&title='+encodeURIComponent('[Site Update] '+d.id+' · '+d.name);
 const staleNote=d.evidence.stale60d?'<div class="calloutWarn"><b>60-Day Verification Queue:</b> Active '+esc(stageNames[d.stage])+' record was last reviewed in '+esc(d.date)+' ('+d.evidence.ageDays+'d ago). Help keep this record current by submitting a recent public filing below.</div>':'';
 const liveSnapshots=(typeof registryRadar!=='undefined'&&registryRadar.bySiteId?.[d.id])||[];
 const liveSyncHtml=liveSnapshots.length
  ?'<div class="liveSyncBox"><div class="liveSyncTitle"><span>Auto-Synced Government Queue Status</span><span>'+esc(registryRadar.synced_at||'')+'</span></div>'+liveSnapshots.map(ls=>'<div class="liveSyncRow"><span><b>'+esc(ls.key)+'</b> · '+esc(ls.authority)+'</span><span>'+esc(ls.summary)+'</span></div>').join('')+'</div>'
  :'';
 return '<section class="sources"><h3>Evidence &amp; primary filings</h3><p class="footnote">Source review · '+esc(d.date)+' · Verified '+esc(d.evidence.lastVerified)+'</p>'+staleNote+liveSyncHtml+regHtml+targetHtml+srcHtml+'<h3>Status history</h3>'+histHtml+'<div class="detailFooterActions"><button class="bare model">'+icon('book')+'Methodology</button><a class="submitLink" target="_blank" rel="noopener noreferrer" href="'+esc(issueUrl)+'">'+icon('plus',14)+'Suggest update / submit filing</a></div></section>';
}

let lastScroll=0,lastView=null;
function show(d,move=true){
 if(!d)return;
 if(!active){lastScroll=$('list').scrollTop;lastView=mode==='map'?atlas.save():null;}
 active=d;$('sidebar').hidden=false;$('directory').hidden=true;$('detail').hidden=false;atlas.select(d);
 if(move&&mode==='map'&&point(d))atlas.locate(d);
 const capWarn=(d.capacityTier===4&&d.tier<4)
  ?'<div class="calloutWarn"><b>External capacity estimate (Tier 4):</b> Facility status is confirmed at Tier '+d.tier+', but the '+mw(d)+' rating comes from a third-party market estimate rather than a regulatory or issuer filing.</div>'
  :'';
 const backLabel=mode==='table'?'Back to table':mode==='analytics'?'Back to analytics':subset.length?'Back to group':'Back to directory';
 $('detail').innerHTML='<div class="detailnav"><button id="back">'+icon('x',16)+backLabel+'</button><div class="navRight"><button id="copyLink" title="Copy direct link to this site">'+icon('copy',15)+'Link</button>'+(point(d)?'<button id="locate">'+icon('pin',15)+'Locate</button>':'')+'</div></div><div class="detailmain"><div class="line">'+statusTag(d.stage)+'<span class="muted">'+esc(flags(d))+'</span></div><h2>'+esc(d.name)+'</h2><p class="sub">'+esc(where(d))+'</p><div class="metaPills">'+tierBadge(d.tier,true)+'<span class="metaPill">'+esc(precMeta[d.precision]?.label||d.precision)+'</span>'+(d.timeline?.cod_year?'<span class="metaPill">COD: '+esc(d.timeline.cod_label)+'</span>':'')+'</div>'+capWarn+'<div class="power">'+mw(d)+' <small>'+esc(d.mw?d.basis+' '+(d.basis==='Power'?'rating':d.basis==='System'?'consumption':'capacity'):'capacity')+'</small></div>'+(d.gpu?'<p class="sub">'+(d.estimatedGpu?'Estimated · ':'')+d.gpu.toLocaleString('en-CA')+' × '+esc(d.gpuType||'GPUs')+'</p>':'')+'<section><div class="field"><label>Landlord, owner or sponsor</label>'+esc(d.owner)+'</div><div class="field"><label>Compute provider / tenant</label>'+esc(d.provider)+'</div><p>'+esc(d.note)+'</p></section>'+hierarchyHtml(d)+'<section><h3>Annual economics · CAD</h3>'+financials(d)+'</section>'+evidenceHtml(d)+'</div>';
 $('detail').scrollTop=0;
 $('back').onclick=back;
 $('copyLink').onclick=async()=>{
  syncUrl();
  try{await navigator.clipboard.writeText(location.href);$('copyLink').innerHTML=icon('check',14)+'Copied';setTimeout(()=>{if($('copyLink'))$('copyLink').innerHTML=icon('copy',15)+'Link'},1600);}catch{}
 };
 if($('locate'))$('locate').onclick=()=>{if(mode!=='map')setView('map',true);atlas.locate(d);$('maparea').scrollIntoView({block:'center'})};
 for(let b of $('detail').querySelectorAll('.model'))b.onclick=()=>openDialog('methodDialog','assumptions');
 if(move&&innerWidth<=760&&mode==='map')$('sidebar').scrollIntoView({block:'start'});
 syncUrl();
}

function back(){
 if(mode==='map')atlas.restore(lastView);
 active=null;atlas.select(null,subset);list();$('list').scrollTop=lastScroll;
 if(innerWidth<=760&&mode==='map')$('sidebar').scrollIntoView({block:'start'});
 syncUrl();
}

function setView(next,preserve=false){
 mode=next;
 $('mapMode').setAttribute('aria-pressed',mode==='map');
 $('tableMode').setAttribute('aria-pressed',mode==='table');
 $('analyticsMode').setAttribute('aria-pressed',mode==='analytics');
 $('layout').classList.toggle('tableView',mode==='table');
 $('layout').classList.toggle('analyticsView',mode==='analytics');
 $('maparea').hidden=mode!=='map';
 $('grid').hidden=mode!=='table';
 $('analytics').hidden=mode!=='analytics';
 $(mode==='table'?'tableSearch':'find').append(document.querySelector('.searchbox'));
 if(!preserve)active=null;
 if(mode==='table'){if(!active)list();table()}
 else if(mode==='analytics'){if(!active)list();renderAnalytics()}
 else{
  atlas.resize();atlas.select(active,subset);
  if(active)show(active,false);else list();
  if(!preserve){if($('province').value||$('search').value)atlas.fit(filtered);else atlas.home()}
 }
 syncUrl();
}
$('mapMode').onclick=()=>setView('map');
$('tableMode').onclick=()=>setView('table');
$('analyticsMode').onclick=()=>setView('analytics');

document.addEventListener('click',e=>{
 let openSite=e.target.closest('[data-open-site]');
 if(openSite){
  $('changelogDialog').close();
  const s=ids.get(openSite.dataset.openSite);
  if(s){
   if(!stageSet.has(s.stage)){stageSet.add(s.stage);apply();}
   show(s);
  }
  return;
 }
 let el=e.target.closest('[data-id]');
 if(el){show(ids.get(el.dataset.id));return}
 if(e.target.closest('.resetAll'))reset();
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('methodDialog').open&&!$('changelogDialog').open){if(active)back();else if(subset.length)clearSubset()}});

// ---------------------------------------------------------------------------
// Table View
// ---------------------------------------------------------------------------
const cols=[
 ['name','Site / deployment'],
 ['city','Location & precision'],
 ['stage','Stage'],
 ['tier','Evidence'],
 ['mw','Capacity'],
 ['cod','Target COD'],
 ['owner','Landlord / sponsor'],
 ['provider','Compute provider / tenant'],
 ['rent','Rent · C$/yr'],
 ['colo','Colocation · C$/yr'],
 ['gpuRev','Compute · C$/yr']
];
function table(){
 const get=(d,k)=>['rent','colo','gpuRev'].includes(k)?headline(d,k).v:k==='stage'?stages.indexOf(d.stage):k==='tier'?d.tier:k==='cod'?(d.timeline?.cod_year??9999):d[k];
 let arr=showing();
 if(tableSort)arr.sort((a,b)=>{let x=get(a,tableSort),y=get(b,tableSort);return x==null?y==null?0:1:y==null?-1:(asc?1:-1)*(typeof x==='number'?x-y:String(x).localeCompare(String(y)))});
 $('gridCount').innerHTML=arr.length+' records'+(subset.length?' · <button class="bare" id="clearSelection">Clear group</button>':'');
 if(subset.length)$('clearSelection').onclick=clearSubset;
 document.querySelector('thead').innerHTML='<tr>'+cols.map(([key,title])=>'<th><button data-sort="'+key+'">'+title+(tableSort===key?(asc?' ▲':' ▼'):'')+'</button></th>').join('')+'</tr>';
 for(let el of document.querySelectorAll('th button'))el.onclick=()=>{let k=el.dataset.sort;asc=tableSort===k?!asc:!['mw','rent','colo','gpuRev'].includes(k);tableSort=k;table()};
 document.querySelector('tbody').innerHTML=arr.map(d=>'<tr data-id="'+d.id+'"><td><button>'+esc(d.name)+'</button><small>'+esc(flags(d))+'</small></td><td>'+esc(where(d))+'<small>'+esc(precMeta[d.precision]?.label||d.precision)+'</small></td><td>'+statusTag(d.stage)+'</td><td>'+tierBadge(d.tier)+'<small>'+(d.regIds.length?d.regIds.length+' filing'+(d.regIds.length>1?'s':''):esc(d.evidence.primaryBasis))+'</small></td><td class="num">'+mw(d)+'<small>'+(d.mw?d.basis+(d.capacityTier===4&&d.tier<4?' · T4 est.':''):'')+'</small></td><td>'+esc(d.timeline?.cod_year?String(d.timeline.cod_year):'—')+'<small>'+esc(d.timeline?.cod_label||'Undisclosed')+'</small></td><td>'+esc(d.owner)+'</td><td>'+esc(d.provider)+'</td>'+['rent','colo','gpuRev'].map(k=>{let x=headline(d,k);return '<td class="num">'+(x.v==null?'—':money(x.v))+'<small>'+esc(x.label)+'</small></td>'}).join('')+'</tr>').join('')||'<tr><td colspan="11">'+empty+'</td></tr>';
}

// ---------------------------------------------------------------------------
// Analytics & 2026–2032 Capacity Ramp View
// ---------------------------------------------------------------------------
function renderRampSvg(eligible){
 const buckets=[
  {key:'2026',label:'≤2026',sub:'Online / 2026',timed:true},
  {key:'2027',label:'2027',sub:'Targeted',timed:true},
  {key:'2028',label:'2028',sub:'Targeted',timed:true},
  {key:'2029',label:'2029',sub:'Targeted',timed:true},
  {key:'2030+',label:'2030–32',sub:'Longer-term',timed:true},
  {key:'undisclosed',label:'Undisclosed',sub:'No COD date',timed:false}
 ];
 const mapB=Object.fromEntries(buckets.map(b=>[b.key,{online:0,building:0,planning:0,proposed:0,total:0,count:0}]));
 for(const d of eligible){
  const v=analyticsMw(d);
  if(v<=0)continue;
  const y=d.timeline?.cod_year;
  let bk='undisclosed';
  if(y!=null){
   if(y<=2026)bk='2026';
   else if(y===2027)bk='2027';
   else if(y===2028)bk='2028';
   else if(y===2029)bk='2029';
   else bk='2030+';
  }
  mapB[bk][d.stage]+=v;
  mapB[bk].total+=v;
  mapB[bk].count++;
 }

 // Compute cumulative timed curve
 let runCum=0;
 const cumPoints=[];
 for(const b of buckets){
  if(b.timed){runCum+=mapB[b.key].total;cumPoints.push({key:b.key,v:runCum});}
 }

 const maxBar=Math.max(10,...buckets.map(b=>mapB[b.key].total),runCum);
 const W=680,H=275,padL=58,padR=20,padT=28,padB=48,plotW=W-padL-padR,plotH=H-padT-padB;
 const gapX=plotW/buckets.length;
 const barW=Math.min(54,gapX*.56);

 const yPos=v=>padT+plotH-(v/maxBar)*plotH;
 let svg='<svg class="rampSvg" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="2026 to 2032 Canadian AI capacity ramp chart">';

 // Horizontal gridlines
 for(let i=0;i<=4;i++){
  const v=(maxBar/4)*i,y=yPos(v);
  svg+='<line x1="'+padL+'" y1="'+y.toFixed(1)+'" x2="'+(W-padR)+'" y2="'+y.toFixed(1)+'" stroke="#203444" stroke-width="1"/>';
  svg+='<text x="'+(padL-8)+'" y="'+(y+4).toFixed(1)+'" text-anchor="end" fill="#8fa7ba" font-size="11" font-family="Inter,sans-serif">'+(v>=1000?(v/1000).toFixed(1)+' GW':Math.round(v)+' MW')+'</text>';
 }

 // Dashed divider before Undisclosed column
 const divX=padL+gapX*5-gapX*.05;
 svg+='<line x1="'+divX.toFixed(1)+'" y1="'+padT+'" x2="'+divX.toFixed(1)+'" y2="'+(padT+plotH)+'" stroke="#3a5265" stroke-dasharray="4 4" stroke-width="1.2"/>';

 // Stacked bars
 buckets.forEach((b,idx)=>{
  const cx=padL+gapX*(idx+.5)+(idx===5?8:0);
  const bx=cx-barW/2;
  const st=mapB[b.key];
  let curY=padT+plotH;
  for(const s of stages){
   const val=st[s];
   if(val<=0)continue;
   const h=(val/maxBar)*plotH;
   curY-=h;
   svg+='<rect x="'+bx.toFixed(1)+'" y="'+curY.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+Math.max(1.5,h).toFixed(1)+'" rx="2" fill="'+colors[s]+'" fill-opacity="'+(b.timed?'0.9':'0.62')+'"><title>'+esc(b.label+' · '+stageNames[s]+': '+fmtMw(val))+'</title></rect>';
  }
  if(st.total>0){
   let ly=curY-7;
   if(b.timed&&cumPoints[idx]){
    const cumY=yPos(cumPoints[idx].v);
    if(Math.abs(ly-cumY)<16)ly=curY+13<padT+plotH-4?curY+13:cumY-12;
   }
   svg+='<text x="'+cx.toFixed(1)+'" y="'+ly.toFixed(1)+'" text-anchor="middle" fill="#e8f4fc" stroke="#10202e" stroke-width="3" paint-order="stroke" font-size="11" font-weight="600">'+fmtMw(st.total)+'</text>';
  }else{
   svg+='<text x="'+cx.toFixed(1)+'" y="'+(padT+plotH-6).toFixed(1)+'" text-anchor="middle" fill="#6b8396" font-size="10.5">0 MW</text>';
  }
  svg+='<text x="'+cx.toFixed(1)+'" y="'+(padT+plotH+18).toFixed(1)+'" text-anchor="middle" fill="#d3e3f0" font-size="11.5" font-weight="580">'+esc(b.label)+'</text>';
  svg+='<text x="'+cx.toFixed(1)+'" y="'+(padT+plotH+33).toFixed(1)+'" text-anchor="middle" fill="#89a3b7" font-size="10">'+esc(b.sub)+'</text>';
 });

 // Cumulative timed line overlay across timed buckets (indices 0..4)
 if(runCum>0){
  const pts=cumPoints.map((pt,idx)=>[padL+gapX*(idx+.5),yPos(pt.v),pt.v]);
  const dPath=pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
  svg+='<path d="'+dPath+'" fill="none" stroke="#8ff8de" stroke-width="2.2" stroke-dasharray="6 3"/>';
  for(const [px,py,pv] of pts){
   svg+='<circle cx="'+px.toFixed(1)+'" cy="'+py.toFixed(1)+'" r="4" fill="#0b1622" stroke="#8ff8de" stroke-width="2"><title>Cumulative timed capacity: '+fmtMw(pv)+'</title></circle>';
  }
 }

 svg+='</svg>';
 return {svg,totalTimed:runCum,totalUndisclosed:mapB.undisclosed.total};
}

function renderAnalytics(){
 const eligible=filtered.filter(d=>d.rollupEligible);
 const excluded=filtered.filter(d=>!d.rollupEligible);
 const exclHosted=excluded.filter(d=>d.hosted).length;
 const exclRegion=excluded.filter(d=>d.region||d.nonSite).length;
 const exclResearch=excluded.filter(d=>d.scope==='Research').length;

 let itOnline=0,itPipe=0,grossOnline=0,grossPipe=0,weightedTotal=0;
 for(const d of eligible){
  const it=itEquivalentMw(d),gr=grossOtherMw(d);
  if(d.stage==='online'){itOnline+=it;grossOnline+=gr;}
  else{itPipe+=it;grossPipe+=gr;}
  const base=anaBasis==='it'?it:(it+gr);
  weightedTotal+=base*stageProb(d.stage);
 }

 const t12Count=filtered.filter(d=>d.tier<=2).length;
 const t12Pct=filtered.length?Math.round((t12Count/filtered.length)*100):0;
 const secEstCount=filtered.filter(d=>d.evidence.hasSecondaryEstimate||d.capacityTier===4).length;
 const staleCount=filtered.filter(d=>d.evidence.stale60d).length;

 const ramp=renderRampSvg(eligible);

 // Scheduled 2027-2029 upcoming deliveries
 const upcoming=eligible
  .filter(d=>d.stage!=='online'&&d.timeline?.cod_year&&d.timeline.cod_year>=2026&&d.mw)
  .sort((a,b)=>(a.timeline.cod_year-b.timeline.cod_year)||(b.mw-a.mw))
  .slice(0,14);

 // Tier distribution
 const tierColors={1:'#52efc2',2:'#66adff',3:'#b5c9d9',4:'#ffba54'};
 const tierRows=[1,2,3,4].map(t=>{
  const ct=filtered.filter(d=>d.tier===t).length;
  const pct=filtered.length?(ct/filtered.length)*100:0;
  return '<div class="barRow" data-set-tier="'+t+'"><div class="barRowTop"><span>'+tierBadge(t)+' '+esc(tierMeta[t].short)+'</span><span>'+ct+' ('+Math.round(pct)+'%)</span></div><div class="barTrack"><div class="barFill" style="width:'+pct.toFixed(1)+'%;background:'+tierColors[t]+'"></div></div></div>';
 }).join('');

 // Coordinate precision distribution
 const precOrder=['parcel','site','municipality','region','unmapped'];
 const precColors={parcel:'#52efc2',site:'#66adff',municipality:'#9cb8cc',region:'#bb96ff',unmapped:'#667d90'};
 const precRows=precOrder.map(p=>{
  const ct=filtered.filter(d=>d.precision===p).length;
  const pct=filtered.length?(ct/filtered.length)*100:0;
  return '<div class="barRow" style="cursor:default"><div class="barRowTop"><span>'+esc(precMeta[p].label)+'</span><span>'+ct+' ('+Math.round(pct)+'%)</span></div><div class="barTrack"><div class="barFill" style="width:'+pct.toFixed(1)+'%;background:'+precColors[p]+'"></div></div></div>';
 }).join('');

 // Provincial matrix
 const provStats={};
 for(const d of filtered){
  if(!provStats[d.prov])provStats[d.prov]={prov:d.prov,total:0,elig:0,online:0,building:0,planning:0,proposed:0,itOnline:0,itPipe:0,gross:0,weighted:0,t12:0};
  const ps=provStats[d.prov];
  ps.total++;
  if(d.tier<=2)ps.t12++;
  if(d.rollupEligible){
   ps.elig++;
   ps[d.stage]++;
   const it=itEquivalentMw(d),gr=grossOtherMw(d);
   if(d.stage==='online')ps.itOnline+=it;else ps.itPipe+=it;
   ps.gross+=gr;
   ps.weighted+=(anaBasis==='it'?it:(it+gr))*stageProb(d.stage);
  }
 }
 const provRows=Object.values(provStats)
  .sort((a,b)=>(b.weighted-a.weighted)||(b.itOnline+b.itPipe+b.gross)-(a.itOnline+a.itPipe+a.gross))
  .map(p=>{
   const pct=p.total?Math.round((p.t12/p.total)*100):0;
   return '<tr data-set-prov="'+p.prov+'"><td><b>'+esc(provinces[p.prov]||p.prov)+'</b></td><td class="num">'+p.elig+' <small style="display:inline;color:#839cb0">/ '+p.total+'</small></td><td class="num">'+p.online+' / '+p.building+' / '+p.planning+(p.proposed?' / '+p.proposed:'')+'</td><td class="num">'+fmtMw(p.itOnline)+'</td><td class="num">'+fmtMw(p.itPipe)+'</td><td class="num">'+fmtMw(p.gross)+'</td><td class="num" style="color:var(--accent);font-weight:600">'+fmtMw(p.weighted)+'</td><td class="num">'+pct+'%</td></tr>';
  }).join('');

 $('analytics').innerHTML='<div class="anaWrap">'
  +'<div class="anaHead"><div><h2>Deduplicated Capacity &amp; 2026–2032 Ramp</h2><div class="anaSub">Live rollup of '+filtered.length+' matching records · '+eligible.length+' deduplicated physical sites ('+excluded.length+' excluded to prevent double-counting)</div></div>'
  +'<div class="anaControls"><div class="switch"><button id="basisIt" aria-pressed="'+(anaBasis==='it')+'">IT-Equivalent MW</button><button id="basisAll" aria-pressed="'+(anaBasis==='all')+'">All Disclosed MW</button></div><div class="switch"><button id="wtRaw" aria-pressed="'+(anaWeight==='raw')+'">Deduplicated Raw</button><button id="wtProb" aria-pressed="'+(anaWeight==='weighted')+'">Risk-Weighted</button></div><button class="bare" id="anaAssump">'+icon('sliders',15)+'Weights &amp; PUE</button></div></div>'

  +'<div class="kpiGrid">'
  +'<div class="kpiCard"><div class="kpiLabel">Deduplicated Physical Sites</div><div class="kpiVal">'+eligible.length+' <small style="font-size:.9rem;color:#8fa7ba;font-weight:450">of '+filtered.length+'</small></div><div class="kpiMeta">Excluded: '+exclHosted+' hosted · '+exclRegion+' region/unlocated · '+exclResearch+' research</div></div>'
  +'<div class="kpiCard"><div class="kpiLabel">IT-Equivalent MW (IT + Fac ÷ '+assumptions.pue+')</div><div class="kpiVal accent">'+fmtMw(itOnline+itPipe)+'</div><div class="kpiMeta">Online: '+fmtMw(itOnline)+' · Pipeline: '+fmtMw(itPipe)+'</div></div>'
  +'<div class="kpiCard"><div class="kpiLabel">Gross Power / Unspecified MW</div><div class="kpiVal">'+fmtMw(grossOnline+grossPipe)+'</div><div class="kpiMeta">Kept separate from IT MW · Online '+fmtMw(grossOnline)+' · Pipeline '+fmtMw(grossPipe)+'</div></div>'
  +'<div class="kpiCard"><div class="kpiLabel">Risk-Weighted ('+(anaBasis==='it'?'IT-Eq':'All MW')+')</div><div class="kpiVal accent">'+fmtMw(weightedTotal)+'</div><div class="kpiMeta">Stage weights '+assumptions.pOnline+'/'+assumptions.pBuilding+'/'+assumptions.pPlanning+'/'+assumptions.pProposed+'% · <b>'+t12Pct+'%</b> Tier 1–2 verified</div></div>'
  +'</div>'

  +'<div class="anaTwoCol">'
  +'<div class="panel"><div class="panelHead"><div><h3>2026–2032 Capacity Ramp ('+(anaBasis==='it'?'IT-Equivalent MW':'All Disclosed MW')+' · '+(anaWeight==='weighted'?'Risk-Weighted':'Deduplicated Raw')+')</h3><div class="panelNote">Timed delivery cohorts total <b>'+fmtMw(ramp.totalTimed)+'</b>; an additional <b>'+fmtMw(ramp.totalUndisclosed)+'</b> has no published target COD date.</div></div></div>'
  +ramp.svg
  +'<div class="chartLegend"><span><i class="dot" style="background:#52efc2"></i>Online</span><span><i class="dot" style="background:#ffba54"></i>Construction</span><span><i class="dot" style="background:#66adff"></i>Planning &amp; permits</span><span><i class="dot" style="background:#bb96ff"></i>Proposed</span><span><b style="color:#8ff8de">— —</b> Cumulative timed</span></div>'
  +(upcoming.length?'<div class="rampProjects"><h4>Timed pipeline milestones (click to inspect filing)</h4><div class="rampChips">'+upcoming.map(d=>'<button class="rampChip" data-id="'+d.id+'"><b>'+d.timeline.cod_year+'</b> '+esc(d.name)+' · '+mw(d)+' '+tierBadge(d.tier)+'</button>').join('')+'</div></div>':'')
  +'</div>'

  +'<div class="panel auditBlock"><div><div class="panelHead" style="margin-bottom:10px"><div><h3>Primary-Filing Evidence Audit</h3><div class="panelNote">Click any tier to filter the registry.</div></div></div><div class="barList">'+tierRows+'</div></div>'
  +'<div class="auditDivider"><div class="panelHead" style="margin-bottom:10px"><div><h3>Coordinate Precision</h3><div class="panelNote">Distinguishes parcel-verified sites from city-centroid placeholders.</div></div></div><div class="barList">'+precRows+'</div></div>'
  +'<div class="auditDivider"><p class="panelNote" style="margin:0"><b>Audit &amp; SLA transparency:</b> '+secEstCount+' matching record'+(secEstCount===1?' relies':'s rely')+' on secondary capacity estimates · <b>'+staleCount+'</b> active construction/planning record'+(staleCount===1?' is':'s are')+' past the 60-day verification SLA · '+excluded.length+' excluded from MW rollups for overlap prevention.</p></div>'
  +'</div></div>'

  +'<div class="panel"><div class="panelHead"><div><h3>Provincial Supply &amp; Verification Matrix</h3><div class="panelNote">Deduplicated physical campuses by province. Click a row to filter the atlas.</div></div></div>'
  +'<div class="provTableWrap"><table class="provTable"><thead><tr><th>Province</th><th class="num">Dedup / Total</th><th class="num">On / Bld / Plan</th><th class="num">Online IT-Eq</th><th class="num">Pipeline IT-Eq</th><th class="num">Power / Unspec.</th><th class="num">Risk-Weighted</th><th class="num">Tier 1–2 %</th></tr></thead><tbody>'+provRows+'</tbody></table></div></div>'
  +(typeof registryRadar!=='undefined'&&registryRadar.untrackedQueue?.length?(function(){
   const pr=$('province').value;
   const qRows=registryRadar.untrackedQueue.filter(q=>!pr||q.prov===pr);
   if(!qRows.length)return '';
   const wBadges=(registryRadar.watchers||[]).filter(w=>w.status==='ok').map(w=>'<span class="radarBadge">'+esc(w.label)+': <b>'+Number(w.total_scanned||0).toLocaleString('en-CA')+'</b> scanned</span>').join('');
   return '<div class="panel"><div class="panelHead"><div><h3>Live Government Queue Radar · Auto-Synced ('+esc(registryRadar.synced_at||'Live')+')</h3><div class="panelNote">Unverified raw utility &amp; provincial filings detected automatically by scheduled watchers (IESO, AESO Data Load ≥50 MW, Alberta Major Projects). Excluded from verified capacity rollups above until editorial verification confirms dedicated AI scope.</div></div></div>'
    +'<div class="radarMeta">'+wBadges+'</div>'
    +'<div class="provTableWrap"><table class="provTable"><thead><tr><th>Queue ID</th><th>Source</th><th>Project / Filing Name</th><th>Applicant / Area</th><th class="num">Requested Load</th><th>Queue Status</th><th>Target ISD</th></tr></thead><tbody>'
    +qRows.slice(0,16).map(q=>'<tr><td><a target="_blank" rel="noopener noreferrer" href="'+esc(q.url)+'"><code>'+esc(q.key)+'</code></a></td><td>'+esc(q.source)+'</td><td><a target="_blank" rel="noopener noreferrer" href="'+esc(q.url)+'"><b>'+esc(q.name)+'</b></a></td><td>'+esc(q.applicant)+'</td><td class="num">'+esc(q.mw_label)+'</td><td>'+esc(q.status)+'</td><td>'+esc(q.isd)+'</td></tr>').join('')
    +'</tbody></table></div></div>';
  })():'')
  +'</div>';

 $('basisIt').onclick=()=>{anaBasis='it';renderAnalytics()};
 $('basisAll').onclick=()=>{anaBasis='all';renderAnalytics()};
 $('wtRaw').onclick=()=>{anaWeight='raw';renderAnalytics()};
 $('wtProb').onclick=()=>{anaWeight='weighted';renderAnalytics()};
 $('anaAssump').onclick=()=>openDialog('methodDialog','assumptions');
 for(const el of $('analytics').querySelectorAll('[data-set-tier]')){
  el.onclick=()=>{const t=el.dataset.setTier;$('tier').value=$('tier').value===t?'':t;apply(true)};
 }
 for(const el of $('analytics').querySelectorAll('[data-set-prov]')){
  el.onclick=()=>{const p=el.dataset.setProv;$('province').value=$('province').value===p?'':p;apply(true)};
 }
}

// ---------------------------------------------------------------------------
// CSV Export (Full 102-Column Schema with Live Scenario Recalculation)
// ---------------------------------------------------------------------------
function exportRow(d,original=false){
 const r={...d.record};
 const econKeys=['share','pue','shell','colo','gpu'];
 if(!original&&econKeys.some(key=>assumptions[key]!==defs[key][4])){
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
 const a=rows.map(d=>exportRow(d,original));
 const quote=s=>'"'+String(s??'').replace(/"/g,'""')+'"';
 let url=URL.createObjectURL(new Blob(['\ufeff'+[columns,...a].map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}));
 let el=document.createElement('a');el.href=url;
 el.download=original?'Canada_AI_Data_Centres_Living_Registry_'+registryMeta.registry_updated+'.csv':'Canada_AI_Data_Centres_filtered_'+rows.length+'.csv';
 document.body.append(el);el.click();el.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
}
$('fullExport').onclick=()=>csv(true);
$('export').onclick=()=>csv();

// ---------------------------------------------------------------------------
// Boot + URL State Hydration
// ---------------------------------------------------------------------------
function hydrateFromUrl(){
 const raw=location.search?location.search.slice(1):(location.hash?location.hash.slice(1):'');
 if(!raw)return;
 const p=new URLSearchParams(raw);
 syncSuspended=true;
 if(p.has('stages')){
  const wanted=p.get('stages').split(',').filter(s=>stages.includes(s));
  if(wanted.length)stageSet=new Set(wanted);
 }
 if(p.get('prov')&&provinces[p.get('prov')])$('province').value=p.get('prov');
 if(p.get('kind'))$('kind').value=p.get('kind');
 if(p.get('tier'))$('tier').value=p.get('tier');
 if(p.get('q'))$('search').value=p.get('q');
 const v=p.get('view');
 apply(true);
 if(v==='table'||v==='analytics')setView(v,true);
 const siteId=p.get('site');
 if(siteId&&ids.has(siteId)){
  const target=ids.get(siteId);
  if(!stageSet.has(target.stage)){stageSet.add(target.stage);apply();}
  show(target);
 }
 syncSuspended=false;
 syncUrl();
}

inputSetup();
renderChangelog();
syncSuspended=true;
reset();
syncSuspended=false;
hydrateFromUrl();
