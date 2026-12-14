/**
 * Zero-dependency ZIP, XLSX, CSV, and source-classification utilities
 * using Node.js built-in modules only.
 */
const zlib = require('zlib');

const USER_AGENT = 'CanadaAIDataCentreAtlas/2.0 (+https://github.com/MysticLiu/canada-ai-data-centres)';
const SEC_USER_AGENT = 'CanadaAIDataCentreAtlas fuyuanandrew.liu@gmail.com';

/**
 * Unzips a ZIP Buffer via its End-of-Central-Directory table.
 * Returns Map<filename, () => Buffer>.
 */
function unzipEntries(buf) {
  const entries = new Map();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error('Invalid ZIP archive: EOCD signature not found');
  const cdCount = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < cdCount; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nameLen).toString('utf8');
    off += 46 + nameLen + extraLen + commentLen;
    entries.set(name, () => {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const raw = buf.slice(dataStart, dataStart + compSize);
      if (method === 0) return raw;
      if (method === 8) return zlib.inflateRawSync(raw);
      throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    });
  }
  return entries;
}

function decodeXmlEntities(s) {
  return String(s ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

/**
 * Parses the first worksheet of an .xlsx Buffer into an array of row objects
 * keyed by the first row's column headers.
 */
function parseXlsxTable(buf, sheetPath = 'xl/worksheets/sheet1.xml') {
  const z = unzipEntries(buf);
  const ssXml = z.has('xl/sharedStrings.xml') ? z.get('xl/sharedStrings.xml')().toString('utf8') : '';
  const shared = [];
  for (const m of ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    const parts = [];
    for (const t of m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)) parts.push(decodeXmlEntities(t[1]));
    shared.push(parts.join(''));
  }

  if (!z.has(sheetPath)) {
    const firstSheet = [...z.keys()].find(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
    if (!firstSheet) throw new Error('No worksheet found in XLSX archive');
    sheetPath = firstSheet;
  }
  const xml = z.get(sheetPath)().toString('utf8');

  const rawRows = [];
  for (const m of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = {};
    for (const cm of m[1].matchAll(/<c[^>]+r="([A-Z]+)\d+"(?:[^>]+t="([^"]+)")?[^>]*>(?:<f>[^<]*<\/f>)?(?:<v>([\s\S]*?)<\/v>|<is><t[^>]*>([\s\S]*?)<\/t><\/is>)?<\/c>/g)) {
      const [, col, type, val, inline] = cm;
      row[col] = type === 's' ? (shared[Number(val)] ?? '') : decodeXmlEntities(val ?? inline ?? '');
    }
    rawRows.push(row);
  }
  if (rawRows.length === 0) return [];
  const headers = rawRows[0];
  return rawRows.slice(1).map(r => {
    const obj = {};
    for (const [col, hName] of Object.entries(headers)) {
      const key = String(hName || col).trim();
      obj[key] = r[col] !== undefined ? String(r[col]).trim() : '';
    }
    return obj;
  });
}

/**
 * Converts Excel 1900-system serial date (e.g. 46508) into YYYY-MM-DD,
 * passing through non-numeric labels (e.g. "Under Review") unchanged.
 */
function excelSerialToIso(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (!/^\d+(?:\.\d+)?$/.test(s)) return s;
  const n = Number(s);
  if (n < 30000 || n > 70000) return s;
  const ms = Math.round((n - 25569) * 86400 * 1000);
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * RFC-4180 CSV parser returning an array of objects keyed by header row.
 */
function parseCsvObjects(text, maxRows = Infinity) {
  const clean = text.replace(/^\ufeff/, '');
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (inQ) {
      if (c === '"' && clean[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQ = false;
      else field += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\r' && clean[i + 1] === '\n') {
        row.push(field); rows.push(row); row = []; field = ''; i++;
        if (rows.length > maxRows) break;
      } else if (c === '\n') {
        row.push(field); rows.push(row); row = []; field = '';
        if (rows.length > maxRows) break;
      } else field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => h.trim());
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const obj = {};
    for (let j = 0; j < headers.length; j++) obj[headers[j]] = (rows[i][j] ?? '').trim();
    out.push(obj);
  }
  return out;
}

/**
 * Deterministic Primary-Filing-First source classifier shared across
 * migration, validation, watchers, and LLM triage pipelines.
 */
function classifySource(title, url) {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    host = '';
  }
  const u = String(url || '').toLowerCase();
  const t = String(title || '').toLowerCase();

  // Tier 1: Official Regulatory, Utility Queue, Environmental, Government, Municipal, First Nation & Public Research
  if (host === 'iaac-aeic.gc.ca') return { tier: 1, kind: 'Federal Impact Assessment' };
  if (host === 'auc.ab.ca' || u.includes('auc-approval')) return { tier: 1, kind: 'Provincial Energy Regulator' };
  if (host === 'aeso.ca' || host === 'ieso.ca') return { tier: 1, kind: 'Grid Operator Queue' };
  if (host === 'regie-energie.qc.ca' || host === 'oeb.ca' || host === 'bcuc.com') return { tier: 1, kind: 'Provincial Energy Regulator' };
  if (host === 'lobbycanada.gc.ca' || host === 'lobbyistsregistrar.bc.ca' || host === 'carrefourlobby.quebec') return { tier: 1, kind: 'Official Lobbying Registry' };
  if (host === 'majorprojects.alberta.ca') return { tier: 1, kind: 'Provincial Major Projects Registry' };
  if (host === 'gnb.ca' || host === 'news.ontario.ca' || host === 'saskatchewan.ca' || host.endsWith('.gov.bc.ca') || host.endsWith('.gc.ca') || host.endsWith('.canada.ca')) {
    return { tier: 1, kind: 'Government Filing / Notice' };
  }
  if (
    ['yourparkland.ca', 'thecityofchestermere.ca', 'engaged.edmonton.ca', 'mdgreenview.ab.ca', 'olds.ca', 'engage.olds.ca',
      'kamloops.civicweb.net', 'kamloops.ca', 'canalflats.ca', 'saultstemarie.ca', 'pub-princegeorge.escribemeetings.com',
      'oakville.ca', 'vaughan.ca', 'secure.toronto.ca', 'investbrampton.ca'].includes(host) ||
    host.includes('civicweb.net') ||
    host.includes('escribemeetings.com')
  ) {
    return { tier: 1, kind: 'Municipal Permit / Council Filing' };
  }
  if (host === 'uppernicola.com' || host === 'onefeather.ca') return { tier: 1, kind: 'First Nation Land Governance' };
  if (
    ['ualberta.ca', 'ucalgary.ca', 'sfu.ca', 'queensu.ca', 'ubc.ca', 'uvic.ca', 'uwaterloo.ca', 'utoronto.ca', 'ulaval.ca',
      'calculquebec.ca', 'alliancecan.ca', 'ace-net.ca', 'sharcnet.ca', 'scinethpc.ca', 'vectorinstitute.ai', 'mila.quebec',
      'ualberta-rcg.github.io', 'amii.ca', 'isaic.ca'].some(d => host === d || host.endsWith('.' + d))
  ) {
    return { tier: 1, kind: 'Public Research / University Registry' };
  }

  // Tier 2: Audited Securities Filings & Public Issuer Financial Reports
  if (host === 'sec.gov' || host === 'sedarplus.ca' || host === 'links.sgx.com') return { tier: 2, kind: 'Audited Securities Filing' };
  if (
    (host === 'hivedigitaltechnologies.com' && (u.includes('earnings') || u.includes('f2027') || u.includes('q2'))) ||
    ['bitdeer.gcs-web.com', 'ir.bitdeer.com', 'iren.gcs-web.com', 'ir.blueflareinc.com', 'ir.geniusgroup.net'].includes(host) ||
    (host === 'alliedreit.com' && u.includes('pressrelease')) ||
    (host === 'sasktel.com' && u.includes('annual-report')) ||
    (host === 'bce.ca' && (t.includes('annual') || t.includes('md&a') || t.includes('report')))
  ) {
    return { tier: 2, kind: 'Public Issuer Financial Filing' };
  }

  // Tier 4: Third-Party Aggregators, Market Research Estimates, & Secondary Media
  if (['mordorintelligence.com', 'epoch.ai', 'flopper.io', 'scrutica.com'].includes(host)) return { tier: 4, kind: 'Market Research Estimate' };
  if (['albertadatacentrewatch.ca', 'data.onthetrail.info', 'interconnection.fyi', 'mcp-admin.baxtel.com', 'baxtel.com',
    'westerncanadaprojects.com', 'infracanada.ca', 'urbantoronto.ca', 'top500.org', 'gpuclusterlist.com', 'neocloudmap.com'].includes(host)) {
    return { tier: 4, kind: 'Secondary Tracker / Directory' };
  }
  if (['datacenterdynamics.com', 'castanetkamloops.net', 'globalnews.ca', 'mobilesyrup.com', 'reuters.com', 'tvanouvelles.ca',
    'sootoday.com', 'medicinehatnews.com', 'rcinet.ca', 'betakit.com', 'thelogic.co', 'collierscanada.com', 'cbc.ca', 'ctvnews.ca',
    'theglobeandmail.com', 'financialpost.com', 'saintjohn.stopthedatacentre.ca', 'newsfile.moomoo.com', 'cambridgetoday.ca',
    'canada.constructconnect.com', 'toronto.citynews.ca', 'winnipegfreepress.com', 'morningstar.com', 'mbcradio.com',
    'pivot.quebec', 'publicnow.com'].includes(host)) {
    return { tier: 4, kind: 'News / Market Report' };
  }

  return { tier: 3, kind: 'Proponent / Official Release' };
}

module.exports = {
  USER_AGENT,
  SEC_USER_AGENT,
  unzipEntries,
  parseXlsxTable,
  excelSerialToIso,
  parseCsvObjects,
  decodeXmlEntities,
  classifySource
};
