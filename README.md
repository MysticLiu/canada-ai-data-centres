# Canada AI Data Centre Atlas · Living Registry (v2.0)

[Explore the interactive atlas](https://mysticliu.github.io/canada-ai-data-centres/) · [RSS 2.0 Feed](https://mysticliu.github.io/canada-ai-data-centres/feed.xml) · [JSON Feed](https://mysticliu.github.io/canada-ai-data-centres/changes.json) · [Full CSV (`dataset.csv`)](https://mysticliu.github.io/canada-ai-data-centres/dataset.csv)

A primary-filing verified **Living Registry** tracking 152 Canadian AI data centre campuses, incremental phases, hosted deployments, research supercomputers, and watchlist entries. Powered by a **zero-cost GitHub Actions continuous pipeline** requiring zero external database or paid hosting.

## Core Architecture

1. **Git-Backed Living Registry (`data/sites/*.json` + `data/meta.json` + `data/changelog.json`):**
   - Each site is stored as an individual structured JSON file under `data/sites/` with an auditable `status_history` log.
   - `node scripts/build.js` validates every schema/deduplication invariant, optionally pulls live USD/CAD FX from the **Bank of Canada Valet API**, and compiles `data.js`, `dataset.csv` (104 columns), `feed.xml` (RSS 2.0), and `changes.json` (JSON Feed 1.1).
2. **Primary-Filing-First Evidence Hierarchy (`Tier 1`–`Tier 4` & Regulatory IDs):**
   - Grades every record and individual source URL from **Tier 1 (Regulatory / Public Filing)** → **Tier 2 (Audited Securities)** → **Tier 3 (Proponent Release)** → **Tier 4 (Third-Party / Secondary Estimate)**.
   - Extracts clickable filing chips (`IAAC`, `AESO`, `AUC`, `IESO`, `Régie de l'énergie`, `NB EIA`, `Federal Lobbying Registry`, `Alberta Major Projects`, Municipal Council/Permit IDs, `SEC EDGAR CIK`) and transparently warns when a site's MW figure relies on a Tier 4 external estimate.
3. **Deduplicated Campus Hierarchy, Coordinate Precision & 2026–2032 Ramp:**
   - Links multi-phase expansions via `parent_campus_id` and marks hosted deployments, regional clouds, unlocated programs, and research supercomputers `rollup_eligible: false` so the **Analytics** tab never double-counts overlapping MW.
   - Tracks spatial precision (`parcel`, `site`, `municipality`, `region`, `unmapped`) and evidence-backed Target COD timelines for the 2026–2032 Capacity Ramp.

## Zero-Cost Continuous Intelligence Pipeline (GitHub Actions)

| Workflow | Schedule | What It Does |
| :--- | :--- | :--- |
| **[Validate & Verify](.github/workflows/validate-and-build.yml)** | Every push & PR | Runs `scripts/validate.js` (schema, Canadian bounds, cycle/dedup checks, tier truthfulness) and `scripts/build.js --check`. |
| **[Daily FX Refresh & Rebuild](.github/workflows/daily-fx-and-build.yml)** | Weekdays 22:17 UTC | Pulls live USD/CAD from the Bank of Canada Valet API (`--update-fx`) and rebuilds `data.js`, `dataset.csv`, `feed.xml`, and `changes.json` when changed. |
| **[Deterministic Government Watchers](.github/workflows/deterministic-watchers.yml)** | Mon & Thu 13:23 UTC | Fetches & diffs **Alberta Major Projects GeoJSON API**, **AESO monthly Connection Project List XLSX**, **IESO Connection Application JSON queue**, **IAAC Registry**, and **Federal/BC/QC Lobbying Open Data** against `data/watchers/*.json`, opening deduplicated GitHub Issues on diffs. |
| **[Link-Rot & Page-Change Monitor](.github/workflows/check-links.yml)** | Weekly Mon 14:37 UTC | Checks HTTP health on all 376+ source URLs and diffs normalized SHA-256 hashes of monitored municipal/regulatory project pages, opening deduplicated GitHub Issues for broken links or page updates. |
| **[Weekly LLM-Assisted Triage PR](.github/workflows/weekly-llm-triage.yml)** | Weekly Tue 14:41 UTC | Scans SEC EDGAR EFTS (8-K/6-K/10-Q/10-K) and Canadian municipal/wire RSS feeds, extracts candidate updates with strict **verbatim-quote verification** + deterministic tiering (requires a `GEMINI_API_KEY` (free tier) or `OPENAI_API_KEY` repository secret; without one, extraction is skipped with a warning), runs `validate.js` + `build.js`, and opens a **Draft PR (`needs-review`)**. |
| **[Monthly 60-Day Staleness Queue](.github/workflows/monthly-staleness-queue.yml)** | 1st of month 13:19 UTC | Flags every active `Construction` or `Planning & permits` record whose verification age exceeds **60 days** and opens a grouped provincial verification checklist Issue. |

## Local Commands (Zero npm dependencies)

```bash
# Validate schema, evidence tiers, deduplication rules & 60-day staleness SLA
node scripts/validate.js

# Compile data.js, dataset.csv, feed.xml and changes.json
node scripts/build.js

# Refresh live USD/CAD from Bank of Canada Valet API & rebuild
node scripts/build.js --update-fx

# Run all 5 deterministic government queue/registry watchers and save snapshots
node scripts/watchers/run-watchers.js --write

# Run the weekly source link-rot & municipal page-hash monitor
node scripts/watchers/run-watchers.js --only=links --write

# Dry-run unstructured filing discovery (SEC EDGAR EFTS + municipal/wire RSS)
node scripts/triage/llm-triage.js --dry-run

# Run the 60-day active-site staleness SLA audit
node scripts/staleness-audit.js --days=60
```

## Contributing & Crowdsourced Intake

Every site profile card in the dashboard includes a pre-filled **Suggest update / submit filing** link pointing to [.github/ISSUE_TEMPLATE/site-update.yml](.github/ISSUE_TEMPLATE/site-update.yml), and new Canadian projects can be nominated via [.github/ISSUE_TEMPLATE/new-site.yml](.github/ISSUE_TEMPLATE/new-site.yml) with a public primary source URL.

## Credits

Map outlines and shaded relief from [Natural Earth](https://www.naturalearthdata.com/). Inter is distributed under the [SIL Open Font License](Inter-LICENSE.txt). FX reference from the Bank of Canada Valet API. Project evidence is cited directly within each record.
