#!/usr/bin/env node
/**
 * Strict validator for the Canada AI Data Centre Living Registry (/data).
 * Checks schema compliance, referential integrity, coordinate bounds,
 * primary-filing tier truthfulness, deduplication guardrails, and staleness.
 *
 * Exits with code 0 on pass, code 1 on any error.
 */
const fs = require('fs');
const path = require('path');
const { computeAgeDays } = require('./staleness-audit');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SITES_DIR = path.join(DATA_DIR, 'sites');

const VALID_PROVINCES = new Set(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);
const VALID_STAGES = new Set(['Online', 'Construction', 'Planning & permits', 'Proposed']);
const VALID_SCOPES = new Set(['Dedicated AI', 'Mixed use', 'Watchlist', 'Research']);
const VALID_BASES = new Set(['IT', 'Facility', 'Power', 'System', 'Unspecified', 'Unknown']);
const VALID_PRECISIONS = new Set(['parcel', 'site', 'municipality', 'region', 'unmapped']);
const VALID_ROLES = new Set(['campus', 'phase', 'hosted_deployment', 'regional_cloud', 'unlocated_program', 'research_system']);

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

function validateRegistry({ quiet = false } = {}) {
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
    for (const entry of changelog) {
      if (!entry.id || !entry.date || !entry.title || !entry.summary) {
        err('changelog.json', `incomplete entry: ${JSON.stringify(entry)}`);
      }
      if (chIds.has(entry.id)) err('changelog.json', `duplicate changelog id "${entry.id}"`);
      chIds.add(entry.id);
      if (entry.site_id && !idMap.has(entry.site_id)) {
        err('changelog.json', `entry "${entry.id}" references unknown site_id "${entry.site_id}"`);
      }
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
  const res = validateRegistry();
  process.exit(res.ok ? 0 : 1);
}

module.exports = { validateRegistry, loadRegistry };
