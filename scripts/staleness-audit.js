#!/usr/bin/env node
/**
 * 60-Day Staleness SLA Engine & Monthly Verification Queue Generator
 *
 * Scans all `Construction` and `Planning & permits` records in data/sites/*.json
 * and flags every active project whose `review_month` or `last_verified` exceeds
 * 60 days from the reference date.
 *
 * Flags:
 *   --open-issue   Open/update the Monthly Verification Queue GitHub Issue (requires GITHUB_TOKEN)
 *   --days=60      Custom SLA threshold in days (default: 60)
 */
const path = require('path');
const { loadAtlasSites } = require('./lib/diff');
const { upsertIssue } = require('./lib/github');

const ROOT = path.resolve(__dirname, '..');
const ACTIVE_STAGES = new Set(['Construction', 'Planning & permits']);

function computeAgeDays(site, refDate) {
  // Use the older of last_verified vs end-of-review_month so a bulk snapshot date
  // cannot mask a site whose underlying source hasn't been reviewed in >60 days.
  const reviewMonth = site.evidence?.review_month;
  const lastVerified = site.evidence?.last_verified;
  let effectiveDate = null;

  if (reviewMonth && /^\d{4}-\d{2}$/.test(reviewMonth)) {
    const [y, m] = reviewMonth.split('-').map(Number);
    // Last day of review_month
    effectiveDate = new Date(Date.UTC(y, m, 0));
  }
  if (lastVerified && /^\d{4}-\d{2}-\d{2}$/.test(lastVerified)) {
    const lv = new Date(`${lastVerified}T00:00:00Z`);
    if (!effectiveDate || lv < effectiveDate) effectiveDate = lv;
  }
  if (!effectiveDate) return 999;
  return Math.max(0, Math.floor((refDate.getTime() - effectiveDate.getTime()) / 86400000));
}

function findStaleActiveSites(sites, slaDays = 60, refDate = new Date()) {
  const stale = [];
  for (const s of sites) {
    if (!ACTIVE_STAGES.has(s.stage)) continue;
    const ageDays = computeAgeDays(s, refDate);
    if (ageDays > slaDays) {
      stale.push({
        id: s.id,
        name: s.name,
        province: s.location.province,
        city: s.location.city,
        stage: s.stage,
        mw: s.capacity.mw,
        basis: s.capacity.basis,
        tier: s.evidence.verification_tier,
        review_month: s.evidence.review_month,
        last_verified: s.evidence.last_verified,
        age_days: ageDays,
        recommended_registry: s.evidence.recommended_primary_registry || 'Check primary regulatory filings listed on site card'
      });
    }
  }
  stale.sort((a, b) => b.age_days - a.age_days || (b.mw || 0) - (a.mw || 0));
  return stale;
}

function buildQueueIssueBody(stale, slaDays, refIso) {
  const ym = refIso.slice(0, 7);
  const lines = [
    `## Monthly Verification Queue (${ym}) — ${slaDays}-Day Staleness SLA`,
    '',
    `Every active **Construction** or **Planning & permits** record whose underlying source review or verification date exceeds **${slaDays} days** as of \`${refIso}\` is queued below for re-verification.`,
    '',
    `- **Total active sites due for review:** **${stale.length}**`,
    `- **Policy:** Confirm latest status against primary utility/municipal/securities filings, update \`data/sites/<id>.json\` (\`review_month\`, \`last_verified\`, \`status_history\`), and run \`node scripts/build.js\`.`,
    ''
  ];

  // Group by province
  const byProv = {};
  for (const s of stale) {
    byProv[s.province] = byProv[s.province] || [];
    byProv[s.province].push(s);
  }
  for (const prov of Object.keys(byProv).sort()) {
    lines.push(`### ${prov} (${byProv[prov].length})`);
    for (const s of byProv[prov]) {
      const cap = s.mw != null ? `${s.mw} MW ${s.basis}` : 'Unknown MW';
      const siteUrl = `https://mysticliu.github.io/canada-ai-data-centres/?site=${encodeURIComponent(s.id)}`;
      lines.push(`- [ ] **[\`${s.id}\` ${s.name}](${siteUrl})** · ${s.stage} · ${cap} · T${s.tier} · Reviewed \`${s.review_month}\` (**${s.age_days}d ago**)`);
      lines.push(`  - *Verify via:* ${s.recommended_registry}`);
    }
    lines.push('');
  }

  lines.push('---', '*Generated automatically on the 1st of each month by `scripts/staleness-audit.js`.*');
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const openIssue = args.includes('--open-issue');
  const daysArg = args.find(a => a.startsWith('--days='));
  const slaDays = daysArg ? Number(daysArg.slice(7)) : 60;
  const refDate = new Date();
  const refIso = refDate.toISOString().slice(0, 10);

  const sites = loadAtlasSites(ROOT);
  const stale = findStaleActiveSites(sites, slaDays, refDate);

  console.log(`60-Day Staleness SLA Audit (${refIso}, threshold=${slaDays}d): ${stale.length} active Construction/Planning site(s) due for re-verification.`);
  for (const s of stale) {
    console.log(`  [${s.age_days}d | ${s.review_month}] ${s.id.padEnd(10)} ${s.province} · ${s.stage.padEnd(18)} · ${s.name}`);
  }

  if (openIssue && stale.length > 0) {
    const ym = refIso.slice(0, 7);
    const issue = await upsertIssue({
      title: `[Verification Queue] ${ym} — ${stale.length} active sites past ${slaDays}-day SLA`,
      body: buildQueueIssueBody(stale, slaDays, refIso),
      labels: ['staleness-audit', 'needs-verification'],
      dedupeKey: `staleness-queue-${ym}`
    });
    console.log(`✓ Monthly Verification Queue Issue ${issue.action}: #${issue.number} (${issue.url})`);
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { computeAgeDays, findStaleActiveSites };
