#!/usr/bin/env node
/**
 * One-time deterministic migration from the monolithic baseline data.js
 * into the Git-backed Living Registry structure under /data.
 *
 * Reads the baseline snapshot from `git show HEAD:data.js` (falling back to ./data.js)
 * and writes:
 *   - data/meta.json
 *   - data/changelog.json
 *   - data/sites/<id>.json (152 structured site records)
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SITES_DIR = path.join(DATA_DIR, 'sites');

function loadBaselineCode() {
  try {
    return execSync('git show HEAD:data.js', { cwd: ROOT, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  } catch {
    return fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8');
  }
}

const baselineCode = loadBaselineCode();
// Evaluate baseline data.js in an isolated Function scope
const { columns, snapshotRows, sites } = new Function(
  baselineCode + '\nreturn { columns, snapshotRows, sites };'
)();

// ---------------------------------------------------------------------------
// 1. Primary-Filing-First Classification Rules
// ---------------------------------------------------------------------------
function classifySource(title, url) {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    host = '';
  }
  const u = url.toLowerCase();
  const t = (title || '').toLowerCase();

  // Tier 1: Official Regulatory, Utility Queue, Environmental Assessment, Government & Municipal Filings
  if (host === 'iaac-aeic.gc.ca') return { tier: 1, kind: 'Federal Impact Assessment' };
  if (host === 'auc.ab.ca' || u.includes('auc-approval')) return { tier: 1, kind: 'Provincial Energy Regulator' };
  if (host === 'aeso.ca') return { tier: 1, kind: 'Grid Operator Queue' };
  if (host === 'ieso.ca') return { tier: 1, kind: 'Grid Operator Queue' };
  if (host === 'regie-energie.qc.ca') return { tier: 1, kind: 'Provincial Energy Regulator' };
  if (host === 'oeb.ca' || host === 'bcuc.com') return { tier: 1, kind: 'Provincial Energy Regulator' };
  if (host === 'lobbycanada.gc.ca') return { tier: 1, kind: 'Federal Lobbying Registry' };
  if (host === 'majorprojects.alberta.ca') return { tier: 1, kind: 'Provincial Major Projects Registry' };
  if (host === 'gnb.ca' || host === 'news.ontario.ca' || host === 'saskatchewan.ca' || host.endsWith('.gov.bc.ca') || host.endsWith('.gc.ca') || host.endsWith('.canada.ca')) {
    return { tier: 1, kind: 'Government Filing / Notice' };
  }
  if (
    host === 'yourparkland.ca' ||
    host === 'thecityofchestermere.ca' ||
    host === 'engaged.edmonton.ca' ||
    host === 'mdgreenview.ab.ca' ||
    host === 'olds.ca' ||
    host === 'engage.olds.ca' ||
    host === 'kamloops.civicweb.net' ||
    host === 'kamloops.ca' ||
    host === 'canalflats.ca' ||
    host === 'saultstemarie.ca' ||
    host === 'pub-princegeorge.escribemeetings.com' ||
    host === 'oakville.ca' ||
    host === 'vaughan.ca' ||
    host === 'secure.toronto.ca' ||
    host === 'investbrampton.ca' ||
    host.includes('civicweb.net') ||
    host.includes('escribemeetings.com')
  ) {
    return { tier: 1, kind: 'Municipal Permit / Council Filing' };
  }
  if (host === 'uppernicola.com' || host === 'onefeather.ca') {
    return { tier: 1, kind: 'First Nation Land Governance' };
  }
  if (
    host.endsWith('ualberta.ca') ||
    host.endsWith('ucalgary.ca') ||
    host.endsWith('sfu.ca') ||
    host.endsWith('queensu.ca') ||
    host.endsWith('ubc.ca') ||
    host.endsWith('uvic.ca') ||
    host.endsWith('uwaterloo.ca') ||
    host.endsWith('utoronto.ca') ||
    host.endsWith('ulaval.ca') ||
    host.endsWith('calculquebec.ca') ||
    host.endsWith('alliancecan.ca') ||
    host.endsWith('ace-net.ca') ||
    host.endsWith('sharcnet.ca') ||
    host.endsWith('scinethpc.ca') ||
    host.endsWith('vectorinstitute.ai') ||
    host.endsWith('mila.quebec') ||
    host.endsWith('ualberta-rcg.github.io') ||
    host === 'amii.ca' ||
    host === 'isaic.ca'
  ) {
    return { tier: 1, kind: 'Public Research / University Registry' };
  }

  // Tier 2: Audited Securities Filings & Public Issuer Financial Reports
  if (host === 'sec.gov' || host === 'sedarplus.ca' || host === 'links.sgx.com') return { tier: 2, kind: 'Audited Securities Filing' };
  if (
    (host === 'hivedigitaltechnologies.com' && (u.includes('earnings') || u.includes('f2027') || u.includes('q2'))) ||
    host === 'bitdeer.gcs-web.com' ||
    host === 'ir.bitdeer.com' ||
    host === 'iren.gcs-web.com' ||
    (host === 'alliedreit.com' && u.includes('pressrelease')) ||
    (host === 'sasktel.com' && u.includes('annual-report')) ||
    (host === 'bce.ca' && (t.includes('annual') || t.includes('md&a') || t.includes('report'))) ||
    host === 'ir.blueflareinc.com' ||
    host === 'ir.geniusgroup.net'
  ) {
    return { tier: 2, kind: 'Public Issuer Financial Filing' };
  }

  // Tier 4: Third-Party Aggregators, Market Research Estimates, & Secondary Media
  if (host === 'mordorintelligence.com' || host === 'epoch.ai' || host === 'flopper.io' || host === 'scrutica.com') {
    return { tier: 4, kind: 'Market Research Estimate' };
  }
  if (
    host === 'albertadatacentrewatch.ca' ||
    host === 'data.onthetrail.info' ||
    host === 'interconnection.fyi' ||
    host === 'mcp-admin.baxtel.com' ||
    host === 'baxtel.com' ||
    host === 'westerncanadaprojects.com' ||
    host === 'infracanada.ca' ||
    host === 'urbantoronto.ca' ||
    host === 'top500.org' ||
    host === 'gpuclusterlist.com' ||
    host === 'neocloudmap.com'
  ) {
    return { tier: 4, kind: 'Secondary Tracker / Directory' };
  }
  if (
    host === 'datacenterdynamics.com' ||
    host === 'castanetkamloops.net' ||
    host === 'globalnews.ca' ||
    host === 'mobilesyrup.com' ||
    host === 'reuters.com' ||
    host === 'tvanouvelles.ca' ||
    host === 'sootoday.com' ||
    host === 'medicinehatnews.com' ||
    host === 'rcinet.ca' ||
    host === 'betakit.com' ||
    host === 'thelogic.co' ||
    host === 'collierscanada.com' ||
    host === 'cbc.ca' ||
    host === 'ctvnews.ca' ||
    host === 'theglobeandmail.com' ||
    host === 'financialpost.com' ||
    host === 'saintjohn.stopthedatacentre.ca' ||
    host === 'newsfile.moomoo.com' ||
    host === 'cambridgetoday.ca' ||
    host === 'canada.constructconnect.com' ||
    host === 'toronto.citynews.ca' ||
    host === 'winnipegfreepress.com' ||
    host === 'morningstar.com' ||
    host === 'mbcradio.com' ||
    host === 'pivot.quebec' ||
    host === 'publicnow.com'
  ) {
    return { tier: 4, kind: 'News / Market Report' };
  }

  // Tier 3: Proponent Releases, Developer Portals, Wire Announcements, Official Product Docs
  return { tier: 3, kind: 'Proponent / Official Release' };
}

function extractRegulatoryIds(d) {
  const found = [];
  const seen = new Set();
  const push = (authority, id, kind, url) => {
    const key = authority + '::' + id;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ authority, id, kind, url });
  };

  for (const [title, url] of d.sources) {
    // IAAC
    let m = url.match(/iaac-aeic\.gc\.ca\/050\/(?:evaluations\/proj\/|documents\/p)(\d+)/i);
    if (m) push('IAAC', 'IAAC-' + m[1], 'Federal Impact Assessment', url);

    // Alberta Major Projects
    m = url.match(/majorprojects\.alberta\.ca\/details\/[^\/]+\/(\d+)/i);
    if (m) push('Alberta Major Projects', 'AMP-' + m[1], 'Provincial Registry', url);

    // AUC
    if (/auc\.ab\.ca/i.test(url)) {
      const slug = url.includes('indus') ? 'AUC-Indus-TPP' : url.includes('heartland') ? 'AUC-Heartland-TPP' : 'AUC-Proceeding';
      push('AUC', slug, 'Provincial Energy Regulator', url);
    }
    if (/FINAL-AUC-Approval/i.test(url)) {
      push('AUC', 'AUC-MihtaAskiy-TPP', 'Provincial Energy Regulator', url);
    }

    // Régie de l'énergie
    m = url.match(/regie-energie\.qc\.ca\/.*?(R-\d{4}-\d{4})/i);
    if (m) push("Régie de l'énergie", m[1].toUpperCase(), 'Provincial Energy Regulator', url);

    // Federal Lobbying Registry
    m = url.match(/lobbycanada\.gc\.ca\/.*?cno=(\d+)/i);
    if (m) push('Office of the Commissioner of Lobbying', 'OCL-' + m[1], 'Federal Lobbying Registry', url);

    // Municipal Council / Permit IDs
    m = url.match(/secure\.toronto\.ca\/council\/agenda-item\.do\?item=([0-9A-Z.]+)/i);
    if (m) push('City of Toronto', m[1], 'Municipal Council Motion', url);

    m = url.match(/kamloops\.civicweb\.net\/document\/(\d+)/i);
    if (m) push('City of Kamloops', 'CivicWeb-' + m[1], 'Municipal Council Filing', url);

    m = url.match(/pub-princegeorge\.escribemeetings\.com\/.*?DocumentId=(\d+)/i);
    if (m) push('City of Prince George', 'eScribe-' + m[1], 'Municipal Application', url);

    m = url.match(/vaughan\.ca\/sites\/default\/files\/[^\/]+\/(\d+)\.pdf/i);
    if (m) push('City of Vaughan', 'Permit-' + m[1], 'Municipal Permit', url);

    m = url.match(/mdgreenview\.ab\.ca\/.*?(DP-ADVERTISEMENT-\d{4}_\d{2}_\d{2})/i);
    if (m) push('MD of Greenview', m[1].replace(/_/g, '-'), 'Municipal Development Permit', url);

    if (/oakville\.ca/i.test(url)) push('Town of Oakville', 'Oakville-ICB-2026', 'Municipal Planning Review', url);
    if (/thecityofchestermere\.ca/i.test(url)) push('City of Chestermere', 'Chestermere-LandUse', 'Municipal Land-Use Filing', url);
    if (/yourparkland\.ca/i.test(url)) push('Parkland County', 'Parkland-Keephills', 'Municipal Planning Notice', url);
    if (/engaged\.edmonton\.ca/i.test(url)) push('City of Edmonton', 'Edmonton-EETP', 'Municipal Plan Amendment', url);
    if (/olds\.ca/i.test(url)) push('Town of Olds', 'Olds-DataDistrict', 'Municipal Development Notice', url);
    if (/gnb\.ca/i.test(url) && /1663/i.test(d.note + ' ' + title)) push('New Brunswick DELG', 'NB-EIA-1663', 'Provincial Environmental Assessment', url);

    // SEC EDGAR CIK
    m = url.match(/sec\.gov\/Archives\/edgar\/data\/(\d+)\//i);
    if (m) push('SEC EDGAR', 'CIK-' + m[1], 'Audited Securities Filing', url);
  }

  // Extract official grid queue IDs cited in Notes (AESO P-numbers, IESO file numbers)
  const aesoMatches = d.note.match(/\bP\d{4}\b/g) || [];
  for (const pnum of aesoMatches) {
    const queueSource = d.sources.find(([, u]) => /aeso|interconnection\.fyi|albertadatacentrewatch|majorprojects/i.test(u));
    push('AESO', 'AESO-' + pnum, 'Grid Interconnection Queue', queueSource ? queueSource[1] : 'https://www.aeso.ca/grid/connecting-to-the-grid/connection-project-list/');
  }

  const iesoMatches = d.note.match(/IESO\s+file\s+(\d{4}-\d{3,4})/gi) || [];
  for (const im of iesoMatches) {
    const num = im.match(/(\d{4}-\d{3,4})/)[1];
    const queueSource = d.sources.find(([, u]) => /ieso\.ca/i.test(u));
    push('IESO', 'IESO-' + num, 'Grid Connection Assessment', queueSource ? queueSource[1] : 'https://www.ieso.ca/Sector-Participants/Connection-Process/Application-Status');
  }

  return found;
}

const RECOMMENDED_REGISTRY = {
  AB: 'AESO Connection Project List / AUC eFiling / Municipal Development Permit',
  BC: 'BC Hydro Interconnection Queue / BCUC / Municipal Development Permit',
  QC: "Régie de l'énergie / Hydro-Québec Grande Puissance / MELCCFP",
  ON: 'IESO Connection Assessments / Ontario Access Environment (ECA) / Municipal SPA',
  MB: 'Manitoba Hydro / Manitoba PUB / Municipal Planning',
  SK: 'SaskPower / Provincial Environment & Municipal Permit',
  NB: 'NB DELG Environmental Impact Assessment / NB Power',
  NS: 'Nova Scotia Environment / Nova Scotia UARB',
  NL: 'NL Department of Environment / NL Hydro PUB',
  PE: 'PEI IRAC / Maritime Electric / Municipal Permit',
  NT: 'Mackenzie Valley Land & Water Board / NTPC'
};

const TIER_LABELS = {
  1: 'Tier 1 · Regulatory / Public Filing',
  2: 'Tier 2 · Audited Securities Filing',
  3: 'Tier 3 · Proponent / Official Release',
  4: 'Tier 4 · Third-Party / Secondary Estimate'
};

// ---------------------------------------------------------------------------
// 2. Deduplicated Campus Hierarchy & Parent-Child Map
// ---------------------------------------------------------------------------
const PARENT_MAP = {
  qc4: { parent: 'qc3', group: 'QScale Q01 Campus (Lévis)', role: 'phase', eligible: true },
  qc15: { parent: 'qc16', group: 'Vantage QC2 Campus (Québec City)', role: 'phase', eligible: true },
  bc6: { parent: 'bc5', group: 'Bell AI Fabric · Merritt Campus', role: 'phase', eligible: true },
  other1: { parent: 'other0', group: 'Bell AI Fabric · Rosser Campus', role: 'phase', eligible: true },
  other4: { parent: 'other3', group: 'Bell AI Fabric · Sherwood Campus', role: 'phase', eligible: true },
  other9: { parent: 'other8', group: 'EverWind Point Tupper Campus', role: 'phase', eligible: true },
  on22: { parent: 'on21', group: 'STACK TOR01 Campus (Scarborough)', role: 'phase', eligible: true },
  on23: { parent: 'on21', group: 'STACK TOR01 Campus (Scarborough)', role: 'phase', eligible: true },
  research12: { parent: 'research11', group: 'Université Laval Research HPC', role: 'phase', eligible: false, reason: 'Public research infrastructure tracked outside commercial AI rollups' },
  ab30: { parent: 'ab29', group: 'Data District Alberta 240 MW Program', role: 'phase', eligible: true },
  ab31: { parent: 'ab29', group: 'Data District Alberta 240 MW Program', role: 'phase', eligible: true },
  ab32: { parent: 'ab29', group: 'Data District Alberta 240 MW Program', role: 'phase', eligible: true }
};

const CAMPUS_PARENTS = {
  qc3: 'QScale Q01 Campus (Lévis)',
  qc16: 'Vantage QC2 Campus (Québec City)',
  bc5: 'Bell AI Fabric · Merritt Campus',
  other0: 'Bell AI Fabric · Rosser Campus',
  other3: 'Bell AI Fabric · Sherwood Campus',
  other8: 'EverWind Point Tupper Campus',
  on21: 'STACK TOR01 Campus (Scarborough)',
  research11: 'Université Laval Research HPC',
  ab29: 'Data District Alberta 240 MW Program'
};

function computeHierarchy(d) {
  if (PARENT_MAP[d.id]) {
    const p = PARENT_MAP[d.id];
    const isWatch = d.scope === 'Ready';
    return {
      record_role: p.role,
      parent_campus_id: p.parent,
      campus_group: p.group,
      rollup_eligible: p.eligible,
      rollup_exclusion_reason: p.reason || (isWatch ? null : null)
    };
  }
  if (d.scope === 'Research') {
    return {
      record_role: 'research_system',
      parent_campus_id: null,
      campus_group: CAMPUS_PARENTS[d.id] || d.name,
      rollup_eligible: false,
      rollup_exclusion_reason: 'Public research supercomputer excluded from commercial AI capacity rollups'
    };
  }
  if (d.hosted) {
    return {
      record_role: 'hosted_deployment',
      parent_campus_id: null,
      campus_group: d.name,
      rollup_eligible: false,
      rollup_exclusion_reason: 'Hosted GPU deployment may overlap capacity counted at the host colocation facility'
    };
  }
  if (d.region || d.nonSite) {
    return {
      record_role: d.region ? 'regional_cloud' : 'unlocated_program',
      parent_campus_id: null,
      campus_group: d.name,
      rollup_eligible: false,
      rollup_exclusion_reason: 'Region-level or unlocated deployment may overlap physical campuses'
    };
  }
  return {
    record_role: 'campus',
    parent_campus_id: null,
    campus_group: CAMPUS_PARENTS[d.id] || d.name,
    rollup_eligible: true,
    rollup_exclusion_reason: null
  };
}

// ---------------------------------------------------------------------------
// 3. Coordinate Precision Classification
// ---------------------------------------------------------------------------
const PARCEL_IDS = new Set(['bc9', 'bc11', 'bc12', 'bc13', 'bc14', 'qc1', 'qc13', 'qc28', 'on26']);
const SITE_IDS = new Set([
  'ab3', 'ab4', 'ab5', 'ab7', 'ab8', 'ab9', 'ab10', 'ab11', 'ab12', 'ab13', 'ab16', 'ab17', 'ab18', 'ab20', 'ab21', 'ab23',
  'bc5', 'bc6', 'bc7', 'bc15', 'qc0', 'qc3', 'qc4', 'qc15', 'qc16', 'on2', 'on21', 'on22', 'on23',
  'other0', 'other1', 'other3', 'other4', 'other7', 'other8', 'other9', 'other11',
  'research0', 'research1', 'research2', 'research3', 'research4', 'research6', 'research7', 'research8', 'research9', 'research10', 'research11', 'research12', 'research13'
]);

const coordCounts = {};
for (const d of sites) {
  if (d.lat !== null && d.lon !== null) {
    const k = d.lat + ',' + d.lon;
    coordCounts[k] = (coordCounts[k] || 0) + 1;
  }
}

function computePrecision(d) {
  if (d.lat === null || d.lon === null) return 'unmapped';
  if (d.region || /\b(region|area|metro)\b/i.test(d.city)) return 'region';
  if (PARCEL_IDS.has(d.id)) return 'parcel';
  if (SITE_IDS.has(d.id)) return 'site';
  const k = d.lat + ',' + d.lon;
  if (coordCounts[k] > 1) return 'municipality';
  return 'municipality';
}

// ---------------------------------------------------------------------------
// 4. Target COD & Time-Series Extraction (Evidence-Backed Only)
// ---------------------------------------------------------------------------
const COD_OVERRIDES = {
  // Online sites with documented commissioning dates
  bc3: { initial: '2025-Q2', full: '2025-Q2', year: 2025, label: 'Online (Jun 2025)', status: 'Commissioned' },
  qc0: { initial: '2025-Q4', full: '2025-Q4', year: 2025, label: 'Online (Nov 2025)', status: 'Commissioned' },
  qc8: { initial: '2025-Q3', full: '2025-Q3', year: 2025, label: 'Online (Sep 2025)', status: 'Commissioned' },
  on25: { initial: '2026-Q3', full: '2026-Q3', year: 2026, label: 'Online (Q3 2026)', status: 'Commissioned' },
  on26: { initial: '2026-Q2', full: '2026-Q2', year: 2026, label: 'Online (Mid-2026)', status: 'Commissioned' },
  other0: { initial: '2026-Q2', full: '2026-Q2', year: 2026, label: 'Online (May 2026)', status: 'Commissioned' },
  research11: { initial: '2025-Q2', full: '2025-Q2', year: 2025, label: 'Online (Apr 2025)', status: 'Commissioned' },

  // Construction / Planning / Proposed sites with explicit documented target CODs
  ab4: { initial: '2027-Q1', full: '2027-Q4', year: 2027, label: 'Mar 2027 (Ph 1 · 45 MW)', status: 'Targeted' },
  ab5: { initial: '2027', full: '2027', year: 2027, label: '2027 (10 MW halls)', status: 'Targeted' },
  ab7: { initial: '2027-Q4', full: '2027-Q4', year: 2027, label: 'Q4 2027 energization', status: 'Targeted' },
  ab9: { initial: null, full: null, year: null, label: 'Undisclosed (2027 FID target)', status: 'FID Target Only' },
  ab19: { initial: '2027-Q2', full: '2027-Q2', year: 2027, label: 'Q2 2027 service', status: 'Targeted' },
  ab25: { initial: '2027', full: '2028', year: 2027, label: '2027 (50 MW) · 2028 (400 MW)', status: 'Targeted' },
  ab27: { initial: '2027', full: null, year: 2027, label: '2027 (30 MW initial)', status: 'Targeted' },
  ab30: { initial: '2027', full: null, year: 2027, label: '2027 start target', status: 'Targeted' },
  bc2: { initial: '2027', full: '2027', year: 2027, label: '2027 buildout', status: 'Targeted' },
  bc6: { initial: '2027', full: '2027', year: 2027, label: '2027 (HIVE option)', status: 'Targeted' },
  bc9: { initial: '2027-Q2', full: '2027-Q3', year: 2027, label: 'Mid-2027 shell', status: 'Targeted' },
  bc10: { initial: '2028-Q4', full: '2028-Q4', year: 2028, label: 'End-2028 (20 MW target)', status: 'Targeted' },
  bc13: { initial: '2026-Q4', full: '2027', year: 2026, label: 'Q4 2026 (initial 1 MW)', status: 'Targeted' },
  bc17: { initial: '2027', full: '2027', year: 2027, label: '2027 launch', status: 'Targeted' },
  qc2: { initial: null, full: null, year: null, label: 'Undisclosed (Q4 2026 start est.)', status: 'Start Target Only' },
  qc15: { initial: '2027-Q1', full: '2027-Q1', year: 2027, label: 'Early 2027', status: 'Targeted' },
  qc18: { initial: '2027-Q1', full: '2027-Q1', year: 2027, label: 'Q1 2027 (Ph 1)', status: 'Targeted' },
  qc32: { initial: '2026-Q4', full: '2026-Q4', year: 2026, label: 'Q4 2026 roadmap', status: 'Targeted' },
  on7: { initial: '2028-Q1', full: '2028-Q2', year: 2028, label: 'Q1–H1 2028 (IESO / HIVE)', status: 'Targeted' },
  on8: { initial: '2027-Q3', full: '2027-Q3', year: 2027, label: 'Q3 2027 conversion', status: 'Targeted' },
  on9: { initial: '2028', full: '2028', year: 2028, label: 'FY 2028 target', status: 'Targeted' },
  on10: { initial: '2027-Q3', full: '2027-Q3', year: 2027, label: 'Q3 2027 (43.75 MW)', status: 'Targeted' },
  on11: { initial: '2027-Q4', full: '2027-Q4', year: 2027, label: 'Q4 2027 (IESO queue)', status: 'Targeted' },
  on12: { initial: '2028-Q3', full: '2028-Q3', year: 2028, label: 'Q3 2028 (IESO queue)', status: 'Targeted' },
  on13: { initial: '2029-Q4', full: '2029-Q4', year: 2029, label: 'Q4 2029 (IESO queue)', status: 'Targeted' },
  on15: { initial: '2027-Q4', full: '2027-Q4', year: 2027, label: 'Fall 2027 testing/fit-out', status: 'Targeted' },
  on16: { initial: '2027-Q2', full: '2028-Q1', year: 2027, label: 'Mid-2027 Ph 2 · Early 2028 fit-out', status: 'Targeted' },
  on17: { initial: null, full: null, year: null, label: 'Undisclosed (late 2026 build start)', status: 'Start Target Only' },
  other1: { initial: '2027', full: null, year: 2027, label: '2027 (expansion sections)', status: 'Targeted' },
  other3: { initial: '2027-Q2', full: '2027-Q4', year: 2027, label: 'H1 2027 (first hall)', status: 'Targeted' },
  other6: { initial: '2027', full: '2027', year: 2027, label: '2027 conversion target', status: 'Targeted' },
  other8: { initial: '2027-Q4', full: '2027-Q4', year: 2027, label: 'Late 2027 (95 MW Ph 1)', status: 'Targeted' },
  other9: { initial: '2028', full: '2028', year: 2028, label: '2028 (325 MW Ph 2)', status: 'Targeted' }
};

function computeTimeline(d) {
  if (COD_OVERRIDES[d.id]) {
    const c = COD_OVERRIDES[d.id];
    return {
      target_cod_initial: c.initial,
      target_cod_full: c.full,
      cod_year: c.year,
      cod_label: c.label,
      cod_status: c.status
    };
  }
  if (d.stage === 'online') {
    return {
      target_cod_initial: '2026',
      target_cod_full: '2026',
      cod_year: 2026,
      cod_label: 'Online (≤2026)',
      cod_status: 'Operational'
    };
  }
  return {
    target_cod_initial: null,
    target_cod_full: null,
    cod_year: null,
    cod_label: 'Undisclosed',
    cod_status: 'Undisclosed'
  };
}

// ---------------------------------------------------------------------------
// 5. Hardcoded UI Edge-Case Overrides Moved Out of app.js into Schema
// ---------------------------------------------------------------------------
const OWNER_NOTE_OVERRIDES = {
  qc0: 'WhiteFiber owns the property and bills its tenant for colocation.'
};
const COMPUTE_NOTE_OVERRIDES = {
  ab3: 'Meta uses this capacity internally. No separate compute sales.'
};

// ---------------------------------------------------------------------------
// 6. Generate data/sites/*.json
// ---------------------------------------------------------------------------
fs.mkdirSync(SITES_DIR, { recursive: true });

const stats = { tier: { 1: 0, 2: 0, 3: 0, 4: 0 }, precision: {}, codYear: {}, regCount: 0, secondaryCount: 0 };

const stageDisplay = { online: 'Online', building: 'Construction', planning: 'Planning & permits', proposed: 'Proposed' };
const scopeDisplay = { AI: 'Dedicated AI', Mixed: 'Mixed use', Ready: 'Watchlist', Research: 'Research' };

for (const d of sites) {
  const r = d.record;
  const classifiedSources = d.sources.map(([title, url]) => {
    const c = classifySource(title, url);
    return { title, url, tier: c.tier, kind: c.kind };
  });

  const regIds = extractRegulatoryIds(d);
  if (regIds.length > 0) stats.regCount++;

  // Best overall source tier for site existence/status (strictly derived from verified source URLs)
  const verificationTier = Math.min(...classifiedSources.map(s => s.tier));

  // Capacity-specific verification tier: flag Tier 4 explicitly when the MW figure comes from Mordor/Epoch/secondary estimate
  const hasMordorOrEpoch = classifiedSources.some(s => /mordorintelligence\.com|epoch\.ai|flopper\.io|scrutica\.com/i.test(s.url));
  const hasSecondaryOnly = classifiedSources.every(s => s.tier === 4);
  const mwFromSecondaryEstimate =
    hasSecondaryOnly ||
    (hasMordorOrEpoch && (d.id === 'qc17' || d.id === 'qc18' || d.id === 'qc26'));

  const capacityTier = d.mw === null
    ? null
    : mwFromSecondaryEstimate
      ? 4
      : verificationTier;

  const hasSecondaryEstimate = hasMordorOrEpoch || hasSecondaryOnly;
  if (hasSecondaryEstimate) stats.secondaryCount++;

  const primaryBasisSource = classifiedSources.find(s => s.tier === verificationTier) || classifiedSources[0];
  const hierarchy = computeHierarchy(d);
  const precision = computePrecision(d);
  const timeline = computeTimeline(d);

  stats.tier[verificationTier]++;
  stats.precision[precision] = (stats.precision[precision] || 0) + 1;
  const cyKey = timeline.cod_year ? String(timeline.cod_year) : 'Undisclosed';
  stats.codYear[cyKey] = (stats.codYear[cyKey] || 0) + 1;

  const numOrNull = (val) => (val === '' || val == null ? null : Number(val));

  const siteJson = {
    id: d.id,
    name: d.name,
    location: {
      city: d.city,
      province: d.prov,
      lat: d.lat,
      lon: d.lon,
      precision
    },
    stage: stageDisplay[d.stage],
    scope: {
      category: scopeDisplay[d.scope],
      label: r['Scope'],
      watchlist: r['Watchlist'] === 'Yes',
      hosted: d.hosted,
      region_only: d.region,
      non_site: d.nonSite,
      in_default_view: r['In default view'] === 'Yes',
      mapped_commercial_default: r['Mapped commercial facility in default view'] === 'Yes'
    },
    hierarchy,
    capacity: {
      mw: d.mw,
      basis: d.basis,
      mw_estimated: d.estimated,
      site_it_override_mw: d.it,
      treat_as_gross: d.treatGross,
      gpu_count: d.gpu,
      gpu_type: d.gpuType || '',
      gpu_estimated: d.estimatedGpu
    },
    timeline,
    ownership: {
      landlord_developer: d.owner,
      compute_provider_tenant: d.provider,
      owner_operated: d.own
    },
    economics: {
      site_financials_filter: d.financial,
      notes: d.econ || '',
      rent: {
        cad_yearly: numOrNull(r['Rent CAD yearly']),
        evidence: r['Rent evidence'] || '',
        figure_type: r['Rent figure type'] || '',
        original_amount: numOrNull(r['Rent yearly in original currency']),
        original_currency: r['Rent original currency'] || '',
        fallback_label: r['Rent when no site figure'] || 'Undisclosed'
      },
      colocation: {
        cad_yearly: numOrNull(r['Colocation CAD yearly']),
        evidence: r['Colocation evidence'] || '',
        figure_type: r['Colocation figure type'] || '',
        original_amount: numOrNull(r['Colocation yearly in original currency']),
        original_currency: r['Colocation original currency'] || '',
        fallback_label: r['Colocation when no site figure'] || 'Undisclosed'
      },
      compute: {
        cad_yearly: numOrNull(r['Compute CAD yearly']),
        evidence: r['Compute evidence'] || '',
        figure_type: r['Compute figure type'] || '',
        original_amount: numOrNull(r['Compute yearly in original currency']),
        original_currency: r['Compute original currency'] || '',
        fallback_label: r['Compute when no site figure'] || 'Undisclosed'
      },
      suppress_shell: d.noShell,
      suppress_colo: d.noColoScenario,
      suppress_compute: d.skipGpu,
      owner_note_override: OWNER_NOTE_OVERRIDES[d.id] || null,
      compute_note_override: COMPUTE_NOTE_OVERRIDES[d.id] || null
    },
    evidence: {
      verification_tier: verificationTier,
      verification_label: TIER_LABELS[verificationTier],
      capacity_verification_tier: capacityTier,
      primary_filing_basis: primaryBasisSource ? primaryBasisSource.kind : 'Unverified',
      has_secondary_estimate: hasSecondaryEstimate,
      regulatory_ids: regIds,
      recommended_primary_registry: verificationTier >= 3 ? (RECOMMENDED_REGISTRY[d.prov] || 'Provincial utility & municipal permit registry') : null,
      review_month: d.date,
      last_verified: r['Snapshot'] || '2026-12-11',
      sources: classifiedSources
    },
    status_history: [
      {
        date: r['Snapshot'] || '2026-12-11',
        stage: stageDisplay[d.stage],
        summary: `Verified in baseline registry (${TIER_LABELS[verificationTier]}${d.mw != null ? ` · ${d.mw} MW ${d.basis}` : ''}).`,
        source_url: classifiedSources[0]?.url || null
      }
    ],
    notes: d.note,
    sort_priority: d.rank
  };

  fs.writeFileSync(path.join(SITES_DIR, `${d.id}.json`), JSON.stringify(siteJson, null, 2) + '\n', 'utf8');
}

// ---------------------------------------------------------------------------
// 7. Generate data/meta.json
// ---------------------------------------------------------------------------
const meta = {
  registry_version: '2.0.0',
  title: 'Canada AI Data Centre Atlas',
  subtitle: 'Living Registry · Primary-Filing Verified',
  site_url: 'https://mysticliu.github.io/canada-ai-data-centres/',
  repo_url: 'https://github.com/MysticLiu/canada-ai-data-centres',
  snapshot_date: '2026-12-11',
  registry_updated: '2026-12-13',
  fx: {
    cad_per_usd: 1.4371,
    date: '2026-12-11',
    source_name: 'Bank of Canada',
    source_url: 'https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates-lookup/?series=FXUSDCAD&startRange=2026-12-11&endRange=2026-12-11',
    valet_api_url: 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1'
  },
  benchmarks: {
    share_pct: 100,
    pue: 1.25,
    shell_cad_kw_mo: 94,
    colo_usd_kw_mo: 150,
    gpu_usd_m_per_it_mw_yr: 15,
    shell_source_url: 'https://www.sec.gov/Archives/edgar/data/2011053/000149315226049190/ex99-1.htm',
    colo_compute_source_url: 'https://www.hivedigitaltechnologies.com/medias/hivesite/reporting/HIVE%20Earnings%20Q2%20F2027.pdf#page=15'
  },
  stage_probabilities: {
    online: 100,
    building: 80,
    planning: 30,
    proposed: 10
  },
  verification_tiers: {
    1: { code: 'T1', short: 'Regulatory / Public Filing', description: 'Backed by a federal/provincial/municipal filing, utility queue (AESO/IESO/Régie), environmental assessment (IAAC/EIA), First Nation governance record, or public research registry.' },
    2: { code: 'T2', short: 'Audited Securities Filing', description: 'Backed by SEC EDGAR, SEDAR+, or formal quarterly/annual financial filings from a publicly traded issuer.' },
    3: { code: 'T3', short: 'Proponent / Official Release', description: 'Backed by direct sponsor/developer project pages, technical specifications, or official press releases without an independent regulatory filing linked yet.' },
    4: { code: 'T4', short: 'Third-Party / Secondary Estimate', description: 'Relies on external market research estimates, third-party directories, or media reports without primary regulatory or proponent verification.' }
  },
  location_precisions: {
    parcel: { label: 'Parcel / Address', description: 'Geocoded to a documented street address or specific parcel.' },
    site: { label: 'Site / Campus', description: 'Located to a named industrial park, campus footprint, or county project site.' },
    municipality: { label: 'Municipality', description: 'Approximate city, town, or municipality centroid; parcel location unconfirmed or shared.' },
    region: { label: 'Region / Metro', description: 'Regional cloud zone, metro grouping, or multi-site area without a specific facility pin.' },
    unmapped: { label: 'Unmapped', description: 'Province-level disclosure with no confirmed mappable locality.' }
  }
};

fs.writeFileSync(path.join(DATA_DIR, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');

// ---------------------------------------------------------------------------
// 8. Generate data/changelog.json (Living Registry Activity Log)
// ---------------------------------------------------------------------------
const changelog = [
  {
    id: 'chg-2026-12-13-living-registry',
    date: '2026-12-13',
    type: 'registry',
    site_id: null,
    title: 'Living Registry v2.0: Primary-Filing Hierarchy, Deduplication & 2026–2032 Ramp',
    summary: 'Migrated all 152 records into individual versioned JSON files under data/sites/ with automated schema validation, Tier 1–4 evidence grading, extracted regulatory filing IDs (IAAC, AESO, AUC, IESO, Régie, SEC, Municipal), parent-campus deduplication, coordinate precision tags, Target COD timelines, and public RSS/JSON feeds.',
    source_url: 'https://github.com/MysticLiu/canada-ai-data-centres'
  },
  {
    id: 'chg-2026-12-11-everwind-epc',
    date: '2026-12-11',
    type: 'milestone',
    site_id: 'other8',
    title: 'EverWind Point Tupper (Phase 1) awards 95 MW EPC contract to Hypertec & Kiewit',
    summary: 'Confirmed construction-phase EPC award for the 95 MW first phase anchored by Anthropic’s 20-year lease, targeting late 2027 commercial operation.',
    source_url: 'https://www.globenewswire.com/de/news-release/2026/12/11/3419799/0/en/everwind-selects-canadian-technology-and-ai-infrastructure-leader-hypertec-to-build-phase-1-of-the-point-tupper-data-centre-campus.html'
  },
  {
    id: 'chg-2026-12-11-guelph-funding',
    date: '2026-12-11',
    type: 'filing',
    site_id: 'on18',
    title: 'Province of Ontario announces C$4M AI upgrade for Guelph Data Centre',
    summary: 'Government of Ontario announced advanced computing funding at its existing provincial facility under Ontario’s AI industrial strategy.',
    source_url: 'https://news.ontario.ca/en/release/1008395/ontario_unlocking_the_full_potential_of_provinces_guelph_data_centre'
  },
  {
    id: 'chg-2026-12-07-spruce-lake-iaac',
    date: '2026-12-07',
    type: 'filing',
    site_id: 'other7',
    title: 'IAAC determines Spruce Lake AI Data Centre (IAAC-90762) does not warrant federal designation',
    summary: 'Federal Impact Assessment Agency declined federal designation for the 390 MW Lorneville campus; provincial review under NB EIA 1663 remains required.',
    source_url: 'https://iaac-aeic.gc.ca/050/evaluations/proj/90762?culture=en-CA'
  },
  {
    id: 'chg-2026-12-07-rayleus-launch',
    date: '2026-12-07',
    type: 'stage_change',
    site_id: 'ab1',
    title: 'Rayleus brings Blackwell Ultra B300 GPU cloud online in Calgary',
    summary: 'Canadian-owned sovereign GPU cloud launched in Calgary; host colocation building and fleet count remain undisclosed (marked Region-only, excluded from physical facility rollups).',
    source_url: 'https://www.globenewswire.com/news-release/2026/12/07/3416258/0/en/rayleus-brings-canadian-owned-ai-compute-online-in-calgary-as-ottawa-commits-1-billion-to-sovereign-computing.html'
  },
  {
    id: 'chg-2026-11-28-meta-sturgeon-iaac',
    date: '2026-11-28',
    type: 'filing',
    site_id: 'ab3',
    title: 'IAAC confirms substantial physical work at Meta Sturgeon Data Centre (IAAC-90873)',
    summary: 'Federal registry verified active construction progress on Meta’s 1,000 MW campus commitment (C$13B+ capital investment) in Sturgeon County, Alberta.',
    source_url: 'https://iaac-aeic.gc.ca/050/evaluations/proj/90873'
  },
  {
    id: 'chg-2026-11-20-auc-approvals',
    date: '2026-11-20',
    type: 'filing',
    site_id: 'ab12',
    title: 'AUC grants conditional thermal power plant approvals for Beacon Indus & Mihta Askiy',
    summary: 'Alberta Utilities Commission issued conditional generation approvals for Beacon Indus (1,494 MW power / 1,200 MW facility) and Mihta Askiy (650 MW, Woodland Cree majority JV).',
    source_url: 'https://www.auc.ab.ca/featured/beacon-ai-centers-indus-project-thermal-power-plant/'
  }
];

fs.writeFileSync(path.join(DATA_DIR, 'changelog.json'), JSON.stringify(changelog, null, 2) + '\n', 'utf8');

console.log('Migration complete!');
console.log('  Sites written:', sites.length);
console.log('  Verification tiers:', stats.tier);
console.log('  Records with extracted regulatory IDs:', stats.regCount);
console.log('  Records flagged with secondary estimates:', stats.secondaryCount);
console.log('  Location precision:', stats.precision);
console.log('  COD years:', stats.codYear);
