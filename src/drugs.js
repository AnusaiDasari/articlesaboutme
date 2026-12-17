/*
 * Brand names -> generic names, from RxNorm (U.S. National Library of Medicine).
 *   "Xyzal"    -> levocetirizine
 *   "Ozempic"  -> semaglutide
 *   "Biktarvy" -> bictegravir + emtricitabine + tenofovir alafenamide (a combination)
 * ClinicalTrials.gov knows some brand names but not all: "Ozempic" alone finds 119 studies,
 * "Ozempic OR semaglutide" finds 862. So a brand-name search asks for both names.
 * Any drug name is searched in the whole study record, not only its conditions:
 * "levocetirizine" as a condition finds 64 studies, in the whole record 86.
 */

const RXNAV = 'https://rxnav.nlm.nih.gov/REST';

/** Quotes a name with spaces or punctuation, so the registry reads it as one phrase. */
const phrase = (s) => {
  const clean = s.replace(/"/g, '').trim();
  return /^[a-z0-9]+$/i.test(clean) ? clean : `"${clean}"`;
};

/** "Ozempic OR semaglutide"; a combination needs every ingredient: "Biktarvy OR (a AND b AND c)". */
export function brandQuery({ query, ingredients }) {
  const generic = ingredients.length === 1 ? phrase(ingredients[0]) : `(${ingredients.map(phrase).join(' AND ')})`;
  return `${phrase(query)} OR ${generic}`;
}

/** "a", "a and b", "a, b and c" */
export function listNames(names) {
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export function makeDrugNames({ fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  async function getJson(path) {
    const res = await fetchImpl(`${RXNAV}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`rxnav.nlm.nih.gov returned HTTP ${res.status}`);
    return res.json();
  }

  /**
   * Is `q` exactly a drug name?
   *   brand ("Xyzal"):        { kind: 'brand', query, name, ingredients: ['levocetirizine'] }
   *   generic ("metformin"):  { kind: 'generic', query, name }
   *   anything else:          null (conditions and other words)
   */
  async function lookUp(q) {
    const query = q.trim();
    if (!query || query.length > 60 || !/[a-z]/i.test(query)) return null;
    const ids = (await getJson(`/rxcui.json?${new URLSearchParams({ name: query, search: '0' })}`))?.idGroup?.rxnormId ?? [];
    for (const id of ids.slice(0, 3)) {
      const props = (await getJson(`/rxcui/${id}/properties.json`))?.properties ?? {};
      // IN: ingredient ("metformin"); PIN: a salt form ("metformin hydrochloride").
      if (props.tty === 'IN' || props.tty === 'PIN') return { kind: 'generic', query, name: props.name || query };
      if (props.tty !== 'BN') continue;
      const related = await getJson(`/rxcui/${id}/related.json?tty=IN`);
      const ingredients = (related?.relatedGroup?.conceptGroup ?? [])
        .flatMap((g) => g.conceptProperties ?? [])
        .map((c) => c.name)
        .filter(Boolean)
        .sort();
      if (ingredients.length) return { kind: 'brand', query, name: props.name || query, ingredients };
    }
    return null;
  }

  return { lookUp };
}
