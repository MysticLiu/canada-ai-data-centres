#!/usr/bin/env node
/**
 * Fixture tests for the scenario economics in scripts/lib/economics.js.
 *
 * One case per branch of the formula, with round numbers, so a change to the
 * formulas or their guards fails CI instead of silently shifting the figures
 * on the dashboard and in dataset.csv.
 *
 * Run: node scripts/test-economics.js
 */
const assert = require('assert');
const { computeScenarioForRow } = require('./lib/economics');

// Fixed benchmarks so expectations stay exact whatever the live FX does.
const META = {
  fx: { cad_per_usd: 1.4 },
  benchmarks: { pue: 1.25, share_pct: 100, shell_cad_kw_mo: 94, colo_usd_kw_mo: 150, gpu_usd_m_per_it_mw_yr: 15 }
};
const HALF_SHARE = { ...META, benchmarks: { ...META.benchmarks, share_pct: 50 } };

function site(overrides = {}) {
  const base = {
    stage: 'Construction',
    capacity: { mw: 10, basis: 'IT', mw_estimated: false, site_it_override_mw: null, treat_as_gross: false },
    scope: { category: 'Dedicated AI', region_only: false, non_site: false },
    ownership: { owner_operated: false },
    economics: {
      suppress_shell: false,
      suppress_colo: false,
      suppress_compute: false,
      rent: { cad_yearly: null },
      colocation: { cad_yearly: null },
      compute: { cad_yearly: null }
    }
  };
  return {
    ...base,
    ...overrides,
    capacity: { ...base.capacity, ...(overrides.capacity || {}) },
    scope: { ...base.scope, ...(overrides.scope || {}) },
    ownership: { ...base.ownership, ...(overrides.ownership || {}) },
    economics: { ...base.economics, ...(overrides.economics || {}) }
  };
}

// 10 MW of IT load at the fixture benchmarks:
//   shell = 10 x 94 x 12,000            = C$11,280,000
//   colo  = 10 x 150 x 12,000 x 1.4     = C$25,200,000
//   gpu   = 10 x 15 x 1.4 x 1,000,000   = C$210,000,000
const FULL = { it: 10, shell: 11280000, colo: 25200000, gpu: 210000000 };

const CASES = [
  ['IT basis uses the MW figure directly', site(), META, FULL],
  ['Facility basis divides by PUE', site({ capacity: { mw: 12.5, basis: 'Facility' } }), META, FULL],
  ['Power basis without treat_as_gross gives no scenario', site({ capacity: { mw: 50, basis: 'Power' } }), META, null],
  ['Unspecified basis gives no scenario', site({ capacity: { mw: 50, basis: 'Unspecified' } }), META, null],
  ['Power basis treated as gross divides by PUE', site({ capacity: { mw: 12.5, basis: 'Power', treat_as_gross: true } }), META, FULL],
  ['A published IT block overrides the rating', site({ capacity: { mw: 100, basis: 'Facility', site_it_override_mw: 10 } }), META, FULL],
  ['Proposed stage gives no scenario', site({ stage: 'Proposed' }), META, null],
  ['Research gives no scenario', site({ scope: { category: 'Research' } }), META, null],
  ['Region-only gives no scenario', site({ scope: { region_only: true } }), META, null],
  ['Non-site gives no scenario', site({ scope: { non_site: true } }), META, null],
  ['Missing MW gives no scenario', site({ capacity: { mw: null, basis: 'Unknown' } }), META, null],
  ['Watchlist keeps shell and colocation but drops compute', site({ scope: { category: 'Watchlist' } }), META, { ...FULL, gpu: null }],
  ['Owner-operated drops the shell rent', site({ ownership: { owner_operated: true } }), META, { ...FULL, shell: null }],
  ['A reported rent replaces the shell scenario', site({ economics: { rent: { cad_yearly: 5000000 } } }), META, { ...FULL, shell: null }],
  ['A reported colocation figure replaces the colocation scenario', site({ economics: { colocation: { cad_yearly: 1 } } }), META, { ...FULL, colo: null }],
  ['A reported compute figure replaces the compute scenario', site({ economics: { compute: { cad_yearly: 1 } } }), META, { ...FULL, gpu: null }],
  ['Suppress flags drop each component', site({ economics: { suppress_shell: true, suppress_colo: true, suppress_compute: true } }), META, { it: 10, shell: null, colo: null, gpu: null }],
  ['The scenario share scales every component', site(), HALF_SHARE, { it: 10, shell: 5640000, colo: 12600000, gpu: 105000000 }]
];

let passed = 0;
const failures = [];
for (const [name, s, meta, expected] of CASES) {
  try {
    const got = computeScenarioForRow(s, meta);
    if (expected === null) {
      assert.strictEqual(got, null, 'expected no scenario');
    } else {
      assert.ok(got, 'expected a scenario');
      assert.ok(Math.abs(got.it - expected.it) < 1e-9, `IT MW ${got.it} != ${expected.it}`);
      assert.strictEqual(got.shell, expected.shell, `shell ${got.shell} != ${expected.shell}`);
      assert.strictEqual(got.colo, expected.colo, `colo ${got.colo} != ${expected.colo}`);
      assert.strictEqual(got.gpu, expected.gpu, `gpu ${got.gpu} != ${expected.gpu}`);
    }
    passed++;
  } catch (e) {
    failures.push(`${name}: ${e.message}`);
  }
}

if (failures.length) {
  console.error(`Economics fixtures FAILED (${failures.length} of ${CASES.length}):`);
  failures.forEach(f => console.error('  ' + f));
  process.exit(1);
}
console.log(`Economics fixtures PASSED: ${passed} of ${CASES.length} cases.`);
