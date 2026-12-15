#!/usr/bin/env node
/**
 * Unified Deterministic Watcher Orchestrator
 *
 * Runs any or all of the 6 public-source deterministic watchers:
 *   - amp      : Alberta Major Projects GeoJSON API
 *   - aeso     : AESO Connection Project List (monthly XLSX)
 *   - ieso     : IESO Connection Application Status (JSON queue)
 *   - iaac     : IAAC Federal Impact Assessment Registry
 *   - lobbying : Federal (OCL) & Provincial (BC ORL / QC) Lobbying Open Data
 *   - links    : All 376+ Source URLs Link-Rot + Municipal/Gov Page-Hash Monitor
 *
 * Flags:
 *   --only=amp,aeso,ieso,iaac,lobbying   Run selected watchers (default: amp,aeso,ieso,iaac,lobbying)
 *   --all                                Run all 6 including full link-and-page monitor
 *   --write                              Save updated baseline snapshots under data/watchers/
 *   --open-issues                        Open/update deduplicated GitHub Issues on detected diffs (requires GITHUB_TOKEN)
 *   --ocl-zip=<path>                     Optional local Federal OCL registrations ZIP drop-in
 *   --qc-csv=<path>                      Optional local Québec Carrefour Lobby CSV drop-in
 */
const fs = require('fs');
const path = require('path');
const { upsertIssue } = require('../lib/github');

const ROOT = path.resolve(__dirname, '..', '..');

const WATCHER_IDS = {
  amp: 'alberta-major-projects',
  aeso: 'aeso-queue',
  ieso: 'ieso-queue',
  iaac: 'iaac-registry',
  lobbying: 'lobbying-registries',
  links: 'link-and-page-monitor'
};

const WATCHERS = {
  amp: require('./alberta-major-projects'),
  aeso: require('./aeso-queue'),
  ieso: require('./ieso-queue'),
  iaac: require('./iaac-registry'),
  lobbying: require('./lobbying-registries'),
  links: require('./link-and-page-monitor')
};

function parseArgs(argv) {
  const opts = {
    selected: ['amp', 'aeso', 'ieso', 'iaac', 'lobbying'],
    write: false,
    openIssues: false,
    oclZipPath: null,
    qcCsvPath: null
  };
  for (const a of argv) {
    if (a === '--all') opts.selected = Object.keys(WATCHERS);
    else if (a === '--write') opts.write = true;
    else if (a === '--open-issues') opts.openIssues = true;
    else if (a.startsWith('--only=')) {
      opts.selected = a.slice(7).split(',').map(s => s.trim()).filter(s => WATCHERS[s]);
    } else if (a.startsWith('--ocl-zip=')) opts.oclZipPath = a.slice(10);
    else if (a.startsWith('--qc-csv=')) opts.qcCsvPath = a.slice(9);
  }
  return opts;
}

function formatWatcherIssueBody(r) {
  const lines = [
    `### ${r.label} — Automated Diff Report`,
    `- **Run timestamp:** \`${r.fetched_at}\``,
    `- **Primary source:** ${r.source_url}`,
    `- **Records scanned:** ${r.total_scanned} · **Matched:** ${r.matched_count}`,
    ''
  ];

  if (r.diff.added.length) {
    lines.push(`#### Newly Added Entries (${r.diff.added.length})`);
    for (const item of r.diff.added.slice(0, 30)) {
      const rec = item.record;
      const meta = [rec.stage, rec.size_mw || (rec.total_dts_mw ? `${rec.total_dts_mw} MW DTS` : ''), rec.proposed_isd || rec.en1_isd || rec.schedule_start, rec.location || rec.planning_area || rec.municipalities].filter(Boolean).join(' · ');
      lines.push(`- [ ] **\`${item.key}\`** — ${rec.name}${meta ? ` (${meta})` : ''} · [Source](${rec.url || r.source_url})`);
    }
    lines.push('');
  }

  if (r.diff.changed.length) {
    lines.push(`#### Modified Entries (${r.diff.changed.length})`);
    for (const item of r.diff.changed.slice(0, 30)) {
      const deltaStr = item.deltas.map(d => `\`${d.field}\`: \`${d.before ?? '—'}\` → \`${d.after ?? '—'}\``).join('; ');
      const atlasTag = item.record?.atlas_site_id ? ` *(Atlas: \`${item.record.atlas_site_id}\`)*` : '';
      lines.push(`- [ ] **\`${item.key}\`** ${item.name}${atlasTag} — ${deltaStr}`);
    }
    lines.push('');
  }

  if (r.diff.removed.length) {
    lines.push(`#### Removed / Dropped Entries (${r.diff.removed.length})`);
    for (const item of r.diff.removed.slice(0, 20)) {
      lines.push(`- [ ] **\`${item.key}\`** — ${item.record.name || item.key}`);
    }
    lines.push('');
  }

  if (r.broken_links && r.broken_links.length) {
    lines.push(`#### Broken / Unreachable Source URLs (${r.broken_links.length})`);
    for (const b of r.broken_links.slice(0, 40)) {
      lines.push(`- [ ] \`[${b.status}]\` **T${b.tier}** — ${b.sites.join(', ')} → ${b.url}`);
    }
    lines.push('');
  }

  if (r.untracked_candidates && r.untracked_candidates.length && r.watcher !== 'lobbying-registries') {
    lines.push(`<details><summary>Untracked government filings not yet linked in data/sites/ (${r.untracked_candidates.length})</summary>\n`);
    for (const u of r.untracked_candidates.slice(0, 25)) {
      const info = [u.stage || u.sia_status, u.size_mw || (u.total_dts_mw ? `${u.total_dts_mw} MW DTS` : '') || (u.cost_cad_m ? `C$${u.cost_cad_m}M` : ''), u.proposed_isd || u.en1_isd || u.schedule_start, u.location || u.planning_area || u.municipalities].filter(Boolean).join(' · ');
      lines.push(`- \`${u.key}\` **${u.name}** (${info}) — [Filing](${u.url})`);
    }
    lines.push('\n</details>\n');
  }

  lines.push('---', '*Generated automatically by `scripts/watchers/run-watchers.js`. Verify primary filings before editing `data/sites/*.json` and running `node scripts/build.js`.*');
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const results = [];
  const reportLines = [`# Living Registry Watcher Run (${new Date().toISOString().slice(0, 10)})`, ''];

  for (const key of opts.selected) {
    const start = Date.now();
    try {
      const res = await WATCHERS[key].run({
        rootDir: ROOT,
        write: opts.write,
        oclZipPath: opts.oclZipPath,
        qcCsvPath: opts.qcCsvPath
      });
      const sec = ((Date.now() - start) / 1000).toFixed(1);
      results.push(res);

      const d = res.diff;
      const summary = `${res.label}: scanned=${res.total_scanned}, matched=${res.matched_count}, ` +
        (d.isBaseline ? 'BASELINE CREATED' : `added=${d.added.length}, changed=${d.changed.length}, removed=${d.removed.length}`) +
        (res.broken_links ? `, broken_links=${res.broken_links.length}` : '') +
        (res.untracked_candidates?.length ? `, untracked=${res.untracked_candidates.length}` : '') +
        ` (${sec}s)`;
      console.log('✓ ' + summary);
      reportLines.push(`- **${res.label}**: ${summary}`);

      const hasActionableDiff =
        (!d.isBaseline && (d.added.length > 0 || d.changed.length > 0 || d.removed.length > 0)) ||
        (res.broken_links && res.broken_links.length > 0);

      if (opts.openIssues && hasActionableDiff) {
        const labels = res.watcher === 'link-and-page-monitor'
          ? ['watcher-alert', 'link-rot', 'needs-verification']
          : ['watcher-alert', 'needs-verification'];
        const issue = await upsertIssue({
          title: `[Watcher] ${res.label} updates (${new Date().toISOString().slice(0, 10)})`,
          body: formatWatcherIssueBody(res),
          labels,
          dedupeKey: `watcher-${res.watcher}`
        });
        console.log(`  → GitHub Issue ${issue.action}: #${issue.number} (${issue.url})`);
      }
    } catch (err) {
      console.error(`✗ Watcher "${key}" failed: ${err.message}`);
      results.push({ watcher: WATCHER_IDS[key] || key, status: 'error', error: err.message });
      reportLines.push(`- **${WATCHER_IDS[key] || key}**: ERROR — ${err.message}`);
    }
  }

  const hasAnySnapshotChange = results.some(r =>
    r.diff && (r.diff.isBaseline || r.diff.added.length > 0 || r.diff.changed.length > 0 || r.diff.removed.length > 0)
  );
  if (opts.write && hasAnySnapshotChange) {
    const outDir = path.join(ROOT, 'data', 'watchers');
    fs.mkdirSync(outDir, { recursive: true });
    const summaryPath = path.join(outDir, 'last-run.json');
    let prevMap = {};
    if (fs.existsSync(summaryPath)) {
      try {
        const old = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
        for (const w of (old.watchers || [])) prevMap[w.watcher] = w;
      } catch {}
    }
    for (const r of results) {
      prevMap[r.watcher] = {
        watcher: r.watcher,
        label: r.label,
        status: r.status,
        ran_at: r.fetched_at || new Date().toISOString(),
        total_scanned: r.total_scanned,
        matched_count: r.matched_count,
        untracked_count: r.untracked_candidates?.length || 0,
        broken_links_count: r.broken_links?.length || 0,
        diff_counts: r.diff ? {
          isBaseline: r.diff.isBaseline,
          added: r.diff.added.length,
          changed: r.diff.changed.length,
          removed: r.diff.removed.length
        } : null,
        sources_status: r.sources_status || undefined,
        error: r.error || undefined
      };
    }
    fs.writeFileSync(summaryPath, JSON.stringify({
      ran_at: new Date().toISOString(),
      watchers: Object.values(prevMap)
    }, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(outDir, 'last-run-report.md'), reportLines.join('\n') + '\n', 'utf8');
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
