# Canada AI Data Centre Atlas · Living Registry (v2.0)

[Explore the interactive atlas](https://mysticliu.github.io/canada-ai-data-centres/) · [RSS 2.0 Feed](https://mysticliu.github.io/canada-ai-data-centres/feed.xml) · [JSON Feed](https://mysticliu.github.io/canada-ai-data-centres/changes.json) · [Full CSV (`dataset.csv`)](https://mysticliu.github.io/canada-ai-data-centres/dataset.csv)

A primary-filing verified **Living Registry** tracking 152 Canadian AI data centre campuses, incremental phases, hosted deployments, research supercomputers, and watchlist entries. Designed for private and public investors, policy makers, utilities, and researchers.

## What's New in Living Registry v2.0

1. **Git-Backed Living Registry (`data/sites/*.json` + `data/changelog.json` → compiled artifacts):**
   - Every site is stored as an individual structured JSON file under `data/sites/` with an auditable `status_history` log for conflict-free Pull Requests and automated diffs.
   - `node scripts/build.js` validates schema rules and deterministically compiles `data.js`, `dataset.csv` (104 columns), `feed.xml` (RSS 2.0), and `changes.json` (JSON Feed 1.1).
   - GitHub Actions CI verifies schema integrity, deduplication guardrails, and build sync on every PR, alongside a weekly source link-rot and staleness audit.
2. **Primary-Filing-First Evidence Hierarchy (`Tier 1`–`Tier 4`):**
   - Extracts official regulatory and securities filing IDs (`IAAC`, `AESO`, `AUC`, `IESO`, `Régie de l'énergie`, `NB EIA`, `Federal Lobbying Registry`, `Alberta Major Projects`, Municipal Council/Permit IDs, `SEC EDGAR CIK`).
   - Grades every record and individual source URL from **Tier 1 (Regulatory / Public Filing)** → **Tier 2 (Audited Securities)** → **Tier 3 (Proponent Release)** → **Tier 4 (Third-Party / Secondary Estimate)**, and transparently flags records whose MW rating relies on an external market-research estimate.
3. **Deduplicated Campus Hierarchy, Coordinate Precision & 2026–2032 Capacity Ramp:**
   - Links multi-phase campuses via `parent_campus_id` and marks hosted deployments, region-only cloud markers, and public research clusters `rollup_eligible: false` to prevent double-counting.
   - Classifies every record's spatial accuracy (`parcel`, `site`, `municipality`, `region`, `unmapped`).
   - Extracts evidence-backed Target COD timelines powering the live **Analytics & 2026–2032 Ramp** view (separating IT-Equivalent MW from Gross Power / Unspecified MW, with adjustable stage realization weights and shareable URL deep-links).

## Running & Contributing Locally

No npm install, API keys, or external build tools are required.

- **View locally:** Open `index.html` directly in any modern browser.
- **Validate the registry:**
  ```bash
  node scripts/validate.js
  ```
- **Rebuild compiled artifacts (`data.js`, `dataset.csv`, `feed.xml`, `changes.json`) after editing `data/`:**
  ```bash
  node scripts/build.js
  ```
- **Refresh Bank of Canada USD/CAD FX rate & rebuild:**
  ```bash
  node scripts/build.js --update-fx
  ```
- **Verify CI build sync:**
  ```bash
  node scripts/build.js --check
  ```
- **Audit link rot & stale active sites (>90 days):**
  ```bash
  node scripts/check-links.js
  ```

To report a new regulatory filing, stage change, or correction, open an issue using the [Site Update](.github/ISSUE_TEMPLATE/site-update.yml) or [New Site](.github/ISSUE_TEMPLATE/new-site.yml) template with a public source URL, or submit a Pull Request editing the corresponding file under `data/sites/`.

## Credits

Map outlines and shaded relief from [Natural Earth](https://www.naturalearthdata.com/). Inter is distributed under the [SIL Open Font License](Inter-LICENSE.txt). FX reference from the Bank of Canada. Project evidence is cited directly within each record.
