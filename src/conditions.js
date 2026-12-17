// Describes a condition search: the medical (MeSH) term it maps to, other names
// for it, its disease categories and the treatments most often studied for it.
// Everything comes from the studies ClinicalTrials.gov returned plus NLM's MeSH.

const NOT_TREATMENTS = new Set(['placebo', 'placebos', 'standard of care', 'usual care', 'control', 'sham', 'pharmaceutical solutions']);

/** "Diabetes Mellitus, Type 2" -> "Type 2 Diabetes Mellitus" */
export function readableMeshLabel(label) {
  const parts = String(label).split(', ');
  return parts.length === 2 ? `${parts[1]} ${parts[0]}` : String(label);
}

function topCounts(values, limit) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

const displayTreatment = (term) => (/[A-Z]{2}|\d/.test(term) ? term : term.toLowerCase());

/**
 * Returns null when the studies don't share one main condition
 * (for example a search for a drug or a sponsor name).
 */
export function summarizeCondition(studies) {
  if (!studies.length) return null;
  const meshById = new Map();
  const ids = [];
  for (const s of studies) {
    for (const m of s.conditionMeshes ?? []) {
      meshById.set(m.id, m.term);
      ids.push(m.id);
    }
  }
  const [top] = topCounts(ids, 1);
  if (!top) return null;
  const [meshId, count] = top;
  if (count / studies.length < 0.25) return null;

  const related = studies.filter((s) => (s.conditionMeshes ?? []).some((m) => m.id === meshId));
  const term = meshById.get(meshId);
  const categories = topCounts(related.flatMap((s) => s.conditionAncestors ?? []).filter((c) => c !== term), 3).map(([c]) => c);
  const treatments = topCounts(
    studies.flatMap((s) => [...new Set((s.interventionMeshes ?? []).map((t) => t.trim()))]).filter((t) => t && !NOT_TREATMENTS.has(t.toLowerCase())),
    8,
  )
    .filter(([, n]) => n >= 2)
    .map(([t]) => displayTreatment(t));

  return { meshId, term, readableTerm: readableMeshLabel(term), categories, treatments, synonyms: [] };
}

/**
 * Orders studies for a condition search. Three checks, in this order:
 *   1. The study must match the condition: ClinicalTrials.gov's condition search
 *      (which expands synonyms) only returns studies that name it.
 *   2. "About it" beats "mentions it": a study whose declared conditions include the
 *      condition (its MeSH term or one of its names) ranks above one that only
 *      mentions it, for example as a complication or risk factor. Both are labelled.
 *   3. Bonus: a study testing a treatment often studied for the condition ranks
 *      higher within its group. It never lifts a "mentions it" study above an "about it" one.
 * Ties keep ClinicalTrials.gov's own relevance order.
 */
export function rankStudies(studies, profile, query = '') {
  if (!profile) return studies.map((s) => ({ ...s, match: null }));
  const names = new Set([profile.term, profile.readableTerm, query, ...profile.synonyms].filter(Boolean).map((n) => n.toLowerCase().trim()));
  const treatments = new Set(profile.treatments.map((t) => t.toLowerCase()));

  return studies
    .map((s, index) => {
      const about =
        (s.conditionMeshes ?? []).some((m) => m.id === profile.meshId) ||
        (s.conditions ?? []).some((c) => names.has(c.toLowerCase().trim()));
      const knownTreatment = (s.interventionMeshes ?? []).some((t) => treatments.has(t.toLowerCase()));
      return { ...s, match: { about, knownTreatment }, score: (about ? 2 : 0) + (knownTreatment ? 1 : 0), index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
}

/** Removes duplicates and names the reader already sees. */
export function cleanSynonyms(synonyms, alreadyShown = [], limit = 6) {
  // "Non-Insulin-Dependent", "Non Insulin Dependent" and "Noninsulin Dependent" are one name.
  const keyOf = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const seen = new Set(alreadyShown.map(keyOf));
  const out = [];
  for (const s of synonyms) {
    const key = keyOf(s);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length === limit) break;
  }
  return out;
}
