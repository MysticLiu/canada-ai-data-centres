/**
 * Deterministic Watcher #5: Federal & Provincial Lobbying Open Data Registries
 *
 * Sources:
 *  1. BC Office of the Registrar of Lobbyists Open Data ZIP (Direct live download):
 *     https://www.lobbyistsregistrar.bc.ca/app/secure/orl/lrs/do/mssDtstRprt?file=ORL_Registration_Data.zip
 *  2. Federal Office of the Commissioner of Lobbying (OCL) via Open Canada CKAN:
 *     https://open.canada.ca/data/api/3/action/package_show?id=70ef2117-1095-4d77-80eb-b87f2bada2a4
 *     (Supports automatic fetch when accessible, or optional `--ocl-zip=<path>` local file if OCL WAF challenges automated clients.)
 *  3. Québec Carrefour Lobby (carrefourlobby.quebec / Données Québec):
 *     (Checks public catalog / optional `--qc-csv=<path>` local export without bypassing WAF checks.)
 *
 * Filters registrations containing data centre / AI compute / hyperscale / interconnection / megawatt keywords.
 */
const fs = require('fs');
const path = require('path');
const { USER_AGENT, unzipEntries, parseCsvObjects } = require('../lib/zip-xlsx');
const { loadSnapshot, saveSnapshot, diffRecords } = require('../lib/diff');

const BC_ORL_ZIP_URL = 'https://www.lobbyistsregistrar.bc.ca/app/secure/orl/lrs/do/mssDtstRprt?file=ORL_Registration_Data.zip';
const OCL_CKAN_URL = 'https://open.canada.ca/data/api/3/action/package_show?id=70ef2117-1095-4d77-80eb-b87f2bada2a4';
const QC_PORTAL_URL = 'https://www.carrefourlobby.quebec/';

const KEYWORD_RE = /data\s*cent(?:re|er)|centre[s]?\s+de\s+donn[eé]es|sovereign\s+(?:ai\s+)?compute|ai\s+compute|ai\s+infrastructure|hyperscale|high[- ]performance\s+comput|gpu\s+(?:cloud|cluster|compute)|colocation|data\s+hall|ai\s+factory|ai\s+fabric/i;
const ENERGY_CONTEXT_RE = /interconnection|megawatt|\bmw\b|power\s+allocation|hydro[- ]qu[eé]bec|bc\s+hydro|ieso|aeso/i;
const AI_CONTEXT_RE = /\bai\b|artificial\s+intelligence|intelligence\s+artificielle|compute|cloud|server|digital\s+infrastructure/i;

const TRACKED_FIELDS = ['jurisdiction', 'organization', 'status', 'subject_excerpt', 'effective_date'];

function isRelevantLobbyText(text) {
  if (KEYWORD_RE.test(text)) return true;
  if (ENERGY_CONTEXT_RE.test(text) && AI_CONTEXT_RE.test(text)) return true;
  return false;
}

function parseBcOrlZipBuffer(buf, sourceUrl, records) {
  const entries = unzipEntries(buf);
  let scanned = 0;

  // Build lookup of REG_ID -> primary registration metadata (client org, firm, reg num)
  const primaryByReg = new Map();
  if (entries.has('Registration_Primary_Export.csv')) {
    const primaryRows = parseCsvObjects(entries.get('Registration_Primary_Export.csv')().toString('utf8'));
    scanned += primaryRows.length;
    for (const r of primaryRows) {
      const regId = (r.REG_ID || '').trim();
      if (!regId) continue;
      const org = (r.CLIENT_ORG_NAME && r.CLIENT_ORG_NAME !== 'null') ? r.CLIENT_ORG_NAME.trim() : '';
      const firm = (r.FIRM_NAME && r.FIRM_NAME !== 'null') ? r.FIRM_NAME.trim() : '';
      const regNum = (r.REG_NUM || '').trim();
      const orgNum = (r.CLIENT_ORG_NUM || '').trim();
      primaryByReg.set(regId, {
        regId,
        regNum,
        orgNum,
        organization: org || firm || `BC Org #${orgNum || regId}`,
        firm,
        regType: (r.REG_TYPE || '').trim()
      });
    }
  }

  // Scan Registration_SubjectMatterDetails_Export.csv for actual lobbying topics
  const bestByOrg = new Map();
  if (entries.has('Registration_SubjectMatterDetails_Export.csv')) {
    const topicRows = parseCsvObjects(entries.get('Registration_SubjectMatterDetails_Export.csv')().toString('utf8'));
    scanned += topicRows.length;
    for (const r of topicRows) {
      const topic = (r.TOPIC_OF_LOBBYING || '').replace(/\s+/g, ' ').trim();
      if (!topic || !isRelevantLobbyText(topic)) continue;
      const regId = (r.REG_ID || '').trim();
      const meta = primaryByReg.get(regId);
      const org = meta?.organization || `BC Registration ${regId}`;
      // Deduplicate multiple historical revisions or separate consultant filings for the same client org
      const dedupeKey = `name:${org.toLowerCase()}`;
      const regNumeric = Number(regId.replace(/\D/g, '')) || 0;
      const existing = bestByOrg.get(dedupeKey);
      if (!existing || regNumeric > existing._regNum) {
        bestByOrg.set(dedupeKey, {
          _regNum: regNumeric,
          key: `BC-ORL-${meta?.orgNum || regId}`,
          jurisdiction: 'BC-ORL',
          reg_id: regId,
          name: org,
          organization: org,
          firm: meta?.firm || '',
          status: 'Active / Registered',
          effective_date: '',
          subject_excerpt: topic.slice(0, 280),
          url: sourceUrl
        });
      }
    }
  }

  for (const rec of bestByOrg.values()) {
    delete rec._regNum;
    records[rec.key] = rec;
  }
  return scanned;
}

function parseLobbyZipBuffer(buf, jurisdiction, sourceUrl, records) {
  if (jurisdiction === 'BC-ORL') return parseBcOrlZipBuffer(buf, sourceUrl, records);
  const entries = unzipEntries(buf);
  let scanned = 0;
  for (const [name, readFn] of entries.entries()) {
    if (!/\.csv$/i.test(name)) continue;
    const csvText = readFn().toString('utf8');
    const rows = parseCsvObjects(csvText);
    scanned += rows.length;

    for (const r of rows) {
      const joined = Object.values(r).join(' ');
      if (!isRelevantLobbyText(joined)) continue;

      const regId = r.REGISTRATION_ID || r.REG_ID || r.REGISTRATION_NUM || r.ID || r.RegistrationId || r.RegistrationNumber || Object.values(r)[0] || '';
      if (!regId) continue;
      const org = r.CLIENT_ORG_CORP_NM || r.CLIENT_ORG_NAME || r.ORG_NAME || r.ORGANIZATION_NAME || r.EN_CLIENT_ORG_CORP_NM || r.ClientOrgName || r.Organization || '';
      const status = r.STATUS || r.REG_STATUS || r.Status || 'Active';
      const effDate = r.EFFECTIVE_DATE || r.START_DATE || r.POSTED_DATE || r.StartDate || r.PostedDate || '';
      const detailCandidates = [
        r.SUBJECT_MATTER_DETAILS, r.TOPIC_OF_LOBBYING, r.DETAILS, r.DESCRIPTION, r.SubjectMatterDetails,
        r.LOBBYING_ACTIVITY_DETAILS, r.SUMMARY, joined
      ].filter(Boolean);
      const excerpt = String(detailCandidates[0]).replace(/\s+/g, ' ').trim().slice(0, 260);

      const key = `${jurisdiction}-${regId}`;
      if (!records[key]) {
        records[key] = {
          key,
          jurisdiction,
          reg_id: String(regId),
          name: org || `${jurisdiction} Registration ${regId}`,
          organization: org,
          status,
          effective_date: effDate,
          subject_excerpt: excerpt,
          url: sourceUrl
        };
      }
    }
  }
  return scanned;
}

async function run({ rootDir, write = false, oclZipPath = null, qcCsvPath = null } = {}) {
  const snapshotPath = path.join(rootDir, 'data', 'watchers', 'lobbying-registries.json');
  const records = {};
  const sourcesStatus = {};
  let totalScanned = 0;

  // 1. BC Office of the Registrar of Lobbyists (live Open Data ZIP)
  try {
    const res = await fetch(BC_ORL_ZIP_URL, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(30000)
    });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      const n = parseLobbyZipBuffer(buf, 'BC-ORL', BC_ORL_ZIP_URL, records);
      totalScanned += n;
      sourcesStatus.bc_orl = { status: 'ok', scanned: n, url: BC_ORL_ZIP_URL };
    } else {
      sourcesStatus.bc_orl = { status: `http_${res.status}`, scanned: 0, url: BC_ORL_ZIP_URL };
    }
  } catch (e) {
    sourcesStatus.bc_orl = { status: 'error', error: e.message, scanned: 0, url: BC_ORL_ZIP_URL };
  }

  // 2. Federal Office of the Commissioner of Lobbying (OCL)
  try {
    if (oclZipPath && fs.existsSync(oclZipPath)) {
      const n = parseLobbyZipBuffer(fs.readFileSync(oclZipPath), 'FED-OCL', 'https://lobbycanada.gc.ca/en/open-data/', records);
      totalScanned += n;
      sourcesStatus.federal_ocl = { status: 'ok_local_file', scanned: n, url: oclZipPath };
    } else {
      const ckanRes = await fetch(OCL_CKAN_URL, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15000) });
      const ckan = ckanRes.ok ? await ckanRes.json() : null;
      const zipResMeta = (ckan?.result?.resources || []).find(r => /\.zip$/i.test(r.url || ''));
      const zipUrl = zipResMeta?.url || 'https://lobbycanada.gc.ca/media/zwcjycef/registrations_enregistrements_ocl_cal.zip';
      const zRes = await fetch(zipUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(25000) });
      if (zRes.ok) {
        const buf = Buffer.from(await zRes.arrayBuffer());
        const n = parseLobbyZipBuffer(buf, 'FED-OCL', zipUrl, records);
        totalScanned += n;
        sourcesStatus.federal_ocl = { status: 'ok', scanned: n, url: zipUrl };
      } else {
        sourcesStatus.federal_ocl = {
          status: zRes.status === 403 ? 'waf_protected_use_local_dropin' : `http_${zRes.status}`,
          scanned: 0,
          url: zipUrl,
          note: 'Download registrations ZIP from lobbycanada.gc.ca/en/open-data/ and pass --ocl-zip=<file> if automated fetch receives HTTP 403.'
        };
      }
    }
  } catch (e) {
    sourcesStatus.federal_ocl = { status: 'error', error: e.message, scanned: 0 };
  }

  // 3. Québec Carrefour Lobby
  if (qcCsvPath && fs.existsSync(qcCsvPath)) {
    const rows = parseCsvObjects(fs.readFileSync(qcCsvPath, 'utf8'));
    totalScanned += rows.length;
    for (const r of rows) {
      const joined = Object.values(r).join(' ');
      if (!isRelevantLobbyText(joined)) continue;
      const id = r.Numero || r.ID || Object.values(r)[0] || String(Math.random());
      const key = `QC-CLQ-${id}`;
      records[key] = {
        key,
        jurisdiction: 'QC-CLQ',
        reg_id: String(id),
        name: r.Client || r.Organisation || `QC Mandate ${id}`,
        organization: r.Client || r.Organisation || '',
        status: r.Statut || 'Active',
        effective_date: r.Date || '',
        subject_excerpt: joined.replace(/\s+/g, ' ').slice(0, 260),
        url: QC_PORTAL_URL
      };
    }
    sourcesStatus.quebec_clq = { status: 'ok_local_file', scanned: rows.length, url: qcCsvPath };
  } else {
    sourcesStatus.quebec_clq = {
      status: 'manual_export_supported',
      scanned: 0,
      url: QC_PORTAL_URL,
      note: 'Carrefour Lobby Québec does not yet publish an unauthenticated bulk CSV on Données Québec; export CSV from carrefourlobby.quebec and pass --qc-csv=<file>.'
    };
  }

  const anyOk = Object.values(sourcesStatus).some(s => String(s.status).startsWith('ok'));
  if (!anyOk) {
    throw new Error('No lobbying registry source succeeded (network unavailable or upstream error); refusing to overwrite baseline');
  }

  const prev = loadSnapshot(snapshotPath);
  const diff = diffRecords(prev?.records || null, records, TRACKED_FIELDS);
  const payload = {
    watcher: 'lobbying-registries',
    fetched_at: new Date().toISOString(),
    sources_status: sourcesStatus,
    total_scanned: totalScanned,
    matched_count: Object.keys(records).length,
    records
  };
  const hasChange = diff.isBaseline || diff.added.length > 0 || diff.changed.length > 0 || diff.removed.length > 0;
  if (write && hasChange) saveSnapshot(snapshotPath, payload);

  return {
    watcher: 'lobbying-registries',
    label: 'Federal & Provincial Lobbying Registries',
    source_url: BC_ORL_ZIP_URL,
    status: Object.values(sourcesStatus).some(s => String(s.status).startsWith('ok')) ? 'ok' : 'partial',
    sources_status: sourcesStatus,
    fetched_at: payload.fetched_at,
    total_scanned: totalScanned,
    matched_count: payload.matched_count,
    untracked_candidates: Object.values(records).slice(0, 25),
    diff
  };
}

module.exports = { run };
