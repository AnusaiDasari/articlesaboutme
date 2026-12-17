// NLM Medical Subject Headings (MeSH) lookup, public, no key:
// https://id.nlm.nih.gov/mesh/  Entry terms are the other names for a descriptor.
import { readableMeshLabel } from './conditions.js';

export function makeMeshClient({ fetchImpl = fetch, ttlMs = 24 * 3600 * 1000 } = {}) {
  const cache = new Map();

  /** Other names for a MeSH descriptor, e.g. D003924 -> ["Adult-Onset Diabetes Mellitus", ...]. */
  async function synonyms(descriptorId) {
    if (!/^D\d+$/.test(String(descriptorId))) return [];
    const hit = cache.get(descriptorId);
    if (hit && hit.expires > Date.now()) return hit.value;

    const url = `https://id.nlm.nih.gov/mesh/lookup/details?descriptor=${descriptorId}&includes=terms`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`MeSH returned HTTP ${res.status}`);
    const json = await res.json();
    const value = (json.terms ?? []).filter((t) => !t.preferred).map((t) => readableMeshLabel(t.label));

    cache.set(descriptorId, { value, expires: Date.now() + ttlMs });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return value;
  }

  return { synonyms };
}
