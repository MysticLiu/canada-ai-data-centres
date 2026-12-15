/**
 * Deterministic Watcher #2: AESO Connection Project List (Alberta Grid Queue)
 * Source: https://www.aeso.ca/grid/transmission-projects/connection-project-reporting/
 *
 * Dynamically discovers the newest monthly `*-Project-List.xlsx`, parses it with
 * zero dependencies, tracks ALL `MW Type === "Data Load"` entries plus tracked P-numbers,
 * and diffs new P-numbers, MW changes, Status changes, and Stage 1->6 advancements.
 */
const path = require('path');
const { USER_AGENT, parseXlsxTable, excelSerialToIso } = require('../lib/zip-xlsx');
const { loadSnapshot, saveSnapshot, diffRecords, loadAtlasSites } = require('../lib/diff');

const INDEX_URL = 'https://www.aeso.ca/grid/transmission-projects/connection-project-reporting/';
const NAME_RE = /data\s*cent|data\s*load|\ba\.?i\.?\b|beacon|estruxture|hyperscale|compute|mihta|wonder\s*valley|malachite|stratgrid|palliser|greenlight|havenz|kalina|teton|bitdeer/i;
const TRACKED_FIELDS = ['status', 'name', 'planning_area', 'mw_type', 'stage', 'total_dts_mw', 'total_sts_mw', 'en1_isd', 'en2_isd', 'ca_modelled', 'inclusion'];

async function discoverLatestXlsxUrl() {
  const res = await fetch(INDEX_URL, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error(`AESO index page returned HTTP ${res.status}`);
  const html = await res.text();
  const matches = [...new Set(html.match(/(?:https:\/\/www\.aeso\.ca)?\/assets\/Uploads\/project-reporting\/[A-Za-z]+-\d{4}-Project-List\.xlsx/gi) || [])];
  if (!matches.length) throw new Error('Could not find monthly Project-List.xlsx link on AESO reporting page');
  // Sort by parsed Month Year descending so we always grab the latest publication
  const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  matches.sort((a, b) => {
    const ma = a.match(/([A-Za-z]+)-(\d{4})-Project-List/i);
    const mb = b.match(/([A-Za-z]+)-(\d{4})-Project-List/i);
    if (!ma || !mb) return 0;
    const va = Number(ma[2]) * 12 + months.indexOf(ma[1].toLowerCase());
    const vb = Number(mb[2]) * 12 + months.indexOf(mb[1].toLowerCase());
    return vb - va;
  });
  const best = matches[0];
  return best.startsWith('http') ? best : `https://www.aeso.ca${best}`;
}

function sumMw(...vals) {
  let total = 0;
  for (const v of vals) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return Number(total.toFixed(2));
}

async function run({ rootDir, write = false } = {}) {
  const snapshotPath = path.join(rootDir, 'data', 'watchers', 'aeso-queue.json');
  const atlasSites = loadAtlasSites(rootDir);

  const pNumToAtlas = new Map();
  for (const s of atlasSites) {
    for (const r of (s.evidence.regulatory_ids || [])) {
      if (r.authority === 'AESO' && /^AESO-(P\d+)$/i.test(r.id)) {
        pNumToAtlas.set(r.id.replace(/^AESO-/i, '').toUpperCase(), s.id);
      }
    }
  }

  const xlsxUrl = await discoverLatestXlsxUrl();
  const res = await fetch(xlsxUrl, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) throw new Error(`AESO XLSX download returned HTTP ${res.status}: ${xlsxUrl}`);
  const rows = parseXlsxTable(Buffer.from(await res.arrayBuffer()));

  const records = {};
  const untracked = [];

  for (const r of rows) {
    const projName = r['Project Name'] || '';
    const pMatch = projName.match(/\b(P\d{3,5})\b/i);
    if (!pMatch) continue;
    const pNum = pMatch[1].toUpperCase();
    const mwType = r['MW Type'] || '';
    const isTracked = pNumToAtlas.has(pNum);
    const isDataLoad = /data\s*load/i.test(mwType);
    if (!isTracked && !isDataLoad && !NAME_RE.test(projName)) continue;

    const key = `AESO-${pNum}`;
    const rec = {
      key,
      p_number: pNum,
      atlas_site_id: pNumToAtlas.get(pNum) || null,
      status: r['Status'] || '',
      name: projName,
      planning_area: r['Planning Area'] || '',
      cluster: r['Cluster'] || '',
      project_type: r['Project Type'] || '',
      mw_type: mwType,
      stage: r['Stage'] || '',
      ca_modelled: r['CA Modelled'] || '',
      inclusion: r['Inclusion'] || '',
      applied_on: excelSerialToIso(r['Applied On']),
      total_sts_mw: sumMw(r['EN1 STS MW'], r['EN2 STS MW'], r['EN3 STS MW']),
      total_dts_mw: sumMw(r['EN1 DTS MW'], r['EN2 DTS MW'], r['EN3 DTS MW']),
      en1_isd: excelSerialToIso(r['EN1 ISD']),
      en2_isd: excelSerialToIso(r['EN2 ISD']),
      en3_isd: excelSerialToIso(r['EN3 ISD']),
      url: xlsxUrl
    };
    records[key] = rec;
    if (!isTracked && isDataLoad) untracked.push(rec);
  }

  const prev = loadSnapshot(snapshotPath);
  const diff = diffRecords(prev?.records || null, records, TRACKED_FIELDS);
  const payload = {
    watcher: 'aeso-queue',
    source_url: xlsxUrl,
    index_url: INDEX_URL,
    fetched_at: new Date().toISOString(),
    total_scanned: rows.length,
    matched_count: Object.keys(records).length,
    records
  };
  const hasChange = diff.isBaseline || diff.added.length > 0 || diff.changed.length > 0 || diff.removed.length > 0;
  if (write && hasChange) saveSnapshot(snapshotPath, payload);

  return {
    watcher: 'aeso-queue',
    label: 'AESO Connection Project List',
    source_url: xlsxUrl,
    status: 'ok',
    fetched_at: payload.fetched_at,
    total_scanned: rows.length,
    matched_count: payload.matched_count,
    untracked_candidates: untracked,
    diff
  };
}

module.exports = { run };
