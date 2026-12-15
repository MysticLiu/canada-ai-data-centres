/**
 * Deterministic Watcher #1: Alberta Major Projects Registry
 * Source: https://majorprojects.alberta.ca/api/MajorProjects (Official GeoJSON API)
 *
 * Catches new data centre / AI / compute proposals, cost changes (C$M),
 * stage transitions, and schedule revisions.
 */
const path = require('path');
const { USER_AGENT } = require('../lib/zip-xlsx');
const { loadSnapshot, saveSnapshot, diffRecords, loadAtlasSites } = require('../lib/diff');

const API_URL = 'https://majorprojects.alberta.ca/api/MajorProjects';
const KEYWORD_RE = /data\s*cent|ai\s+hub|artificial\s+intelligence|hyperscale|compute\s+facilit|token\s+factory|cloud\s+campus|supercomput|gpu\s+cluster|\bdata\s+district\b/i;
const TRACKED_FIELDS = ['name', 'stage', 'stage_detail', 'status', 'cost_cad_m', 'power_mw', 'schedule_start', 'schedule_end', 'developer', 'municipalities'];

async function run({ rootDir, write = false } = {}) {
  const snapshotPath = path.join(rootDir, 'data', 'watchers', 'alberta-major-projects.json');
  const atlasSites = loadAtlasSites(rootDir);

  // Build map of AMP-<id> -> atlas site id
  const ampToAtlas = new Map();
  for (const s of atlasSites) {
    for (const r of (s.evidence.regulatory_ids || [])) {
      if (r.authority === 'Alberta Major Projects' && /^AMP-(\d+)$/.test(r.id)) {
        ampToAtlas.set(r.id.replace('AMP-', ''), s.id);
      }
    }
  }

  const res = await fetch(API_URL, {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' },
    signal: AbortSignal.timeout(25000)
  });
  if (!res.ok) throw new Error(`Alberta Major Projects API returned HTTP ${res.status}`);
  const features = await res.json();

  const records = {};
  const untracked = [];

  for (const f of features) {
    const p = f.properties || {};
    const idStr = String(p.id || '');
    if (!idStr) continue;
    const isTracked = ampToAtlas.has(idStr);
    const haystack = [p.name, p.developer, p.type, p.sector].filter(Boolean).join(' ');
    if (!isTracked && !KEYWORD_RE.test(haystack)) continue;

    const key = `AMP-${idStr}`;
    const url = `https://majorprojects.alberta.ca/details/${p.friendlyName || 'project'}/${idStr}`;
    const rec = {
      key,
      amp_id: idStr,
      atlas_site_id: ampToAtlas.get(idStr) || null,
      name: p.name || '',
      stage: p.stage || '',
      stage_detail: p.StageWithSubStage || p.stage || '',
      status: p.status || '',
      cost_cad_m: p.cost ?? null,
      power_mw: p.PowerGenerationCapacityinMW ?? null,
      schedule_start: p.schedule || '',
      schedule_end: p.scheduleEnd || '',
      developer: p.developer || '',
      municipalities: Array.isArray(p.municipalities) ? p.municipalities.join(', ') : '',
      coords: Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : null,
      url
    };
    records[key] = rec;
    if (!isTracked) untracked.push(rec);
  }

  const prev = loadSnapshot(snapshotPath);
  const diff = diffRecords(prev?.records || null, records, TRACKED_FIELDS);
  const payload = {
    watcher: 'alberta-major-projects',
    source_url: API_URL,
    fetched_at: new Date().toISOString(),
    total_scanned: features.length,
    matched_count: Object.keys(records).length,
    records
  };
  const hasChange = diff.isBaseline || diff.added.length > 0 || diff.changed.length > 0 || diff.removed.length > 0;
  if (write && hasChange) saveSnapshot(snapshotPath, payload);

  return {
    watcher: 'alberta-major-projects',
    label: 'Alberta Major Projects Registry',
    source_url: API_URL,
    status: 'ok',
    fetched_at: payload.fetched_at,
    total_scanned: features.length,
    matched_count: payload.matched_count,
    untracked_candidates: untracked,
    diff
  };
}

module.exports = { run };
