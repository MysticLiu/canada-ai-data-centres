#!/usr/bin/env node
/**
 * Compact one-line-per-site view of the registry, for reading during updates
 * without opening every JSON file (roughly 8,000 tokens for the whole registry).
 *
 *   node scripts/registry-index.js            every record
 *   node scripts/registry-index.js --due=13   the 13 records most in need of a check
 *   node scripts/registry-index.js --ids=ab3,qc21
 *
 * "Evidence" is the date the staleness audit uses: the older of
 * evidence.last_verified and the end of evidence.review_month. "Touched" is the
 * later of that date and the site's latest check in data/watchers/review-log.json.
 * --due sorts by days left in each record's review window since it was last
 * touched (fewest first, so overdue records lead), then by oldest evidence.
 * Windows: 60 days for Construction and Planning & permits (the validator's
 * SLA), 90 for Proposed, 180 for Online.
 */
const fs = require('fs');
const path = require('path');
const { computeAgeDays } = require('./staleness-audit');

const ROOT = path.resolve(__dirname, '..');
const SITES_DIR = path.join(ROOT, 'data', 'sites');
const REVIEW_LOG = path.join(ROOT, 'data', 'watchers', 'review-log.json');
const WINDOW_DAYS = { Construction: 60, 'Planning & permits': 60, Proposed: 90, Online: 180 };

const args = process.argv.slice(2);
const arg = name => (args.find(a => a.startsWith(`--${name}=`)) || '').split('=')[1];
const dueCount = arg('due') ? Number(arg('due')) : null;
const idFilter = arg('ids') ? new Set(arg('ids').split(',').map(x => x.trim())) : null;

const checks = fs.existsSync(REVIEW_LOG) ? (JSON.parse(fs.readFileSync(REVIEW_LOG, 'utf8')).checks || {}) : {};
const today = new Date().toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const cut = (v, n) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

const rows = fs.readdirSync(SITES_DIR)
  .filter(f => f.endsWith('.json'))
  .map(f => JSON.parse(fs.readFileSync(path.join(SITES_DIR, f), 'utf8')))
  .map(s => {
    const verified = new Date(Date.now() - computeAgeDays(s, new Date()) * 86400000).toISOString().slice(0, 10);
    const checked = checks[s.id]?.date || '';
    const touched = checked > verified ? checked : verified;
    const windowDays = WINDOW_DAYS[s.stage] || 180;
    const tenant = s.ownership?.compute_provider_tenant;
    return {
      s,
      verified,
      checked,
      touched,
      windowDays,
      dueIn: windowDays - daysBetween(touched, today),
      who: [s.ownership?.landlord_developer, tenant && tenant !== 'Undisclosed' ? `tenant ${tenant}` : ''].filter(Boolean).join('; ')
    };
  });

let list = rows;
if (idFilter) list = list.filter(r => idFilter.has(r.s.id));
if (dueCount) {
  list = [...list]
    .sort((a, b) => a.dueIn - b.dueIn || a.verified.localeCompare(b.verified) || a.s.id.localeCompare(b.s.id))
    .slice(0, dueCount);
} else {
  const key = id => { const m = id.match(/^([a-z]+)(\d+)$/) || [id, id, 0]; return [m[1], Number(m[2])]; };
  list = [...list].sort((a, b) => {
    const [pa, na] = key(a.s.id), [pb, nb] = key(b.s.id);
    return pa < pb ? -1 : pa > pb ? 1 : na - nb;
  });
}

console.log('id | stage | scope | MW basis | where | name | developer; tenant | evidence | checked | due | queue IDs');
for (const r of list) {
  const s = r.s;
  const cap = s.capacity || {};
  const ids = (s.evidence?.regulatory_ids || []).map(x => x.id).join(',');
  const due = r.dueIn < 0 ? `overdue ${-r.dueIn}d` : `in ${r.dueIn}d`;
  console.log([
    s.id,
    s.stage,
    s.scope?.category,
    `${cap.mw ?? '?'} ${cap.basis || ''}`.trim(),
    `${s.location?.province || ''} ${cut(s.location?.city, 24)}`.trim(),
    cut(s.name, 48),
    cut(r.who, 40),
    r.verified,
    r.checked || '-',
    due,
    cut(ids, 40) || '-'
  ].join(' | '));
}
if (dueCount) console.log(`(${list.length} records, fewest days left in their review window first. Log each check with: node scripts/weekly-review.js check <id> <no-change|updated> "<note>")`);
