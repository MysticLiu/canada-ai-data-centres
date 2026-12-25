#!/usr/bin/env node
/**
 * Strict validator for the Canada AI Data Centre Living Registry (/data).
 * Checks schema compliance, referential integrity, coordinate bounds,
 * primary-filing tier truthfulness, deduplication guardrails, and staleness,
 * plus the record conventions the dashboard relies on (default-view and map
 * flags, the recommended-registry rule, economics fallback labels), changelog
 * order, and government-queue links and lead decisions (data/watchers/).
 *
 * Exits with code 0 on pass, code 1 on any error.
 */
const fs = require('fs');
const path = require('path');
const { computeAgeDays } = require('./staleness-audit');
const { computeScenarioForRow } = require('./lib/economics');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SITES_DIR = path.join(DATA_DIR, 'sites');
const WATCHERS_DIR = path.join(DATA_DIR, 'watchers');
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const VALID_PROVINCES = new Set(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);
const VALID_STAGES = new Set(['Online', 'Construction', 'Planning & permits', 'Proposed']);
const VALID_SCOPES = new Set(['Dedicated AI', 'Mixed use', 'Watchlist', 'Research']);
const VALID_BASES = new Set(['IT', 'Facility', 'Power', 'System', 'Unspecified', 'Unknown']);
const VALID_PRECISIONS = new Set(['parcel', 'site', 'municipality', 'region', 'unmapped']);
const VALID_ROLES = new Set(['campus', 'phase', 'hosted_deployment', 'regional_cloud', 'unlocated_program', 'research_system']);
// Decisions on government-queue entries that are not linked to a site (data/watchers/decisions.json)
const VALID_DECISIONS = new Set(['radar-only', 'possible-match', 'not-ai', 'not-a-site', 'excluded']);
const VALID_CHECK_RESULTS = new Set(['no-change', 'updated']);
const VALID_QUEUE_RESULTS = new Set(['applied', 'no-change', 'not-relevant', 'duplicate']);
// Watcher snapshots, and the regulatory-ID prefix each one is keyed by
const WATCHER_SNAPSHOTS = [
  { label: 'AESO', file: 'aeso-queue.json', prefix: 'AESO-' },
  { label: 'IESO', file: 'ieso-queue.json', prefix: 'IESO-' },
  { label: 'Alberta Major Projects', file: 'alberta-major-projects.json', prefix: 'AMP-' },
  { label: 'IAAC', file: 'iaac-registry.json', prefix: null },
  { label: 'Lobbying', file: 'lobbying-registries.json', prefix: null }
];

function loadRegistry() {
  const meta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'meta.json'), 'utf8'));
  const changelog = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'changelog.json'), 'utf8'));
  const files = fs.readdirSync(SITES_DIR).filter(f => f.endsWith('.json')).sort();
  const sites = files.map(f => {
    const full = path.join(SITES_DIR, f);
    const data = JSON.parse(fs.readFileSync(full, 'utf8'));
    return { file: f, data };
  });
  return { meta, changelog, sites };
}

function validateRegistry({ quiet = false, checkReadme = false } = {}) {
  const errors = [];
  const warnings = [];
  const err = (ctx, msg) => errors.push(`[ERROR] ${ctx}: ${msg}`);
  const warn = (ctx, msg) => warnings.push(`[WARN]  ${ctx}: ${msg}`);

  const { meta, changelog, sites } = loadRegistry();

  // 1. Validate meta.json
  if (!meta.snapshot_date || !/^\d{4}-\d{2}-\d{2}$/.test(meta.snapshot_date)) {
    err('meta.json', 'snapshot_date must be YYYY-MM-DD');
  }
  if (!meta.fx || typeof meta.fx.cad_per_usd !== 'number' || meta.fx.cad_per_usd <= 0) {
    err('meta.json', 'fx.cad_per_usd must be a positive number');
  }
  if (!meta.benchmarks || typeof meta.benchmarks.pue !== 'number') {
    err('meta.json', 'benchmarks.pue is required');
  }

  // 2. Validate every site file
  const idMap = new Map();
  for (const { file, data: s } of sites) {
    const expectedId = file.replace(/\.json$/, '');
    if (s.id !== expectedId) err(file, `id "${s.id}" does not match filename "${expectedId}"`);
    if (idMap.has(s.id)) err(file, `duplicate id "${s.id}"`);
    idMap.set(s.id, s);

    if (!s.name || typeof s.name !== 'string') err(s.id, 'name is required');
    if (!VALID_STAGES.has(s.stage)) err(s.id, `invalid stage "${s.stage}"`);
    if (!s.scope || !VALID_SCOPES.has(s.scope.category)) err(s.id, `invalid scope.category "${s.scope?.category}"`);

    // Location & coordinate precision checks
    const loc = s.location || {};
    if (!VALID_PROVINCES.has(loc.province)) err(s.id, `invalid province "${loc.province}"`);
    if (!VALID_PRECISIONS.has(loc.precision)) err(s.id, `invalid location.precision "${loc.precision}"`);
    const hasCoords = loc.lat !== null && loc.lon !== null;
    if (loc.precision === 'unmapped' && hasCoords) {
      err(s.id, 'precision is "unmapped" but lat/lon are present');
    }
    if (loc.precision !== 'unmapped' && !hasCoords) {
      err(s.id, `precision is "${loc.precision}" but lat/lon are missing`);
    }
    if (hasCoords) {
      if (typeof loc.lat !== 'number' || loc.lat < 41.5 || loc.lat > 83.5) {
        err(s.id, `latitude ${loc.lat} out of Canadian bounds [41.5, 83.5]`);
      }
      if (typeof loc.lon !== 'number' || loc.lon < -141.5 || loc.lon > -52.0) {
        err(s.id, `longitude ${loc.lon} out of Canadian bounds [-141.5, -52.0]`);
      }
    }

    // Capacity checks
    const cap = s.capacity || {};
    if (!VALID_BASES.has(cap.basis)) err(s.id, `invalid capacity.basis "${cap.basis}"`);
    if (cap.mw !== null && (typeof cap.mw !== 'number' || cap.mw <= 0)) {
      err(s.id, `capacity.mw must be null or positive number (got ${cap.mw})`);
    }
    if (cap.mw === null && cap.basis !== 'Unknown') {
      err(s.id, `capacity.mw is null but basis is "${cap.basis}" (expected "Unknown")`);
    }

    // Hierarchy & deduplication guardrails
    const h = s.hierarchy || {};
    if (!VALID_ROLES.has(h.record_role)) err(s.id, `invalid hierarchy.record_role "${h.record_role}"`);
    if (typeof h.rollup_eligible !== 'boolean') err(s.id, 'hierarchy.rollup_eligible must be boolean');
    if ((s.scope.hosted || s.scope.region_only || s.scope.non_site || s.scope.category === 'Research') && h.rollup_eligible) {
      err(s.id, 'hosted, region-only, non-site, or research record MUST have rollup_eligible: false to prevent double-counting');
    }
    if (h.parent_campus_id === s.id) err(s.id, 'parent_campus_id cannot reference itself');

    // Timeline checks
    const tl = s.timeline || {};
    if (tl.cod_year !== null && (typeof tl.cod_year !== 'number' || tl.cod_year < 2015 || tl.cod_year > 2040)) {
      err(s.id, `timeline.cod_year out of range: ${tl.cod_year}`);
    }

    // Evidence & Primary-Filing-First truth checks
    const ev = s.evidence || {};
    if (!Array.isArray(ev.sources) || ev.sources.length === 0) {
      err(s.id, 'must have at least 1 verifiable source URL');
    } else {
      let bestSourceTier = 4;
      for (const src of ev.sources) {
        if (!src.title || !src.url) err(s.id, 'source missing title or url');
        try {
          const parsed = new URL(src.url);
          if (!['http:', 'https:'].includes(parsed.protocol)) err(s.id, `non-http source URL: ${src.url}`);
        } catch {
          err(s.id, `malformed source URL: ${src.url}`);
        }
        if (![1, 2, 3, 4].includes(src.tier)) err(s.id, `invalid source tier ${src.tier}`);
        else bestSourceTier = Math.min(bestSourceTier, src.tier);
      }
      if (ev.verification_tier !== bestSourceTier) {
        err(s.id, `verification_tier (${ev.verification_tier}) must match highest verified source tier (${bestSourceTier})`);
      }
    }

    if (Array.isArray(ev.regulatory_ids)) {
      for (const rid of ev.regulatory_ids) {
        if (!rid.authority || !rid.id || !rid.url) {
          err(s.id, `regulatory_id entry incomplete: ${JSON.stringify(rid)}`);
        }
      }
    }

    // Status history
    if (!Array.isArray(s.status_history) || s.status_history.length === 0) {
      err(s.id, 'status_history must contain at least 1 entry');
    }

    // Record conventions the dashboard filters and economics depend on
    const scp = s.scope || {};
    if (typeof scp.watchlist === 'boolean' && scp.watchlist !== (scp.category === 'Watchlist')) {
      err(s.id, `scope.watchlist (${scp.watchlist}) must be true exactly when category is "Watchlist"`);
    }
    const expectDefault = scp.category !== 'Watchlist' && s.stage !== 'Proposed';
    if (scp.in_default_view !== expectDefault) {
      err(s.id, `scope.in_default_view must be ${expectDefault} (true unless Watchlist or Proposed)`);
    }
    const expectMapped = expectDefault && loc.precision !== 'unmapped'
      && (h.record_role === 'campus' || h.record_role === 'phase')
      && !scp.hosted && !scp.region_only && !scp.non_site && scp.category !== 'Research';
    if (scp.mapped_commercial_default !== expectMapped) {
      err(s.id, `scope.mapped_commercial_default must be ${expectMapped} (default view, mappable campus or phase, not hosted/region-only/non-site/Research)`);
    }
    if (Array.isArray(ev.sources) && ev.sources.length) {
      const tiers = ev.sources.map(src => src.tier).filter(t => [1, 2, 3, 4].includes(t));
      const best = tiers.length ? Math.min(...tiers) : 4;
      const registryBlank = ev.recommended_primary_registry === null || ev.recommended_primary_registry === undefined || ev.recommended_primary_registry === '';
      if (registryBlank !== (best <= 2)) {
        err(s.id, best <= 2
          ? `recommended_primary_registry must be null when the best source is Tier ${best}`
          : `recommended_primary_registry must name the province's default registry when the best source is Tier ${best}`);
      }
    }
    let scenario = null;
    try {
      scenario = computeScenarioForRow(s, meta);
    } catch (e) {
      err(s.id, `economics scenario could not be computed: ${e.message}`);
    }
    for (const [key, component] of [['rent', 'shell'], ['colocation', 'colo'], ['compute', 'gpu']]) {
      const label = s.economics?.[key]?.fallback_label;
      const hasScenario = !!scenario && scenario[component] !== null;
      if ((label === 'Scenario only') !== hasScenario) {
        err(s.id, `economics.${key}.fallback_label is "${label}" but the ${component} scenario ${hasScenario ? 'exists' : 'does not exist'} (use "Scenario only" exactly when it exists, otherwise "Undisclosed")`);
      }
    }

    // 60-day Staleness SLA warning for active Construction/Planning sites
    if (s.stage === 'Construction' || s.stage === 'Planning & permits') {
      const ageDays = computeAgeDays(s, new Date());
      if (ageDays > 60) {
        warn(s.id, `${s.name} (${s.stage}) last reviewed ${ev.review_month} (${ageDays}d ago — past 60-day SLA)`);
      }
    }
  }

  // 3. Cross-record referential integrity (parent_campus_id + cycle check)
  for (const [, s] of idMap) {
    const pid = s.hierarchy.parent_campus_id;
    if (pid !== null) {
      if (!idMap.has(pid)) {
        err(s.id, `parent_campus_id "${pid}" does not exist in data/sites/`);
      } else {
        // Cycle detection
        const visited = new Set([s.id]);
        let cur = pid;
        while (cur) {
          if (visited.has(cur)) {
            err(s.id, `parent_campus_id cycle detected involving "${cur}"`);
            break;
          }
          visited.add(cur);
          cur = idMap.get(cur)?.hierarchy?.parent_campus_id || null;
        }
      }
    }
  }

  // 4. Changelog referential integrity
  if (!Array.isArray(changelog) || changelog.length === 0) {
    err('changelog.json', 'must be a non-empty array');
  } else {
    const chIds = new Set();
    // One day of slack so an entry written late in the day in Canada never fails in UTC
    const latestAllowed = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    let previousDate = null;
    for (const entry of changelog) {
      if (!entry.id || !entry.date || !entry.title || !entry.summary) {
        err('changelog.json', `incomplete entry: ${JSON.stringify(entry)}`);
      }
      if (chIds.has(entry.id)) err('changelog.json', `duplicate changelog id "${entry.id}"`);
      chIds.add(entry.id);
      if (entry.site_id && !idMap.has(entry.site_id)) {
        err('changelog.json', `entry "${entry.id}" references unknown site_id "${entry.site_id}"`);
      }
      if (entry.date && !ISO_DATE.test(entry.date)) {
        err('changelog.json', `entry "${entry.id}" date must be YYYY-MM-DD (got "${entry.date}")`);
      } else if (entry.date) {
        if (entry.date > latestAllowed) err('changelog.json', `entry "${entry.id}" is dated in the future (${entry.date})`);
        if (previousDate && entry.date > previousDate) {
          err('changelog.json', `entries must be newest first: "${entry.id}" (${entry.date}) comes after an entry dated ${previousDate}`);
        }
        previousDate = entry.date;
      }
    }
  }

  // 5. Government-queue links, lead decisions and the rolling review log.
  // Snapshot findings are warnings because the watcher bots rewrite snapshots on their own schedule;
  // decisions.json and review-log.json are edited in pull requests, so their format errors are errors.
  const readWatcherJson = (name, { strict }) => {
    const p = path.join(WATCHERS_DIR, name);
    if (!fs.existsSync(p)) return null;
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) {
      (strict ? err : warn)(`data/watchers/${name}`, `is not valid JSON (${e.message})`);
      return null;
    }
  };
  const linkedIds = new Set();
  for (const [, s] of idMap) {
    for (const rid of (s.evidence?.regulatory_ids || [])) linkedIds.add(String(rid.id));
  }

  const decisions = readWatcherJson('decisions.json', { strict: true })?.decisions || {};
  for (const [key, d] of Object.entries(decisions)) {
    const ctx = 'data/watchers/decisions.json';
    if (!VALID_DECISIONS.has(d?.decision)) err(ctx, `${key}: decision must be one of ${[...VALID_DECISIONS].join(', ')} (got "${d?.decision}")`);
    if (!d?.reason) err(ctx, `${key}: reason is required`);
    if (!ISO_DATE.test(d?.decided || '')) err(ctx, `${key}: decided must be YYYY-MM-DD`);
    if (d?.site_id && !idMap.has(d.site_id)) err(ctx, `${key}: unknown site_id "${d.site_id}"`);
    if (d?.decision === 'possible-match' && !d?.site_id) err(ctx, `${key}: a possible-match needs the site_id it may match`);
    if (linkedIds.has(key)) warn(ctx, `${key} is now linked to a site, so its decision can be removed`);
  }

  for (const { label, file, prefix } of WATCHER_SNAPSHOTS) {
    const snap = readWatcherJson(file, { strict: false });
    if (!snap?.records) continue;
    const keys = new Set(Object.keys(snap.records));
    if (prefix) {
      for (const [, s] of idMap) {
        for (const rid of (s.evidence?.regulatory_ids || [])) {
          const id = String(rid.id);
          if (id.startsWith(prefix) && !keys.has(id)) {
            warn(s.id, `${id} is not in the latest ${label} snapshot (withdrawn, renamed or mistyped?)`);
          }
        }
      }
    }
    const open = [...keys].filter(k => !linkedIds.has(k) && !decisions[k]);
    if (open.length) {
      const shown = open.slice(0, 8).join(', ') + (open.length > 8 ? ', …' : '');
      warn('watchers', `${open.length} ${label} ${open.length === 1 ? 'entry is' : 'entries are'} neither linked to a site nor decided in data/watchers/decisions.json: ${shown}`);
    }
  }

  const reviewLog = readWatcherJson('review-log.json', { strict: true }) || {};
  for (const [siteId, c] of Object.entries(reviewLog.checks || {})) {
    const ctx = 'data/watchers/review-log.json';
    if (!idMap.has(siteId)) err(ctx, `unknown site id "${siteId}"`);
    if (!ISO_DATE.test(c?.date || '')) err(ctx, `${siteId}: date must be YYYY-MM-DD`);
    if (!VALID_CHECK_RESULTS.has(c?.result)) err(ctx, `${siteId}: result must be "no-change" or "updated"`);
  }
  for (const [itemId, o] of Object.entries(reviewLog.queue || {})) {
    const ctx = 'data/watchers/review-log.json (queue)';
    if (!ISO_DATE.test(o?.date || '')) err(ctx, `${itemId}: date must be YYYY-MM-DD`);
    if (!VALID_QUEUE_RESULTS.has(o?.result)) err(ctx, `${itemId}: result must be one of ${[...VALID_QUEUE_RESULTS].join(', ')}`);
    if (o?.site_id && !idMap.has(o.site_id)) err(ctx, `${itemId}: unknown site_id "${o.site_id}"`);
    if (o?.result === 'applied' && !o?.site_id) err(ctx, `${itemId}: an applied item needs the site_id it changed`);
  }

  // 6. The record count stated in README.md. Only the command line (and so CI) checks it,
  // so a stale README can never block the bots' builds.
  if (checkReadme) {
    const readmePath = path.join(ROOT, 'README.md');
    const stated = fs.existsSync(readmePath)
      ? fs.readFileSync(readmePath, 'utf8').match(/tracking (\d+) Canadian AI data centre/)
      : null;
    if (stated && Number(stated[1]) !== sites.length) {
      err('README.md', `says the registry tracks ${stated[1]} records, but data/sites has ${sites.length}: update the count`);
    }
  }

  if (!quiet) {
    console.log(`Validated ${sites.length} site files, meta.json, and ${changelog.length} changelog entries.`);
    if (warnings.length) {
      console.log(`\nStaleness / Audit Warnings (${warnings.length}):`);
      warnings.forEach(w => console.log('  ' + w));
    }
    if (errors.length) {
      console.error(`\nValidation FAILED with ${errors.length} error(s):`);
      errors.forEach(e => console.error('  ' + e));
    } else {
      console.log('Validation PASSED with 0 errors.');
    }
  }

  return { ok: errors.length === 0, errors, warnings, meta, changelog, sites: sites.map(x => x.data) };
}

if (require.main === module) {
  const res = validateRegistry({ checkReadme: true });
  process.exit(res.ok ? 0 : 1);
}

module.exports = { validateRegistry, loadRegistry };
