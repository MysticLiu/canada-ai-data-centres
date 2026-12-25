/**
 * Scenario economics for the Canada AI Data Centre Atlas.
 *
 * Shared by scripts/build.js (dataset.csv and data.js) and scripts/validate.js
 * (economics fallback-label checks), and covered by scripts/test-economics.js.
 * Keep the formulas here only, so the build, the validator and the tests
 * can never disagree.
 */
function computeScenarioForRow(s, meta) {
  const b = meta.benchmarks;
  const fx = meta.fx.cad_per_usd;
  const cap = s.capacity;
  const sc = s.scope;
  const ec = s.economics;
  if (!cap.mw || sc.category === 'Research' || sc.region_only || sc.non_site || s.stage === 'Proposed') {
    return null;
  }
  const it = cap.site_it_override_mw !== null
    ? cap.site_it_override_mw
    : cap.basis === 'IT'
      ? cap.mw
      : (cap.treat_as_gross || cap.basis === 'Facility')
        ? cap.mw / b.pue
        : null;
  if (!it) return null;
  const load = it * (b.share_pct / 100);
  const basisLabel = cap.site_it_override_mw !== null
    ? 'Published IT block'
    : cap.basis === 'IT'
      ? (cap.mw_estimated ? 'Estimated IT block' : 'Reported IT block')
      : cap.treat_as_gross
        ? 'Rating treated as gross power'
        : 'Gross facility power';
  const shell = (ec.suppress_shell || s.ownership.owner_operated || ec.rent.cad_yearly !== null)
    ? null
    : Math.round(load * b.shell_cad_kw_mo * 12000);
  const colo = (ec.suppress_colo || ec.colocation.cad_yearly !== null)
    ? null
    : Math.round(load * b.colo_usd_kw_mo * 12000 * fx);
  const gpu = (ec.suppress_compute || ec.compute.cad_yearly !== null || sc.category === 'Watchlist')
    ? null
    : Math.round(load * b.gpu_usd_m_per_it_mw_yr * fx * 1e6);
  return { it, load, basisLabel, shell, colo, gpu };
}

module.exports = { computeScenarioForRow };
