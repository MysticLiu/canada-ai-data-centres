/**
 * Deterministic Watcher #6: Link-Rot & Page-Change Content-Hash Monitor
 *
 * 1. Checks HTTP health across all 376+ source URLs in data/sites/*.json (flags 404, 410, 5xx, timeouts).
 * 2. Computes normalized text SHA-256 hashes on municipal, regulatory, and project status pages
 *    and diffs them against data/watchers/page-hashes.json so updated municipal filings surface automatically.
 */
const crypto = require('crypto');
const path = require('path');
const { USER_AGENT } = require('../lib/zip-xlsx');
const { loadSnapshot, saveSnapshot, loadAtlasSites } = require('../lib/diff');

const CONCURRENCY = 8;
const TIMEOUT_MS = 12000;

// Watch content hashes on Tier 1 municipal/regulatory pages and key developer construction blogs
const PAGE_WATCH_HOST_RE = /iaac-aeic\.gc\.ca|auc\.ab\.ca|ieso\.ca|regie-energie\.qc\.ca|gnb\.ca|yourparkland\.ca|thecityofchestermere\.ca|engaged\.edmonton\.ca|mdgreenview\.ab\.ca|olds\.ca|kamloops\.ca|oakville\.ca|vaughan\.ca|secure\.toronto\.ca|local\.microsoft\.com|everwinddc\.com|tnsiinc\.com|beacondatacenters\.com|stratgrid\.ca|pallisergrid\.com|malachite-one\.com|borealtechnologyhub\.com/i;

function normalizePageText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    // Strip volatile tokens like CSRF hashes, timestamps, or cache-buster numbers
    .replace(/\b[0-9a-f]{24,}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function inspectUrl(item) {
  const shouldHash = item.shouldHash;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let res = await fetch(item.url, {
      method: shouldHash ? 'GET' : 'HEAD',
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html,application/xhtml+xml,*/*' }
    });
    if (!shouldHash && (res.status === 405 || res.status === 403 || res.status === 501)) {
      res = await fetch(item.url, {
        method: 'GET',
        redirect: 'follow',
        signal: ctrl.signal,
        headers: { 'User-Agent': USER_AGENT }
      });
    }

    const ok = res.ok || res.status === 403 || res.status === 429;
    let hash = null;
    let textLen = 0;
    if (shouldHash && res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('text/plain') || ct.includes('json')) {
        const body = await res.text();
        const norm = normalizePageText(body);
        textLen = norm.length;
        if (norm.length >= 120) {
          hash = crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16);
        }
      }
    }
    return { ...item, ok, status: res.status, hash, textLen };
  } catch (err) {
    return { ...item, ok: false, status: err.name === 'AbortError' ? 'TIMEOUT' : err.message, hash: null, textLen: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function run({ rootDir, write = false } = {}) {
  const snapshotPath = path.join(rootDir, 'data', 'watchers', 'page-hashes.json');
  const atlasSites = loadAtlasSites(rootDir);

  // Deduplicate URLs while tracking which sites reference each URL
  const urlMap = new Map();
  for (const s of atlasSites) {
    for (const src of s.evidence.sources) {
      const cleanUrl = src.url.split('#')[0];
      if (!urlMap.has(cleanUrl)) {
        let host = '';
        try { host = new URL(cleanUrl).hostname; } catch {}
        urlMap.set(cleanUrl, {
          url: cleanUrl,
          tier: src.tier,
          kind: src.kind,
          shouldHash: PAGE_WATCH_HOST_RE.test(host) && !/\.pdf$/i.test(cleanUrl),
          sites: []
        });
      }
      urlMap.get(cleanUrl).sites.push({ id: s.id, name: s.name, title: src.title });
    }
  }

  const tasks = [...urlMap.values()];
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const item = tasks[idx++];
      results.push(await inspectUrl(item));
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const broken = results
    .filter(r => !r.ok)
    .map(r => ({
      url: r.url,
      status: r.status,
      tier: r.tier,
      sites: r.sites.map(s => `${s.id} (${s.name})`)
    }));

  const prev = loadSnapshot(snapshotPath);
  const prevHashes = prev?.hashes || null;
  const nextHashes = {};
  const pageChanges = [];

  for (const r of results) {
    if (!r.hash) continue;
    nextHashes[r.url] = {
      hash: r.hash,
      text_len: r.textLen,
      sites: r.sites.map(s => s.id)
    };
    if (prevHashes && prevHashes[r.url] && prevHashes[r.url].hash !== r.hash) {
      pageChanges.push({
        key: r.url,
        name: r.sites.map(s => `${s.id} (${s.name})`).join(', '),
        url: r.url,
        deltas: [{ field: 'content_sha256', before: prevHashes[r.url].hash, after: r.hash }]
      });
    }
  }

  if (Object.keys(nextHashes).length === 0 && broken.length === tasks.length) {
    throw new Error('All URL checks failed (network unavailable); refusing to overwrite page-hashes baseline');
  }

  const payload = {
    watcher: 'link-and-page-monitor',
    fetched_at: new Date().toISOString(),
    total_unique_urls: tasks.length,
    broken_count: broken.length,
    hashed_pages_count: Object.keys(nextHashes).length,
    hashes: nextHashes
  };
  const hasChange = !prevHashes || pageChanges.length > 0 || Object.keys(nextHashes).length !== Object.keys(prevHashes).length || broken.length !== prev?.broken_count;
  if (write && hasChange) saveSnapshot(snapshotPath, payload);

  return {
    watcher: 'link-and-page-monitor',
    label: 'Source Link-Rot & Page-Change Monitor',
    source_url: 'data/sites/*.json',
    status: 'ok',
    fetched_at: payload.fetched_at,
    total_scanned: tasks.length,
    matched_count: Object.keys(nextHashes).length,
    broken_links: broken,
    untracked_candidates: [],
    diff: {
      isBaseline: !prevHashes,
      added: [],
      removed: [],
      changed: pageChanges
    }
  };
}

module.exports = { run };
