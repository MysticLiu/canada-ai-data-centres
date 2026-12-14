#!/usr/bin/env node
/**
 * Link-rot and staleness monitor for all source URLs in data/sites/*.json.
 * Intended to run weekly via GitHub Actions or locally on demand.
 */
const fs = require('fs');
const path = require('path');

const SITES_DIR = path.resolve(__dirname, '..', 'data', 'sites');
const CONCURRENCY = 8;
const TIMEOUT_MS = 12000;

async function probeUrl(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let res = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'Canada-AI-Data-Centres-Registry-Audit/2.0' } });
    if (res.status === 405 || res.status === 403) {
      res = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'Canada-AI-Data-Centres-Registry-Audit/2.0' } });
    }
    return { ok: res.ok || res.status === 403 || res.status === 429, status: res.status };
  } catch (err) {
    return { ok: false, status: err.name === 'AbortError' ? 'TIMEOUT' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const files = fs.readdirSync(SITES_DIR).filter(f => f.endsWith('.json')).sort();
  const tasks = [];
  const stale = [];
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);
  const cutoffYm = cutoff.toISOString().slice(0, 7);

  for (const f of files) {
    const s = JSON.parse(fs.readFileSync(path.join(SITES_DIR, f), 'utf8'));
    if ((s.stage === 'Construction' || s.stage === 'Planning & permits') && s.evidence.review_month < cutoffYm) {
      stale.push({ id: s.id, name: s.name, stage: s.stage, review_month: s.evidence.review_month });
    }
    for (const src of s.evidence.sources) {
      tasks.push({ siteId: s.id, siteName: s.name, title: src.title, url: src.url, tier: src.tier });
    }
  }

  const broken = [];
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const item = tasks[idx++];
      const res = await probeUrl(item.url);
      if (!res.ok) broken.push({ ...item, status: res.status });
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  console.log(`Checked ${tasks.length} source URLs across ${files.length} sites.`);
  console.log(`Broken / unreachable URLs: ${broken.length}`);
  broken.forEach(b => console.log(`  [${b.status}] ${b.siteId} (${b.siteName}) · T${b.tier} · ${b.title} -> ${b.url}`));
  console.log(`\nActive sites due for re-verification (< ${cutoffYm}): ${stale.length}`);
  stale.forEach(s => console.log(`  [${s.review_month}] ${s.id} (${s.name}) · ${s.stage}`));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
