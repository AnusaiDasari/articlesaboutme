import assert from 'node:assert/strict';
import test from 'node:test';
import { brandQuery, listNames, makeDrugNames } from '../src/drugs.js';
import { fakeDrugs, fakeTrials, startTestApp } from './helpers.js';

const resultIds = (page) => [...page.matchAll(/<h2><a href="https:\/\/clinicaltrials\.gov\/study\/(NCT\d+)"/g)].map((m) => m[1]);

test('a brand name is searched together with its generic name, and the page says so', async (t) => {
  const trials = fakeTrials();
  const ctx = await startTestApp({ trials });
  t.after(ctx.close);
  const page = await (await ctx.get('/search?q=Ozempic')).text();
  assert.match(page, /<strong>Ozempic<\/strong> is a brand name for <strong>semaglutide<\/strong>\. Showing studies that use either name\./);
  assert.match(page, /862 studies on ClinicalTrials\.gov/);
  assert.deepEqual(resultIds(page), ['NCT01000004', 'NCT01000005']);
  assert.match(page, /value="Ozempic"/); // the search box keeps what was typed
  assert.match(page, /href="\/search\?exact=1&amp;q=Ozempic">Search only for “Ozempic”/);
  assert.deepEqual(trials.searchCalls, [{ q: 'Ozempic OR semaglutide', textOnly: true }]);
});

test('a combination brand names every ingredient', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const page = await (await ctx.get('/search?q=biktarvy')).text();
  assert.match(page, /is a brand name for <strong>bictegravir, emtricitabine and tenofovir alafenamide together<\/strong>/);
  assert.deepEqual(resultIds(page), ['NCT04244448']);
});

test('"search only for what I typed" searches the brand alone, in the whole study record', async (t) => {
  const trials = fakeTrials();
  const ctx = await startTestApp({ trials });
  t.after(ctx.close);
  const page = await (await ctx.get('/search?exact=1&q=Ozempic')).text();
  assert.doesNotMatch(page, /is a brand name for/);
  assert.deepEqual(resultIds(page), ['NCT01000004']);
  assert.deepEqual(trials.searchCalls, [{ q: 'Ozempic', textOnly: true }]);
});

test('a generic drug name is searched in the whole study record, with no note', async (t) => {
  const trials = fakeTrials();
  const ctx = await startTestApp({ trials });
  t.after(ctx.close);
  const page = await (await ctx.get('/search?q=levocetirizine')).text();
  assert.match(page, /86 studies on ClinicalTrials\.gov/);
  assert.doesNotMatch(page, /is a brand name for|Showing results for|Medical term for/);
  assert.deepEqual(trials.searchCalls, [{ q: 'levocetirizine', textOnly: true }]);
});

test('a condition still uses the condition search', async (t) => {
  const trials = fakeTrials();
  const ctx = await startTestApp({ trials });
  t.after(ctx.close);
  await ctx.get('/search?q=type%202%20diabetes');
  assert.deepEqual(trials.searchCalls, [{ q: 'type 2 diabetes' }]);
});

test('a misspelled brand is corrected, then searched with its generic name', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const page = await (await ctx.get('/search?q=ozempik')).text();
  assert.match(page, /Showing results for <strong>ozempic<\/strong>, the closest spelling we found/);
  assert.match(page, /<strong>Ozempic<\/strong> is a brand name for <strong>semaglutide<\/strong>/);
  assert.match(page, /862 studies/);
});

test('if RxNorm is down, the name is searched as typed', async (t) => {
  const ctx = await startTestApp({ drugs: fakeDrugs({ down: true }) });
  t.after(ctx.close);
  const res = await ctx.get('/search?q=Ozempic');
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.doesNotMatch(page, /is a brand name for/);
  assert.deepEqual(resultIds(page), ['NCT01000004']);
});

test('brandQuery quotes multi-word names and needs every ingredient of a combination', () => {
  assert.equal(brandQuery({ query: 'xyzal', ingredients: ['levocetirizine'] }), 'xyzal OR levocetirizine');
  assert.equal(brandQuery({ query: 'Zyrtec-D', ingredients: ['cetirizine', 'pseudoephedrine'] }), '"Zyrtec-D" OR (cetirizine AND pseudoephedrine)');
  assert.equal(
    brandQuery({ query: 'biktarvy', ingredients: ['bictegravir', 'emtricitabine', 'tenofovir alafenamide'] }),
    'biktarvy OR (bictegravir AND emtricitabine AND "tenofovir alafenamide")',
  );
  assert.equal(listNames(['a']), 'a');
  assert.equal(listNames(['a', 'b']), 'a and b');
  assert.equal(listNames(['a', 'b', 'c']), 'a, b and c');
});

test('lookUp tells brand names (BN) from generic names (IN, PIN) and other words', async () => {
  const rx = {
    '/rxcui.json?name=Xyzal&search=0': { idGroup: { rxnormId: ['398335'] } },
    '/rxcui/398335/properties.json': { properties: { tty: 'BN', name: 'Xyzal' } },
    '/rxcui/398335/related.json?tty=IN': { relatedGroup: { conceptGroup: [{ tty: 'IN', conceptProperties: [{ name: 'levocetirizine' }] }] } },
    '/rxcui.json?name=levocetirizine&search=0': { idGroup: { rxnormId: ['356887'] } },
    '/rxcui/356887/properties.json': { properties: { tty: 'IN', name: 'levocetirizine' } },
    '/rxcui.json?name=breast+cancer&search=0': { idGroup: {} },
  };
  const fetchImpl = async (url) => {
    const body = rx[url.replace('https://rxnav.nlm.nih.gov/REST', '')];
    return body ? Response.json(body) : new Response('not found', { status: 404 });
  };
  const drugs = makeDrugNames({ fetchImpl });
  assert.deepEqual(await drugs.lookUp('Xyzal'), { kind: 'brand', query: 'Xyzal', name: 'Xyzal', ingredients: ['levocetirizine'] });
  assert.deepEqual(await drugs.lookUp('levocetirizine'), { kind: 'generic', query: 'levocetirizine', name: 'levocetirizine' });
  assert.equal(await drugs.lookUp('breast cancer'), null);
  assert.equal(await drugs.lookUp('12345'), null); // no letters: not looked up
});
