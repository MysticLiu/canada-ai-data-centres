/**
 * Deterministic Watcher #3: IESO Connection Application Status (Ontario Grid Queue)
 * Source: https://www.ieso.ca/-/media/files/IESO/files/applicationstatusdata.json
 *
 * Diffs Ontario large-load System Impact Assessments directly at the source,
 * catching new data centre / AI / sovereign compute filings, MW revisions,
 * status changes, and target in-service quarters.
 */
const path = require('path');
const { USER_AGENT } = require('../lib/zip-xlsx');
const { loadSnapshot, saveSnapshot, diffRecords, loadAtlasSites } = require('../lib/diff');

const API_URL = 'https://www.ieso.ca/-/media/files/IESO/files/applicationstatusdata.json';
const PAGE_URL = 'https://www.ieso.ca/Sector-Participants/Connection-Process/Application-Status';
const DC_RE = /data\s*cent(?:re|er)|sovereign\s+(?:ai|data|compute)|hyperscale|colocation|buzz\s*(?:hpc|high\s*performance)|n49\s*digital|bell\s*ai|red\s*jar.*data|algoma\s+data\s*cent|qts\s*data|mikinak.*data|northvault|powerbank.*ai|yondr|cologix|estruxture|vantage|equinix|digital\s*realty|stack\s*infra/i;
const EXCLUDE_RE = /\b(steel|eaf|electric\s+arc|gold|mine|mining|smelter|pulp|paper|lumber|forestry|cement|refinery|pipeline|fertilizer|potash|battery\s+storage)\b/i;
const TRACKED_FIELDS = ['applicant', 'name', 'location', 'type', 'size_mw', 'proposed_isd', 'sia_status', 'committed'];

function stripHtml(s) {
  return String(s ?? '')
    .replace(/<br\s*\/?>/gi, ' · ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s*·\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function run({ rootDir, write = false } = {}) {
  const snapshotPath = path.join(rootDir, 'data', 'watchers', 'ieso-queue.json');
  const atlasSites = loadAtlasSites(rootDir);

  const iesoToAtlas = new Map();
  for (const s of atlasSites) {
    for (const r of (s.evidence.regulatory_ids || [])) {
      if (r.authority === 'IESO' && /^IESO-(.+)$/i.test(r.id)) {
        iesoToAtlas.set(r.id.replace(/^IESO-/i, ''), s.id);
      }
    }
  }

  const res = await fetch(API_URL, {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' },
    signal: AbortSignal.timeout(25000)
  });
  if (!res.ok) throw new Error(`IESO applicationstatusdata.json returned HTTP ${res.status}`);
  const rows = await res.json();

  const records = {};
  const untracked = [];

  for (const r of rows) {
    const fileId = stripHtml(r.CaaIdAndDate || String(r.CaaId || ''));
    if (!fileId) continue;
    const isTracked = iesoToAtlas.has(fileId);
    const haystack = [r.Applicant, r.Name, r.Location, r.Type].filter(Boolean).join(' ');
    const isLoad = /load/i.test(r.Type || '');
    const isDcMatch = DC_RE.test(haystack) && !EXCLUDE_RE.test(haystack);
    if (!isTracked && !(isDcMatch && (isLoad || /data\s*cent/i.test(haystack)))) continue;

    const key = `IESO-${fileId}`;
    const sizeClean = stripHtml(r.Size);
    const isdClean = stripHtml(r.ProposedInServiceDate);
    const rec = {
      key,
      ieso_id: fileId,
      caa_id: r.CaaId ?? null,
      atlas_site_id: iesoToAtlas.get(fileId) || null,
      applicant: stripHtml(r.Applicant),
      name: stripHtml(r.Name),
      location: stripHtml(r.Location),
      type: stripHtml(r.Type),
      size_mw: sizeClean,
      proposed_isd: isdClean,
      sia_status: stripHtml(r.SiaStatus),
      committed: stripHtml(r.Committed),
      url: PAGE_URL
    };
    records[key] = rec;
    if (!isTracked && /active|pending|complete/i.test(rec.sia_status) && /202[5-9]|203\d/.test(fileId + ' ' + isdClean)) {
      untracked.push(rec);
    }
  }

  const prev = loadSnapshot(snapshotPath);
  const diff = diffRecords(prev?.records || null, records, TRACKED_FIELDS);
  const payload = {
    watcher: 'ieso-queue',
    source_url: API_URL,
    page_url: PAGE_URL,
    fetched_at: new Date().toISOString(),
    total_scanned: rows.length,
    matched_count: Object.keys(records).length,
    records
  };
  const hasChange = diff.isBaseline || diff.added.length > 0 || diff.changed.length > 0 || diff.removed.length > 0;
  if (write && hasChange) saveSnapshot(snapshotPath, payload);

  return {
    watcher: 'ieso-queue',
    label: 'IESO Connection Application Status',
    source_url: PAGE_URL,
    status: 'ok',
    fetched_at: payload.fetched_at,
    total_scanned: rows.length,
    matched_count: payload.matched_count,
    untracked_candidates: untracked,
    diff
  };
}

module.exports = { run };
