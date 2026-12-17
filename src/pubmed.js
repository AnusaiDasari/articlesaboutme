// NCBI E-utilities: https://www.ncbi.nlm.nih.gov/books/NBK25497/
// PubMed stores a trial's ClinicalTrials.gov ID in the "Secondary Source ID" field,
// so `NCT04244448[si]` finds articles that list that trial.

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

export function makePubmedClient({ fetchImpl = fetch, apiKey = '', tool = 'articlesaboutme', email = '', minIntervalMs, retryDelayMs = 1000 } = {}) {
  // NCBI allows 3 requests/second without a key and 10 with one.
  const interval = minIntervalMs ?? (apiKey ? 110 : 350);
  let lastCall = 0;

  async function call(endpoint, params) {
    const wait = lastCall + interval - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCall = Date.now();

    const qs = new URLSearchParams({ db: 'pubmed', retmode: 'json', tool, ...params });
    if (email) qs.set('email', email);
    if (apiKey) qs.set('api_key', apiKey);
    for (let attempt = 0; ; attempt++) {
      const res = await fetchImpl(`${EUTILS}/${endpoint}?${qs}`, { signal: AbortSignal.timeout(20_000) });
      // NCBI answers 429 when several processes share the limit: wait and try again, twice.
      if (res.status === 429 && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)));
        lastCall = Date.now();
        continue;
      }
      if (!res.ok) throw new Error(`PubMed ${endpoint} returned HTTP ${res.status}`);
      return res.json();
    }
  }

  async function findPmidsForTrial(nctId) {
    const json = await call('esearch.fcgi', { term: `${nctId}[si]`, retmax: '1000' });
    if (json.esearchresult?.ERROR) throw new Error(`PubMed search error: ${json.esearchresult.ERROR}`);
    return (json.esearchresult?.idlist ?? []).map(String);
  }

  /** Title, journal and date for each PMID. */
  async function summaries(pmids) {
    const out = [];
    for (let i = 0; i < pmids.length; i += 200) {
      const json = await call('esummary.fcgi', { id: pmids.slice(i, i + 200).join(',') });
      for (const uid of json.result?.uids ?? []) {
        const doc = json.result[uid] ?? {};
        out.push({
          pmid: String(uid),
          title: doc.title ?? '',
          journal: doc.fulljournalname || doc.source || '',
          pubdate: doc.pubdate ?? '',
          sortdate: doc.sortpubdate ?? '',
        });
      }
    }
    return out;
  }

  return { findPmidsForTrial, summaries };
}
