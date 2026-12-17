import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { makeMailer } from '../src/mailer.js';
import { makeTokens } from '../src/tokens.js';

export const BASE_URL = 'http://aam.test';
export const quietLog = { info() {}, warn() {}, error() {} };

export const TRIALS = {
  NCT04244448: {
    nctId: 'NCT04244448',
    title: 'Bioequivalence of Solid/Crushed/Dissolved Forms of Biktarvy',
    status: 'COMPLETED',
    resultPmids: ['36322475'],
  },
  NCT01735383: {
    nctId: 'NCT01735383',
    title: 'Bioequivalence Study of Etodolac Tablet USP 500 mg Under Fed Condition',
    status: 'COMPLETED',
    resultPmids: [],
  },
};

/** Stands in for ClinicalTrials.gov. Set `.down = true` to simulate an outage. */
export function fakeTrials(data = TRIALS) {
  return {
    down: false,
    async getTrial(nctId) {
      if (this.down) throw new Error('ClinicalTrials.gov returned HTTP 503');
      return data[nctId] ? { ...data[nctId] } : null;
    },
    countCalls: [],
    async countStudies(q) {
      this.countCalls.push(q);
      if (this.down) throw new Error('ClinicalTrials.gov returned HTTP 503');
      return LEVO[q.toLowerCase()]?.total ?? 0;
    },
    searchCalls: [],
    async searchStudies(q, opts = {}) {
      if (this.down) throw new Error('ClinicalTrials.gov returned HTTP 503');
      this.searchCalls.push({ q, ...opts });
      if (/diabetes/i.test(q)) return { matchedBy: 'condition', total: DIABETES_STUDIES.length, studies: DIABETES_STUDIES };
      if (LEVO[q.toLowerCase()]) return { matchedBy: 'text', ...LEVO[q.toLowerCase()] };
      const studies = Object.values(data)
        .filter((t) => t.title.toLowerCase().includes(q.toLowerCase()))
        .map((t) => ({ ...t, phases: ['PHASE1'], conditions: ['HIV'], conditionMeshes: [], conditionAncestors: [], interventionMeshes: [] }));
      return { matchedBy: 'text', total: studies.length, studies };
    },
  };
}

/** The misspelling finds 1 study on ClinicalTrials.gov; the right spelling finds 86. */
const levoStudy = (n, title) => ({ nctId: `NCT0100000${n}`, title, status: 'COMPLETED', phases: ['PHASE4'], conditions: ['Allergic Rhinitis'], conditionMeshes: [], conditionAncestors: [], interventionMeshes: ['Levocetirizine'] });
const LEVO = {
  levocitrizine: { total: 1, studies: [levoStudy(1, 'Levocitrizine in hay fever (misspelled by its sponsor)')] },
  levocetirizine: { total: 86, studies: [levoStudy(2, 'Levocetirizine for allergic rhinitis'), levoStudy(3, 'Levocetirizine in chronic urticaria')] },
  // Drug names: the registry finds few studies by brand alone, more with the generic name.
  ozempic: { total: 1, studies: [levoStudy(4, 'Ozempic and weight in adults')] },
  'ozempic or semaglutide': { total: 862, studies: [levoStudy(4, 'Ozempic and weight in adults'), levoStudy(5, 'Semaglutide in heart failure')] },
  'xyzal or levocetirizine': { total: 86, studies: [levoStudy(2, 'Levocetirizine for allergic rhinitis'), levoStudy(3, 'Levocetirizine in chronic urticaria')] },
  'biktarvy or (bictegravir and emtricitabine and "tenofovir alafenamide")': {
    total: 143,
    studies: [{ ...levoStudy(6, 'Bioequivalence of Solid/Crushed/Dissolved Forms of Biktarvy'), nctId: 'NCT04244448', conditions: ['HIV'] }],
  },
};

/** Stands in for RxNorm's drug-name lookup. */
export function fakeDrugs({ down = false } = {}) {
  const names = {
    ozempic: { kind: 'brand', name: 'Ozempic', ingredients: ['semaglutide'] },
    xyzal: { kind: 'brand', name: 'Xyzal', ingredients: ['levocetirizine'] },
    biktarvy: { kind: 'brand', name: 'Biktarvy', ingredients: ['bictegravir', 'emtricitabine', 'tenofovir alafenamide'] },
    levocetirizine: { kind: 'generic', name: 'levocetirizine' },
    semaglutide: { kind: 'generic', name: 'semaglutide' },
  };
  return {
    calls: [],
    async lookUp(q) {
      this.calls.push(q);
      if (down) throw new Error('rxnav.nlm.nih.gov returned HTTP 503');
      const d = names[q.trim().toLowerCase()];
      return d ? { query: q.trim(), ...d } : null;
    },
  };
}

/** Stands in for NCBI ESpell and RxNorm. */
export function fakeSpeller({ down = false } = {}) {
  return {
    calls: [],
    async suggestions(q) {
      this.calls.push(q);
      if (down) throw new Error('eutils.ncbi.nlm.nih.gov returned HTTP 503');
      return { levocitrizine: ['levocetirizine'], zzzz: ['zzzzz'], ozempik: ['ozempic'] }[q.toLowerCase()] ?? [];
    },
  };
}

const T2D = { id: 'D003924', term: 'Diabetes Mellitus, Type 2' };
const ANCESTORS = ['Diabetes Mellitus', 'Metabolic Diseases', 'Endocrine System Diseases'];
const study = (n, extra) => ({
  nctId: `NCT0000000${n}`,
  title: `Study ${n}`,
  status: 'RECRUITING',
  phases: ['PHASE3'],
  conditions: [],
  conditionMeshes: [],
  conditionAncestors: [],
  interventionMeshes: [],
  ...extra,
});

/** In ClinicalTrials.gov's relevance order. */
export const DIABETES_STUDIES = [
  study(1, { title: 'Kidney disease in people with diabetes', conditions: ['Diabetic Nephropathy'], conditionMeshes: [{ id: 'D003928', term: 'Diabetic Nephropathies' }], conditionAncestors: ['Diabetes Mellitus'], interventionMeshes: ['Metformin'] }),
  study(2, { title: 'Exercise for type 2 diabetes', conditions: ['Type 2 Diabetes'], conditionMeshes: [T2D], conditionAncestors: ANCESTORS }),
  study(3, { title: 'Metformin in type 2 diabetes', conditions: ['Type 2 Diabetes'], conditionMeshes: [T2D], conditionAncestors: ANCESTORS, interventionMeshes: ['Metformin'] }),
  study(4, { title: 'Semaglutide vs placebo', conditions: ['NIDDM'], conditionMeshes: [T2D], conditionAncestors: ANCESTORS, interventionMeshes: ['Semaglutide', 'Placebos'] }),
  study(5, { title: 'Metformin and sleep', conditions: ['Type 2 Diabetes'], conditionMeshes: [T2D], conditionAncestors: ANCESTORS, interventionMeshes: ['Metformin', 'Semaglutide'] }),
];

/** Stands in for NLM MeSH. */
export function fakeMesh({ down = false } = {}) {
  return {
    async synonyms(id) {
      if (down) throw new Error('MeSH returned HTTP 503');
      return id === 'D003924' ? ['Adult-Onset Diabetes Mellitus', 'Type II Diabetes Mellitus', 'Type 2 Diabetes Mellitus'] : [];
    },
  };
}

/** Stands in for PubMed. `map` is { NCT id: [pmids] } and can be changed between runs. */
export function fakePubmed(map = {}) {
  return {
    map,
    summaryCalls: 0,
    findCalls: 0,
    async findPmidsForTrial(nctId) {
      this.findCalls += 1;
      return [...(this.map[nctId] ?? [])];
    },
    async summaries(pmids) {
      this.summaryCalls += 1;
      return pmids.map((pmid) => ({
        pmid,
        title: `Article ${pmid}`,
        journal: 'Journal of Tests',
        pubdate: '2026 Dec',
        sortdate: `2026/12/${String(pmid).slice(-2).padStart(2, '0')} 00:00`,
      }));
    },
  };
}

export async function startTestApp({ ipLimit = 1000, emailLimit = 1000, trials = fakeTrials(), mesh = fakeMesh(), speller = fakeSpeller(), drugs = fakeDrugs(), pubmed = null, env = {} } = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_SECRET: 'test-secret',
    MAIL_TRANSPORT: 'memory',
    BASE_URL,
    RATE_LIMIT_PER_IP: String(ipLimit),
    RATE_LIMIT_PER_EMAIL: String(emailLimit),
    ...env,
  });
  const db = openDb(':memory:');
  const mailer = makeMailer(config.mail);
  const tokens = makeTokens(config.secret);
  const app = createApp({ config, db, mailer, trials, tokens, mesh, speller, drugs, pubmed, log: quietLog });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  return {
    app,
    config,
    db,
    mailer,
    tokens,
    trials,
    get: (path) => fetch(base + path, { redirect: 'manual' }),
    post: (path, form, headers = {}) => fetch(base + path, { method: 'POST', body: new URLSearchParams(form), headers, redirect: 'manual' }),
    base,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

/** Finds the first link to `pathPrefix` in an email's text and returns it as a local path. */
export function linkIn(text, pathPrefix) {
  const match = text.match(new RegExp(`${BASE_URL.replace(/\./g, '\\.')}(${pathPrefix}[^\\s"<]*)`));
  return match ? match[1] : null;
}

export const tokenOf = (path) => new URL(path, BASE_URL).searchParams.get('t');
