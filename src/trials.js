// ClinicalTrials.gov API v2 (public, no key): https://clinicaltrials.gov/data-api/api

const CTGOV = 'https://clinicaltrials.gov/api/v2';
export const MAX_TRIALS_PER_REQUEST = 20;
/** How many studies one search reads. */
export const SEARCH_SAMPLE = 100;

/** "NCT 01735383" and "NCT-01735383" -> "NCT01735383" */
export const joinNctIds = (input) => String(input ?? '').replace(/\bNCT[\s-]+(\d{8})\b/gi, 'NCT$1');

/** Removes the quotes, brackets and AND/OR/NOT that ClinicalTrials.gov reads as search syntax. */
export function plainSearchWords(q) {
  return String(q ?? '')
    .replace(/["()[\]{}]/g, ' ')
    .replace(/\b(AND|OR|NOT)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits "nct04244448, NCT01735383" into valid and invalid trial IDs (deduplicated, upper-cased). */
export function parseNctList(input) {
  const tokens = joinNctIds(input)
    .split(/[\s,;]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  const valid = [];
  const invalid = [];
  for (const token of tokens) {
    const list = /^NCT\d{8}$/.test(token) ? valid : invalid;
    if (!list.includes(token)) list.push(token);
  }
  return { valid, invalid };
}

export function makeTrialsClient({ fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  async function getJson(url) {
    const res = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const err = new Error(`ClinicalTrials.gov returned HTTP ${res.status}`);
      err.status = res.status; // 400: it couldn't read the search, not an outage
      throw err;
    }
    return res.json();
  }

  /** Returns { nctId, title, status, resultPmids } or null when the trial doesn't exist. */
  async function getTrial(nctId) {
    const fields = 'NCTId,BriefTitle,OverallStatus,ReferencePMID,ReferenceType';
    let json;
    try {
      json = await getJson(`${CTGOV}/studies/${encodeURIComponent(nctId)}?fields=${fields}`);
    } catch (err) {
      if (err.status === 400) return null; // for example NCT00000000: no such trial
      throw err;
    }
    if (!json) return null;
    const p = json.protocolSection ?? {};
    const references = p.referencesModule?.references ?? [];
    return {
      nctId: p.identificationModule?.nctId ?? nctId,
      title: p.identificationModule?.briefTitle ?? '',
      status: p.statusModule?.overallStatus ?? '',
      resultPmids: references.filter((r) => r.type === 'RESULT' && r.pmid).map((r) => String(r.pmid)),
    };
  }

  /**
   * Search as a condition first. ClinicalTrials.gov's condition search already
   * expands synonyms (so "type 2 diabetes" also finds "NIDDM" studies). If that finds
   * nothing, fall back to a plain text search (treatment names, titles, sponsors).
   * Returns up to `sample` studies, most relevant first, which are also used to
   * describe the condition (see conditions.js).
   */
  /** `textOnly` skips the condition search: used for drug-name searches like "Ozempic OR semaglutide". */
  async function searchStudies(q, { sample = SEARCH_SAMPLE, textOnly = false } = {}) {
    const fields = 'NCTId,BriefTitle,OverallStatus,Phase,Condition,ConditionBrowseModule,InterventionBrowseModule';
    const run = (param) =>
      getJson(`${CTGOV}/studies?${new URLSearchParams({ [param]: q, pageSize: String(sample), countTotal: 'true', fields })}`);

    let matchedBy = 'condition';
    let json = textOnly ? null : await run('query.cond');
    if (!json?.studies?.length) {
      matchedBy = 'text';
      json = await run('query.term');
    }
    const studies = (json?.studies ?? []).map(toStudy);
    return { matchedBy, total: json?.totalCount ?? studies.length, studies };
  }

  /** How many studies mention `q` anywhere: a cheap way to compare spellings. */
  async function countStudies(q) {
    const json = await getJson(`${CTGOV}/studies?${new URLSearchParams({ 'query.term': q, pageSize: '1', countTotal: 'true', fields: 'NCTId' })}`);
    return json?.totalCount ?? 0;
  }

  return { getTrial, searchStudies, countStudies };
}

function toStudy(s) {
  const p = s.protocolSection ?? {};
  const d = s.derivedSection ?? {};
  return {
    nctId: p.identificationModule?.nctId ?? '',
    title: p.identificationModule?.briefTitle ?? '',
    status: p.statusModule?.overallStatus ?? '',
    phases: p.designModule?.phases ?? [],
    conditions: p.conditionsModule?.conditions ?? [],
    conditionMeshes: d.conditionBrowseModule?.meshes ?? [],
    conditionAncestors: (d.conditionBrowseModule?.ancestors ?? []).map((a) => a.term),
    interventionMeshes: (d.interventionBrowseModule?.meshes ?? []).map((m) => m.term),
  };
}

/** ["PHASE2", "PHASE3"] -> "Phase 2/3"; "not applicable" studies get no label. */
export function phaseLabel(phases = []) {
  const nums = phases.filter((p) => p !== 'NA').map((p) => (p === 'EARLY_PHASE1' ? 'early 1' : p.replace('PHASE', '')));
  if (!nums.length) return '';
  return `Phase ${nums.join('/')}`;
}
