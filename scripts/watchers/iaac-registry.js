/**
 * Deterministic Watcher #4: Impact Assessment Agency of Canada (IAAC) Registry
 * Source: https://iaac-aeic.gc.ca/050/evaluations/
 *
 * Monitors all tracked IAAC-* assessments for new milestone documents,
 * determinations, and posting dates, and scans the IAAC exploration feed
 * for newly posted data-centre / AI / compute assessments.
 */
const crypto = require('crypto');
const path = require('path');
const { USER_AGENT, decodeXmlEntities } = require('../lib/zip-xlsx');
const { loadSnapshot, saveSnapshot, diffRecords, loadAtlasSites } = require('../lib/diff');

const EXPLORE_URL = 'https://iaac-aeic.gc.ca/050/evaluations/exploration?culture=en-CA';
const KEYWORD_RE = /data\s*cent|centre\s+de\s+donn|artificial\s+intelligence|\bai\s+hub\b|hyperscale|compute|wonder\s+valley|mihta\s+askiy|sturgeon|spruce\s+lake/i;
const TRACKED_FIELDS = ['title', 'document_count', 'latest_doc_id', 'latest_date', 'milestone_hash'];

function extractProjectSummary(iaacId, html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeXmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : `IAAC-${iaacId}`;
  const docNums = [...new Set([...html.matchAll(/\/050\/evaluations\/document\/(\d+)/g)].map(m => Number(m[1])))].sort((a, b) => b - a);
  const dates = [...new Set(html.match(/20\d{2}-\d{2}-\d{2}/g) || [])].sort().reverse();

  // Hash stable main-content milestone text (stripping scripts, styles, tokens)
  const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  const cleanMain = (mainMatch ? mainMatch[1] : html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const milestoneHash = crypto.createHash('sha256').update(cleanMain).digest('hex').slice(0, 16);

  return {
    title,
    document_count: docNums.length,
    latest_doc_id: docNums[0] || null,
    latest_date: dates[0] || '',
    milestone_hash: milestoneHash
  };
}

async function run({ rootDir, write = false } = {}) {
  const snapshotPath = path.join(rootDir, 'data', 'watchers', 'iaac-registry.json');
  const atlasSites = loadAtlasSites(rootDir);

  const iaacToAtlas = new Map();
  for (const s of atlasSites) {
    for (const r of (s.evidence.regulatory_ids || [])) {
      if (r.authority === 'IAAC' && /^IAAC-(\d+)$/i.test(r.id)) {
        iaacToAtlas.set(r.id.replace(/^IAAC-/i, ''), s.id);
      }
    }
  }

  // 1. Scan IAAC exploration page for newly posted data-centre projects
  const discoveredIds = new Set(iaacToAtlas.keys());
  let scannedExplore = 0;
  try {
    const expRes = await fetch(EXPLORE_URL, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(20000)
    });
    if (expRes.ok) {
      const expHtml = await expRes.text();
      // Inspect anchor tags linking to /050/evaluations/proj/<id>
      for (const m of expHtml.matchAll(/<a[^>]+href="[^"]*\/050\/evaluations\/proj\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)) {
        scannedExplore++;
        const pid = m[1];
        const anchorText = decodeXmlEntities(m[2].replace(/<[^>]+>/g, ' ')).trim();
        if (KEYWORD_RE.test(anchorText)) discoveredIds.add(pid);
      }
    }
  } catch {
    // Continue checking all tracked IAAC IDs even if exploration listing hiccups
  }

  // 2. Fetch each tracked / discovered IAAC project page
  const records = {};
  const untracked = [];

  for (const pid of [...discoveredIds].sort()) {
    const url = `https://iaac-aeic.gc.ca/050/evaluations/proj/${pid}?culture=en-CA`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(20000)
      });
      if (!res.ok) continue;
      const html = await res.text();
      const summary = extractProjectSummary(pid, html);
      const key = `IAAC-${pid}`;
      const rec = {
        key,
        iaac_id: pid,
        atlas_site_id: iaacToAtlas.get(pid) || null,
        name: summary.title,
        ...summary,
        url
      };
      records[key] = rec;
      if (!iaacToAtlas.has(pid)) untracked.push(rec);
    } catch {
      // Skip individual transient fetch error
    }
  }

  if (Object.keys(records).length === 0) {
    throw new Error('IAAC registry fetch returned 0 project records (network unavailable or upstream error); refusing to overwrite baseline');
  }

  const prev = loadSnapshot(snapshotPath);
  const diff = diffRecords(prev?.records || null, records, TRACKED_FIELDS);
  const payload = {
    watcher: 'iaac-registry',
    source_url: EXPLORE_URL,
    fetched_at: new Date().toISOString(),
    total_scanned: scannedExplore + discoveredIds.size,
    matched_count: Object.keys(records).length,
    records
  };
  const hasChange = diff.isBaseline || diff.added.length > 0 || diff.changed.length > 0 || diff.removed.length > 0;
  if (write && hasChange) saveSnapshot(snapshotPath, payload);

  return {
    watcher: 'iaac-registry',
    label: 'IAAC Impact Assessment Registry',
    source_url: EXPLORE_URL,
    status: 'ok',
    fetched_at: payload.fetched_at,
    total_scanned: payload.total_scanned,
    matched_count: payload.matched_count,
    untracked_candidates: untracked,
    diff
  };
}

module.exports = { run };
