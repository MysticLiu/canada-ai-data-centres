#!/usr/bin/env node
/**
 * Living Registry Compiler for Canada AI Data Centre Atlas.
 *
 * Reads:
 *   - data/meta.json
 *   - data/changelog.json
 *   - data/sites/*.json
 *
 * Validates everything via scripts/validate.js and compiles:
 *   - data.js       (Browser-ready atlas dataset, metadata, changelog & 102-column export rows)
 *   - dataset.csv   (Full UTF-8 BOM CSV with original 87 + 15 Living Registry columns)
 *   - changes.json  (JSON Feed 1.1 public update stream)
 *   - feed.xml      (RSS 2.0 public update feed)
 *
 * Flags:
 *   --check         Verify compiled artifacts on disk are up to date (for CI); exits 1 on drift.
 *   --update-fx     Fetch latest USD/CAD rate from Bank of Canada Valet API into data/meta.json before building.
 */
const fs = require('fs');
const path = require('path');
const { validateRegistry } = require('./validate');
const { computeAgeDays } = require('./staleness-audit');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');

const PROVINCE_NAMES = {
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador', NT: 'Northwest Territories', NS: 'Nova Scotia',
  NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Québec',
  SK: 'Saskatchewan', YT: 'Yukon'
};

const STAGE_DEFS = {
  'Online': 'An active AI service or research system is reported. A site may still be ramping. For the optional watchlist, only the host facility or a prior deployment is documented.',
  'Construction': 'Construction, site work, conversion or equipment installation is reported. This can include a completed shell awaiting servers.',
  'Planning & permits': 'A schedule, utility application, land-use process or regulatory review is documented. Approval and financing can still be outstanding.',
  'Proposed': 'An earlier concept or conditional proposal without sufficient evidence for the other stages. Off by default.'
};

// Deterministic display ordering matching provincial atlas groupings
const PROV_ORDER = ['AB', 'BC', 'QC', 'ON', 'MB', 'SK', 'NB', 'NS', 'NL', 'PE', 'NT', 'YT', 'NU'];
function compareSiteIds(a, b) {
  const pa = PROV_ORDER.indexOf(a.location.province);
  const pb = PROV_ORDER.indexOf(b.location.province);
  if (pa !== pb) return pa - pb;
  // Natural numeric sort on id prefix/number
  const ma = a.id.match(/^([a-z]+)(\d+)$/i);
  const mb = b.id.match(/^([a-z]+)(\d+)$/i);
  if (ma && mb && ma[1] === mb[1]) return Number(ma[2]) - Number(mb[2]);
  return a.id.localeCompare(b.id);
}

const COLUMNS = [
  // Original 87 verified columns (preserved in exact order for backwards compatibility)
  'ID', 'Project', 'Location', 'Province', 'Approx latitude', 'Approx longitude', 'Stage', 'Scope',
  'MW', 'Power basis', 'MW estimated', 'GPU count / indicative', 'GPU type',
  'Landlord / host / developer', 'Compute provider or tenant', 'Notes',
  'Rent CAD yearly', 'Rent evidence', 'Colocation CAD yearly', 'Colocation evidence',
  'Compute CAD yearly', 'Compute evidence', 'Economic notes',
  'Scenario IT MW', 'Scenario shell CAD yearly', 'Scenario colo CAD yearly', 'Scenario compute CAD yearly',
  'Scenario use %', 'PUE assumption', 'Shell CAD per kW mo', 'Colo USD per kW mo',
  'GPU USD millions per IT MW yr', 'FX CAD per USD', 'Source or review month', 'Snapshot', 'Sources',
  'In default view', 'Mapped commercial facility in default view', 'Watchlist', 'Scope category',
  'Province or territory name', 'Mappable', 'Region only flag', 'Hosted deployment flag', 'Non-site flag',
  'Site financials filter', 'GPU count estimated flag', 'Site IT block override MW', 'Owner-operated flag',
  'Stage definition',
  'Rent figure type', 'Rent yearly in original currency', 'Rent original currency', 'Rent when no site figure',
  'Colocation figure type', 'Colocation yearly in original currency', 'Colocation original currency', 'Colocation when no site figure',
  'Compute figure type', 'Compute yearly in original currency', 'Compute original currency', 'Compute when no site figure',
  'Scenario load basis', 'Scenario IT MW in use', 'Treat rating as gross power flag',
  'Shell scenario suppression flag', 'Colocation scenario suppression flag', 'Compute scenario suppression flag',
  'Atlas sort priority', 'Source count',
  'Source 1 title', 'Source 1 URL', 'Source 2 title', 'Source 2 URL', 'Source 3 title', 'Source 3 URL',
  'Source 4 title', 'Source 4 URL', 'Source 5 title', 'Source 5 URL', 'Source 6 title', 'Source 6 URL',
  'Source 7 title', 'Source 7 URL',
  'FX reference URL', 'Shell benchmark URL', 'Colocation and compute benchmark URL',
  // 15 New Living Registry v2.0 columns
  'Verification tier', 'Verification label', 'Capacity verification tier', 'Secondary estimate flag',
  'Primary filing basis', 'Regulatory IDs', 'Recommended primary registry',
  'Location precision', 'Record role', 'Parent campus ID', 'Campus group',
  'Rollup eligible', 'Rollup exclusion reason', 'Target COD initial', 'Target COD full',
  'COD year', 'COD label'
];

function computeScenarioForRow(s, meta) {
  const b = meta.benchmarks;
  const fx = meta.fx.cad_per_usd;
  const cap = s.capacity;
  const sc = s.scope;
  const ec = s.economics;
  if (!cap.mw || sc.category === 'Research' || sc.region_only || sc.non_site || s.stage === 'Proposed') {
    return null;
  }
  const it = cap.site_it_override_mw !== null
    ? cap.site_it_override_mw
    : cap.basis === 'IT'
      ? cap.mw
      : (cap.treat_as_gross || cap.basis === 'Facility')
        ? cap.mw / b.pue
        : null;
  if (!it) return null;
  const load = it * (b.share_pct / 100);
  const basisLabel = cap.site_it_override_mw !== null
    ? 'Published IT block'
    : cap.basis === 'IT'
      ? (cap.mw_estimated ? 'Estimated IT block' : 'Reported IT block')
      : cap.treat_as_gross
        ? 'Rating treated as gross power'
        : 'Gross facility power';
  const shell = (ec.suppress_shell || s.ownership.owner_operated || ec.rent.cad_yearly !== null)
    ? null
    : Math.round(load * b.shell_cad_kw_mo * 12000);
  const colo = (ec.suppress_colo || ec.colocation.cad_yearly !== null)
    ? null
    : Math.round(load * b.colo_usd_kw_mo * 12000 * fx);
  const gpu = (ec.suppress_compute || ec.compute.cad_yearly !== null || sc.category === 'Watchlist')
    ? null
    : Math.round(load * b.gpu_usd_m_per_it_mw_yr * fx * 1e6);
  return { it, load, basisLabel, shell, colo, gpu };
}

function buildRowArray(s, meta) {
  const b = meta.benchmarks;
  const fx = meta.fx;
  const sc = computeScenarioForRow(s, meta);
  const yn = v => (v ? 'Yes' : 'No');
  const str = v => (v === null || v === undefined ? '' : String(v));
  const sourcesStr = s.evidence.sources.map(src => `${src.title} — ${src.url}`).join(' | ');
  const regIdsStr = (s.evidence.regulatory_ids || []).map(r => `${r.authority}: ${r.id}`).join(' | ');

  const srcCols = [];
  for (let i = 0; i < 7; i++) {
    const src = s.evidence.sources[i];
    srcCols.push(src ? src.title : '', src ? src.url : '');
  }

  const cadYearly = (ecBlock) => {
    if (ecBlock.original_currency === 'USD' && ecBlock.original_amount !== null) {
      return Math.round(ecBlock.original_amount * fx.cad_per_usd);
    }
    return ecBlock.cad_yearly;
  };

  return [
    s.id, s.name, s.location.city, s.location.province,
    str(s.location.lat), str(s.location.lon), s.stage, s.scope.label,
    str(s.capacity.mw), s.capacity.basis, yn(s.capacity.mw_estimated),
    str(s.capacity.gpu_count), s.capacity.gpu_type || '',
    s.ownership.landlord_developer, s.ownership.compute_provider_tenant, s.notes,
    str(cadYearly(s.economics.rent)), s.economics.rent.evidence,
    str(cadYearly(s.economics.colocation)), s.economics.colocation.evidence,
    str(cadYearly(s.economics.compute)), s.economics.compute.evidence,
    s.economics.notes,
    sc ? sc.it.toFixed(4) : '',
    sc && sc.shell !== null ? String(sc.shell) : '',
    sc && sc.colo !== null ? String(sc.colo) : '',
    sc && sc.gpu !== null ? String(sc.gpu) : '',
    String(b.share_pct), String(b.pue), String(b.shell_cad_kw_mo), String(b.colo_usd_kw_mo),
    String(b.gpu_usd_m_per_it_mw_yr), String(fx.cad_per_usd),
    s.evidence.review_month, s.evidence.last_verified, sourcesStr,
    yn(s.scope.in_default_view), yn(s.scope.mapped_commercial_default), yn(s.scope.watchlist), s.scope.category,
    PROVINCE_NAMES[s.location.province] || s.location.province,
    yn(s.location.lat !== null && s.location.lon !== null),
    yn(s.scope.region_only), yn(s.scope.hosted), yn(s.scope.non_site),
    yn(s.economics.site_financials_filter), yn(s.capacity.gpu_estimated),
    str(s.capacity.site_it_override_mw), yn(s.ownership.owner_operated),
    STAGE_DEFS[s.stage] || '',
    s.economics.rent.figure_type, str(s.economics.rent.original_amount), s.economics.rent.original_currency, s.economics.rent.fallback_label,
    s.economics.colocation.figure_type, str(s.economics.colocation.original_amount), s.economics.colocation.original_currency, s.economics.colocation.fallback_label,
    s.economics.compute.figure_type, str(s.economics.compute.original_amount), s.economics.compute.original_currency, s.economics.compute.fallback_label,
    sc ? sc.basisLabel : '', sc ? String(Number(sc.load.toFixed(4))) : '', yn(s.capacity.treat_as_gross),
    yn(s.economics.suppress_shell), yn(s.economics.suppress_colo), yn(s.economics.suppress_compute),
    String(s.sort_priority), String(s.evidence.sources.length),
    ...srcCols,
    fx.source_url, b.shell_source_url, b.colo_compute_source_url,
    // New Living Registry v2.0 columns
    String(s.evidence.verification_tier),
    s.evidence.verification_label,
    str(s.evidence.capacity_verification_tier),
    yn(s.evidence.has_secondary_estimate),
    s.evidence.primary_filing_basis,
    regIdsStr,
    s.evidence.recommended_primary_registry || '',
    s.location.precision,
    s.hierarchy.record_role,
    s.hierarchy.parent_campus_id || '',
    s.hierarchy.campus_group || '',
    yn(s.hierarchy.rollup_eligible),
    s.hierarchy.rollup_exclusion_reason || '',
    s.timeline.target_cod_initial || '',
    s.timeline.target_cod_full || '',
    str(s.timeline.cod_year),
    s.timeline.cod_label || 'Undisclosed'
  ];
}

function xmlEsc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildRssXml(meta, changelog) {
  const baseUrl = meta.site_url.replace(/\/$/, '') + '/';
  const items = changelog.map(entry => {
    const link = entry.site_id ? `${baseUrl}?site=${encodeURIComponent(entry.site_id)}` : (entry.source_url || baseUrl);
    const pubDate = new Date(entry.date + 'T12:00:00Z').toUTCString();
    return [
      '    <item>',
      `      <title>${xmlEsc(entry.title)}</title>`,
      `      <link>${xmlEsc(link)}</link>`,
      `      <guid isPermaLink="false">${xmlEsc(entry.id)}</guid>`,
      `      <pubDate>${pubDate}</pubDate>`,
      `      <category>${xmlEsc(entry.type)}</category>`,
      `      <description>${xmlEsc(entry.summary)}${entry.source_url ? ` (Source: ${xmlEsc(entry.source_url)})` : ''}</description>`,
      '    </item>'
    ].join('\n');
  }).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${xmlEsc(meta.title)} · Living Registry Updates</title>`,
    `    <link>${xmlEsc(baseUrl)}</link>`,
    `    <atom:link href="${xmlEsc(baseUrl)}feed.xml" rel="self" type="application/rss+xml"/>`,
    `    <description>Primary-filing verified updates to Canadian AI data centre capacity, regulatory approvals, construction milestones, and timelines.</description>`,
    '    <language>en-ca</language>',
    `    <lastBuildDate>${new Date(meta.registry_updated + 'T12:00:00Z').toUTCString()}</lastBuildDate>`,
    items,
    '  </channel>',
    '</rss>',
    ''
  ].join('\n');
}

function buildJsonFeed(meta, changelog) {
  const baseUrl = meta.site_url.replace(/\/$/, '') + '/';
  return JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1',
    title: `${meta.title} · Living Registry Updates`,
    home_page_url: baseUrl,
    feed_url: `${baseUrl}changes.json`,
    description: 'Primary-filing verified updates to Canadian AI data centre projects, regulatory filings, and timelines.',
    registry_version: meta.registry_version,
    snapshot_date: meta.snapshot_date,
    registry_updated: meta.registry_updated,
    items: changelog.map(entry => ({
      id: entry.id,
      url: entry.site_id ? `${baseUrl}?site=${encodeURIComponent(entry.site_id)}` : baseUrl,
      external_url: entry.source_url || undefined,
      title: entry.title,
      content_text: entry.summary,
      date_published: `${entry.date}T12:00:00Z`,
      tags: [entry.type, ...(entry.site_id ? [`site:${entry.site_id}`] : [])],
      _registry: {
        type: entry.type,
        site_id: entry.site_id
      }
    }))
  }, null, 2) + '\n';
}

function buildCsv(rows) {
  const quote = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return '\ufeff' + [COLUMNS, ...rows].map(r => r.map(quote).join(',')).join('\r\n') + '\r\n';
}

function buildWatcherRadar() {
  const wDir = path.join(DATA_DIR, 'watchers');
  const readJson = name => {
    const p = path.join(wDir, name);
    if (!fs.existsSync(p)) return null;
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
  };

  const amp = readJson('alberta-major-projects.json');
  const aeso = readJson('aeso-queue.json');
  const ieso = readJson('ieso-queue.json');
  const iaac = readJson('iaac-registry.json');
  const lastRun = readJson('last-run.json');

  const bySiteId = {};
  const attach = (siteId, entry) => {
    if (!siteId) return;
    if (!bySiteId[siteId]) bySiteId[siteId] = [];
    bySiteId[siteId].push(entry);
  };

  const untracked = [];

  if (amp?.records) {
    for (const r of Object.values(amp.records)) {
      const statusParts = [r.stage_detail || r.stage, r.cost_cad_m ? `C$${Number(r.cost_cad_m).toLocaleString('en-CA')}M` : '', r.schedule_start && r.schedule_end ? `${r.schedule_start}–${r.schedule_end}` : (r.schedule_start || '')].filter(Boolean);
      if (r.atlas_site_id) {
        attach(r.atlas_site_id, { authority: 'Alberta Major Projects', key: r.key, summary: statusParts.join(' · '), url: r.url });
      } else {
        untracked.push({
          key: r.key,
          source: 'Alberta Major Projects',
          prov: 'AB',
          name: r.name,
          applicant: r.developer || 'Undisclosed',
          location: r.municipalities || 'Alberta',
          mw_label: r.power_mw ? `${r.power_mw} MW` : (r.cost_cad_m ? `C$${Number(r.cost_cad_m).toLocaleString('en-CA')}M est.` : 'Undisclosed'),
          mw_sort: Number(r.power_mw) || 0,
          status: r.stage_detail || r.stage || 'Listed',
          isd: r.schedule_end || r.schedule_start || '—',
          url: r.url
        });
      }
    }
  }

  if (aeso?.records) {
    for (const r of Object.values(aeso.records)) {
      const mwStr = r.total_dts_mw > 0 ? `${r.total_dts_mw} MW DTS` : (r.total_sts_mw > 0 ? `${r.total_sts_mw} MW STS` : '');
      const statusParts = [`Stage ${r.stage}`, mwStr, r.status, r.en1_isd && r.en1_isd !== 'Under Review' ? `ISD ${r.en1_isd}` : ''].filter(Boolean);
      if (r.atlas_site_id) {
        attach(r.atlas_site_id, { authority: 'AESO Queue', key: r.key, summary: statusParts.join(' · '), url: r.url });
      } else if (/data\s*load/i.test(r.mw_type) && r.total_dts_mw >= 50) {
        untracked.push({
          key: r.key,
          source: 'AESO Queue',
          prov: 'AB',
          name: r.name.replace(/^P\d+\s+/i, ''),
          applicant: r.planning_area || 'AESO Applicant',
          location: r.planning_area || 'Alberta',
          mw_label: `${r.total_dts_mw} MW DTS`,
          mw_sort: r.total_dts_mw,
          status: `Stage ${r.stage} · ${r.status}`,
          isd: r.en1_isd || '—',
          url: aeso.index_url || r.url
        });
      }
    }
  }

  if (ieso?.records) {
    for (const r of Object.values(ieso.records)) {
      const statusParts = [r.sia_status, r.size_mw, r.proposed_isd ? `ISD ${r.proposed_isd}` : ''].filter(Boolean);
      if (r.atlas_site_id) {
        attach(r.atlas_site_id, { authority: 'IESO Queue', key: r.key, summary: statusParts.join(' · '), url: r.url });
      } else if (/active/i.test(r.sia_status)) {
        const mwNum = parseFloat((r.size_mw || '').replace(/[^0-9.]/g, '')) || 0;
        untracked.push({
          key: r.key,
          source: 'IESO Queue',
          prov: 'ON',
          name: r.name,
          applicant: r.applicant || 'IESO Applicant',
          location: r.location || 'Ontario',
          mw_label: r.size_mw || 'Undisclosed',
          mw_sort: mwNum,
          status: `SIA ${r.sia_status}`,
          isd: r.proposed_isd || '—',
          url: r.url
        });
      }
    }
  }

  if (iaac?.records) {
    for (const r of Object.values(iaac.records)) {
      const statusParts = [`${r.document_count} doc${r.document_count === 1 ? '' : 's'}`, r.latest_date ? `latest ${r.latest_date}` : ''].filter(Boolean);
      if (r.atlas_site_id) {
        attach(r.atlas_site_id, { authority: 'IAAC Federal Registry', key: r.key, summary: statusParts.join(' · '), url: r.url });
      }
    }
  }

  untracked.sort((a, b) => (a.prov === 'ON' && b.prov !== 'ON' ? -1 : a.prov !== 'ON' && b.prov === 'ON' ? 1 : 0) || (b.mw_sort - a.mw_sort) || a.key.localeCompare(b.key));

  return {
    synced_at: lastRun?.ran_at ? lastRun.ran_at.slice(0, 10) : null,
    watchers: (lastRun?.watchers || []).map(w => ({
      watcher: w.watcher,
      label: w.label,
      status: w.status,
      total_scanned: w.total_scanned,
      matched_count: w.matched_count,
      untracked_count: w.untracked_count
    })),
    bySiteId,
    untrackedQueue: untracked.slice(0, 24),
    untrackedTotal: untracked.length
  };
}

function buildDataJs(meta, changelog, orderedSites, rows) {
  const radar = buildWatcherRadar();
  // Compact runtime enrichment map keyed by site ID (keeps data.js lean while preserving full structured metadata)
  const enrichment = {};
  for (const s of orderedSites) {
    enrichment[s.id] = {
      precision: s.location.precision,
      hierarchy: s.hierarchy,
      timeline: s.timeline,
      evidence: {
        tier: s.evidence.verification_tier,
        label: s.evidence.verification_label,
        capacityTier: s.evidence.capacity_verification_tier,
        primaryBasis: s.evidence.primary_filing_basis,
        hasSecondaryEstimate: s.evidence.has_secondary_estimate,
        regIds: s.evidence.regulatory_ids,
        recommendedRegistry: s.evidence.recommended_primary_registry,
        lastVerified: s.evidence.last_verified,
        ageDays: computeAgeDays(s, new Date(meta.registry_updated + 'T12:00:00Z')),
        stale60d: (s.stage === 'Construction' || s.stage === 'Planning & permits') && computeAgeDays(s, new Date(meta.registry_updated + 'T12:00:00Z')) > 60,
        sources: s.evidence.sources
      },
      fallbacks: {
        rent: s.economics.rent.fallback_label,
        colo: s.economics.colocation.fallback_label,
        gpuRev: s.economics.compute.fallback_label,
        ownerNote: s.economics.owner_note_override,
        computeNote: s.economics.compute_note_override
      },
      history: s.status_history
    };
  }

  return [
    '// AUTO-GENERATED by `node scripts/build.js` from /data/sites/*.json, /data/meta.json, and /data/changelog.json.',
    '// Do not hand-edit this file. Edit the JSON files in /data/ and run `node scripts/build.js`.',
    `const registryMeta=${JSON.stringify(meta)};`,
    `const registryChangelog=${JSON.stringify(changelog)};`,
    `const registryRadar=${JSON.stringify(radar)};`,
    `const columns=${JSON.stringify(COLUMNS)};`,
    `const snapshotRows=[\n${rows.map(r => JSON.stringify(r)).join(',\n')}\n];`,
    `const registryExtras=${JSON.stringify(enrichment)};`,
    `const stageKey={'Online':'online','Planning & permits':'planning','Construction':'building','Proposed':'proposed'};`,
    `const scopeKey={'Dedicated AI':'AI','Mixed use':'Mixed','Watchlist':'Ready','Research':'Research'};`,
    `const sites=snapshotRows.map(row=>{`,
    ` const record=Object.fromEntries(columns.map((key,i)=>[key,row[i]]));`,
    ` const number=key=>record[key]===''?null:Number(record[key]);`,
    ` const yes=key=>record[key]==='Yes';`,
    ` const revenue=key=>{const value=number(key+' CAD yearly');return value===null?null:[value/1e6,'CA',record[key+' evidence']]};`,
    ` const ex=registryExtras[record.ID];`,
    ` return {`,
    `  record,id:record.ID,name:record.Project,city:record.Location,prov:record.Province,`,
    `  lat:number('Approx latitude'),lon:number('Approx longitude'),precision:ex.precision,`,
    `  stage:stageKey[record.Stage],scope:scopeKey[record['Scope category']],`,
    `  mw:number('MW'),basis:record['Power basis'],estimated:yes('MW estimated'),`,
    `  gpu:number('GPU count / indicative'),gpuType:record['GPU type'],estimatedGpu:yes('GPU count estimated flag'),`,
    `  owner:record['Landlord / host / developer'],provider:record['Compute provider or tenant'],`,
    `  note:record.Notes,econ:record['Economic notes'],`,
    `  rent:revenue('Rent'),colo:revenue('Colocation'),gpuRev:revenue('Compute'),`,
    `  rank:number('Atlas sort priority'),date:record['Source or review month'],own:yes('Owner-operated flag'),`,
    `  financial:yes('Site financials filter'),hosted:yes('Hosted deployment flag'),region:yes('Region only flag'),`,
    `  nonSite:yes('Non-site flag'),it:number('Site IT block override MW'),treatGross:yes('Treat rating as gross power flag'),`,
    `  noShell:yes('Shell scenario suppression flag'),noColoScenario:yes('Colocation scenario suppression flag'),`,
    `  skipGpu:yes('Compute scenario suppression flag'),`,
    `  hierarchy:ex.hierarchy,timeline:ex.timeline,evidence:ex.evidence,fallbacks:ex.fallbacks,history:ex.history,`,
    `  tier:ex.evidence.tier,capacityTier:ex.evidence.capacityTier,regIds:ex.evidence.regIds,`,
    `  rollupEligible:ex.hierarchy.rollup_eligible,parentId:ex.hierarchy.parent_campus_id,children:[],`,
    `  sources:ex.evidence.sources.map(s=>[s.title,s.url,s.tier,s.kind])`,
    ` };`,
    `});`,
    `const _siteById=new Map(sites.map(d=>[d.id,d]));`,
    `for(const d of sites){if(d.parentId&&_siteById.has(d.parentId))_siteById.get(d.parentId).children.push(d.id);}`,
    ''
  ].join('\n');
}

async function maybeUpdateFx() {
  const metaPath = path.join(DATA_DIR, 'meta.json');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const res = await fetch(meta.fx.valet_api_url);
  if (!res.ok) throw new Error(`Bank of Canada Valet API returned HTTP ${res.status}`);
  const payload = await res.json();
  const obs = payload.observations && payload.observations[0];
  if (!obs || !obs.FXUSDCAD || !obs.FXUSDCAD.v) throw new Error('Unexpected BoC Valet payload');
  const prevRate = meta.fx.cad_per_usd;
  const prevDate = meta.fx.date;
  const nextRate = Number(obs.FXUSDCAD.v);
  if (nextRate === prevRate && obs.d === prevDate) {
    console.log(`Bank of Canada FX unchanged: C$${prevRate} (${prevDate})`);
    return;
  }
  meta.fx.cad_per_usd = nextRate;
  meta.fx.date = obs.d;
  meta.fx.source_url = `https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates-lookup/?series=FXUSDCAD&startRange=${obs.d}&endRange=${obs.d}`;
  if (nextRate !== prevRate) {
    meta.registry_updated = new Date().toISOString().slice(0, 10);
  }
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
  console.log(`Updated FX from Bank of Canada Valet API: C$${meta.fx.cad_per_usd} (${obs.d}, prev C$${prevRate})`);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--update-fx')) {
    await maybeUpdateFx();
  }
  if (args.has('--touch-updated')) {
    const metaPath = path.join(DATA_DIR, 'meta.json');
    const m = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    m.registry_updated = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(metaPath, JSON.stringify(m, null, 2) + '\n', 'utf8');
  }

  const checkMode = args.has('--check');
  const validation = validateRegistry({ quiet: checkMode });
  if (!validation.ok) {
    if (checkMode) validation.errors.forEach(e => console.error(e));
    process.exit(1);
  }

  const { meta, changelog, sites } = validation;
  const orderedSites = [...sites].sort(compareSiteIds);
  const rows = orderedSites.map(s => buildRowArray(s, meta));

  const outputs = [
    ['data.js', buildDataJs(meta, changelog, orderedSites, rows)],
    ['dataset.csv', buildCsv(rows)],
    ['changes.json', buildJsonFeed(meta, changelog)],
    ['feed.xml', buildRssXml(meta, changelog)]
  ];

  if (checkMode) {
    const normEol = s => s.replace(/\r\n/g, '\n');
    let drifted = false;
    for (const [rel, content] of outputs) {
      const full = path.join(ROOT, rel);
      if (!fs.existsSync(full) || normEol(fs.readFileSync(full, 'utf8')) !== normEol(content)) {
        console.error(`[DRIFT] ${rel} is out of sync with /data/. Run \`node scripts/build.js\`.`);
        drifted = true;
      }
    }
    if (drifted) process.exit(1);
    console.log('Build check PASSED: all generated artifacts match /data/.');
    return;
  }

  for (const [rel, content] of outputs) {
    fs.writeFileSync(path.join(ROOT, rel), content, 'utf8');
    const kb = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1);
    console.log(`Built ${rel} (${kb} KB)`);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
