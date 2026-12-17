/*
 * Closest-spelling suggestions for a search, from two free U.S. National Library of
 * Medicine services:
 *   NCBI ESpell     corrects medical words in general ("brest cancer" -> "breast cancer")
 *   RxNorm          corrects drug names ("levocitrizine" -> "levocetirizine")
 * The app only asks when a search finds few studies, and only switches to a suggestion
 * that finds more (see app.js).
 */

const ESPELL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/espell.fcgi';
const RXNORM = 'https://rxnav.nlm.nih.gov/REST/spellingsuggestions.json';

/** Edits needed to turn a into b: insert, delete, replace, or swap two neighbouring letters. */
export function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * ESpell drops numbers and mangles words like "covid-19" ("type 2 diabetes" comes back as
 * "type diabetes"). So only plain words of 4+ letters are sent, and the corrected words are
 * put back in their places. If the word count changes, the correction is not used.
 */
export function wordsToCheck(q) {
  const tokens = q.split(/\s+/).filter(Boolean);
  const positions = tokens.flatMap((t, i) => (/^[a-z][a-z'-]{3,}$/i.test(t) ? [i] : []));
  return { tokens, positions };
}

export function putBack({ tokens, positions }, corrected) {
  const words = corrected.split(/\s+/).filter(Boolean);
  if (words.length !== positions.length) return null;
  const out = [...tokens];
  positions.forEach((pos, k) => {
    out[pos] = words[k];
  });
  return out.join(' ');
}

export function makeSpeller({ fetchImpl = fetch, timeoutMs = 5000, ncbi = {}, minIntervalMs } = {}) {
  // NCBI allows 3 requests a second without an API key, 10 with one.
  const gap = minIntervalMs ?? (ncbi.apiKey ? 110 : 350);
  let nextNcbiSlot = 0;
  const ncbiTurn = async () => {
    const now = Date.now();
    const at = Math.max(now, nextNcbiSlot);
    nextNcbiSlot = at + gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  };

  async function get(url, { paced = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      if (paced) await ncbiTurn();
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return res;
      if (res.status === 429 && attempt === 0) continue; // too fast: wait for the next slot, once
      throw new Error(`${new URL(url).host} returned HTTP ${res.status}`);
    }
  }

  async function fromNcbi(q) {
    const words = wordsToCheck(q);
    if (!words.positions.length) return null;
    const params = new URLSearchParams({ db: 'pubmed', term: words.positions.map((i) => words.tokens[i]).join(' '), tool: ncbi.tool || 'articlesaboutme' });
    if (ncbi.email) params.set('email', ncbi.email);
    if (ncbi.apiKey) params.set('api_key', ncbi.apiKey);
    const xml = await (await get(`${ESPELL}?${params}`, { paced: true })).text();
    const corrected = xml.match(/<CorrectedQuery>([^<]*)<\/CorrectedQuery>/)?.[1]?.trim();
    return corrected ? putBack(words, decode(corrected)) : null;
  }

  async function fromRxNorm(q) {
    const json = await (await get(`${RXNORM}?${new URLSearchParams({ name: q })}`)).json();
    return json?.suggestionGroup?.suggestionList?.suggestion ?? [];
  }

  /** Other spellings to try instead of `q`, closest first. One service failing is fine. */
  async function suggestions(q) {
    const [ncbiResult, rxResult] = await Promise.allSettled([fromNcbi(q), fromRxNorm(q)]);
    if (ncbiResult.status === 'rejected' && rxResult.status === 'rejected') throw ncbiResult.reason;
    const found = [ncbiResult.value, ...(rxResult.value ?? [])].filter(Boolean);
    const key = (s) => s.toLowerCase().trim();
    const seen = new Set([key(q)]);
    return found
      .filter((s) => !seen.has(key(s)) && seen.add(key(s)))
      .map((s) => ({ s, distance: editDistance(key(q), key(s)) }))
      .sort((a, b) => a.distance - b.distance)
      .map(({ s }) => s);
  }

  return { suggestions };
}
