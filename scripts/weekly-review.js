#!/usr/bin/env node
/**
 * Helper for the weekly registry update (.claude/skills/weekly-registry-update/SKILL.md).
 *
 *   node scripts/weekly-review.js inputs [--queue=15] [--entries=30] [--due=10]
 *       This week's work list, in one compact printout:
 *       1. filings and news from the Tuesday scan whose outcome is not logged yet,
 *       2. government-queue entries that are neither linked to a site nor decided,
 *       3. the records most in need of a check (scripts/registry-index.js --due).
 *
 *   node scripts/weekly-review.js item <queue id or url> <applied|no-change|not-relevant|duplicate> "<note>" [--site=<id>]
 *   node scripts/weekly-review.js check <site id> <no-change|updated> "<note>"
 *   node scripts/weekly-review.js decide <entry key> <radar-only|possible-match|not-ai|not-a-site|excluded> "<reason>" [--site=<id>]
 *   node scripts/weekly-review.js undecide <entry key>
 *
 * The recording commands write data/watchers/review-log.json or data/watchers/decisions.json with
 * today's UTC date. scripts/validate.js checks both files.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SITES_DIR = path.join(ROOT, 'data', 'sites');
const watcherPath = name => path.join(ROOT, 'data', 'watchers', name);
const REVIEW_LOG = watcherPath('review-log.json');
const QUEUE = watcherPath('triage-queue.json');
const DECISIONS = watcherPath('decisions.json');

const ITEM_RESULTS = ['applied', 'no-change', 'not-relevant', 'duplicate'];
const CHECK_RESULTS = ['no-change', 'updated'];
const DECISION_TYPES = ['radar-only', 'possible-match', 'not-ai', 'not-a-site', 'excluded'];
const QUEUE_LOG_KEEP_DAYS = 150; // a little longer than the scan keeps logged items (120 days)
const SNAPSHOTS = [
  { label: 'AESO', file: 'aeso-queue.json', fields: ['name', 'status', 'planning_area', 'total_dts_mw', 'applied_on'] },
  { label: 'IESO', file: 'ieso-queue.json', fields: ['name', 'applicant', 'location', 'size_mw', 'proposed_isd'] },
  { label: 'Alberta Major Projects', file: 'alberta-major-projects.json', fields: ['name', 'developer', 'municipalities', 'stage', 'power_mw', 'cost_cad_m'] },
  { label: 'IAAC', file: 'iaac-registry.json', fields: ['name', 'latest_date'] },
  { label: 'Lobbying', file: 'lobbying-registries.json', fields: ['organization', 'subject_excerpt', 'status'] }
];

const today = new Date().toISOString().slice(0, 10);
const readJson = (p, fallback) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback);
const writeJson = (p, obj) => fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8');
const siteExists = id => /^[a-z]+\d+$/.test(id || '') && fs.existsSync(path.join(SITES_DIR, `${id}.json`));
const oneLine = (v, n = 90) => {
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};
const siteOrder = (a, b) => {
  const [, pa, na] = a.match(/^([a-z]+)(\d+)$/) || [a, a, 0];
  const [, pb, nb] = b.match(/^([a-z]+)(\d+)$/) || [b, b, 0];
  return pa < pb ? -1 : pa > pb ? 1 : Number(na) - Number(nb);
};

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = {};
  const pos = [];
  for (const a of argv) {
    const m = a.match(/^--([a-z]+)=(.*)$/s);
    if (m) opts[m[1]] = m[2];
    else pos.push(a);
  }
  return { opts, pos };
}

function loadReviewLog() {
  const log = readJson(REVIEW_LOG, {});
  return { _about: log._about || '', checks: log.checks || {}, queue: log.queue || {} };
}

function saveReviewLog(log) {
  const checks = Object.fromEntries(Object.keys(log.checks).sort(siteOrder).map(id => [id, log.checks[id]]));
  // Drop old outcomes for items the scan has already removed from the queue.
  const queued = new Set((readJson(QUEUE, { items: [] }).items || []).map(i => i.id));
  const cutoff = new Date(Date.now() - QUEUE_LOG_KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  const queue = Object.fromEntries(Object.entries(log.queue).filter(([id, o]) => queued.has(id) || (o.date || '') >= cutoff));
  writeJson(REVIEW_LOG, { _about: log._about, checks, queue });
}

function loadSites() {
  return fs.readdirSync(SITES_DIR)
    .filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(SITES_DIR, f), 'utf8')));
}

function inputs(opts) {
  const queueCap = Number(opts.queue || 15);
  const entryCap = Number(opts.entries || 30);
  const dueCap = Number(opts.due || 10);
  const log = loadReviewLog();

  // 1. Tuesday scan
  const q = readJson(QUEUE, { items: [] });
  const ageDays = q.updated_at ? Math.floor((Date.now() - Date.parse(q.updated_at)) / 86400000) : null;
  const scanNote = q.updated_at ? `last ran ${q.updated_at.slice(0, 10)} (${ageDays} days ago)` : 'has not run yet';
  const stale = ageDays === null || ageDays > 8 ? ' WARNING: older than a week, so say so in the summary' : '';
  const pending = (q.items || []).filter(i => !log.queue[i.id]);
  const canadaRank = i => (i.canada === false ? 1 : 0);
  pending.sort((a, b) => canadaRank(a) - canadaRank(b) || String(a.date).localeCompare(String(b.date)));
  console.log(`## 1. Filings and news from the Tuesday scan: the scan ${scanNote}.${stale}`);
  console.log(`${pending.length} item(s) with no logged outcome${pending.length > queueCap ? `; the first ${queueCap} (Canadian first, then oldest)` : ''}:`);
  for (const i of pending.slice(0, queueCap)) {
    const facts = [i.date, i.channel, oneLine(i.title, 140)];
    if (i.canada === false) facts.push('no Canadian place named');
    if (i.mw?.length) facts.push(i.mw.join(', '));
    console.log(`- id: ${i.id}`);
    console.log(`  ${facts.join(' | ')}`);
    if (!String(i.id).endsWith(i.url)) console.log(`  url: ${i.url}`);
    if (i.excerpt) console.log(`  excerpt: ${i.excerpt}`);
  }

  // 2. Government-queue entries
  const decisions = readJson(DECISIONS, { decisions: {} }).decisions || {};
  const linked = new Set();
  for (const s of loadSites()) {
    for (const r of s.evidence?.regulatory_ids || []) linked.add(String(r.id));
  }
  const open = [];
  const sources = new Map();
  for (const { label, file, fields } of SNAPSHOTS) {
    const snap = readJson(watcherPath(file), null);
    for (const [key, r] of Object.entries(snap?.records || {})) {
      if (linked.has(key) || decisions[key]) continue;
      const facts = fields.map(f => r[f]).filter(v => v !== null && v !== undefined && v !== '' && v !== 0).map(v => oneLine(v, 80));
      const shared = r.url && r.url === snap.source_url;
      if (shared) sources.set(label, r.url);
      open.push(`- ${key} (${label}) | ${facts.join(' | ')}${r.url && !shared ? ` | ${r.url}` : ''}`);
    }
  }
  console.log(`\n## 2. Government-queue entries neither linked to a site nor decided: ${open.length}${open.length > entryCap ? ` (the first ${entryCap})` : ''}`);
  for (const [label, url] of sources) console.log(`(${label} rows come from ${url})`);
  open.slice(0, entryCap).forEach(line => console.log(line));

  // 3. Records due a check
  console.log(`\n## 3. Records most in need of a check`);
  process.stdout.write(execFileSync(process.execPath, [path.join(__dirname, 'registry-index.js'), `--due=${dueCap}`], { encoding: 'utf8' }));
}

function recordItem([ref, result, note], opts) {
  if (!ITEM_RESULTS.includes(result)) fail(`result must be one of ${ITEM_RESULTS.join(', ')}`);
  if (!note) fail('a one-line note is required');
  const item = (readJson(QUEUE, { items: [] }).items || []).find(i => i.id === ref || i.url === ref);
  if (!item) fail(`no item in data/watchers/triage-queue.json has the id or url "${ref}"`);
  if (opts.site && !siteExists(opts.site)) fail(`unknown site id "${opts.site}"`);
  if (result === 'applied' && !opts.site) fail('an applied item needs --site=<id>');
  const log = loadReviewLog();
  log.queue[item.id] = { date: today, result, ...(opts.site ? { site_id: opts.site } : {}), note: oneLine(note, 300) };
  saveReviewLog(log);
  console.log(`Logged ${item.id}: ${result}.`);
}

function recordCheck([siteId, result, note]) {
  if (!siteExists(siteId)) fail(`unknown site id "${siteId}"`);
  if (!CHECK_RESULTS.includes(result)) fail(`result must be one of ${CHECK_RESULTS.join(', ')}`);
  if (!note) fail('a one-line note is required');
  const log = loadReviewLog();
  log.checks[siteId] = { date: today, result, note: oneLine(note, 300) };
  saveReviewLog(log);
  console.log(`Logged check of ${siteId}: ${result}.`);
}

function inSnapshots(key) {
  return SNAPSHOTS.some(({ file }) => Boolean(readJson(watcherPath(file), { records: {} }).records?.[key]));
}

function decide([key, decision, reason], opts) {
  if (!DECISION_TYPES.includes(decision)) fail(`decision must be one of ${DECISION_TYPES.join(', ')}`);
  if (!reason) fail('a reason is required');
  if (!inSnapshots(key)) fail(`"${key}" is not in any watcher snapshot in data/watchers/`);
  if (decision === 'possible-match' && !opts.site) fail('a possible-match needs --site=<id>');
  if (opts.site && !siteExists(opts.site)) fail(`unknown site id "${opts.site}"`);
  const doc = readJson(DECISIONS, { _about: '', decisions: {} });
  doc.decisions[key] = { decision, ...(opts.site ? { site_id: opts.site } : {}), reason: oneLine(reason, 300), decided: today };
  doc.decisions = Object.fromEntries(Object.keys(doc.decisions).sort().map(k => [k, doc.decisions[k]]));
  writeJson(DECISIONS, doc);
  console.log(`Recorded ${key}: ${decision}.`);
}

function undecide([key]) {
  const doc = readJson(DECISIONS, { _about: '', decisions: {} });
  if (!doc.decisions[key]) fail(`"${key}" has no decision`);
  delete doc.decisions[key];
  writeJson(DECISIONS, doc);
  console.log(`Removed the decision for ${key}.`);
}

const [command, ...rest] = process.argv.slice(2);
const { opts, pos } = parseArgs(rest);
const commands = { inputs: () => inputs(opts), item: () => recordItem(pos, opts), check: () => recordCheck(pos), decide: () => decide(pos, opts), undecide: () => undecide(pos) };
if (!commands[command]) fail(`unknown command "${command || ''}". Use one of: ${Object.keys(commands).join(', ')} (see the header of scripts/weekly-review.js).`);
commands[command]();
