import assert from 'node:assert/strict';
import test from 'node:test';
import { editDistance, makeSpeller, putBack, wordsToCheck } from '../src/spelling.js';
import { fakeSpeller, fakeTrials, startTestApp } from './helpers.js';

const resultIds = (page) => [...page.matchAll(/<h2><a href="https:\/\/clinicaltrials\.gov\/study\/(NCT\d+)"/g)].map((m) => m[1]);

test('a misspelled search shows the closest spelling\'s studies, and says so', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const page = await (await ctx.get('/search?q=levocitrizine')).text();
  assert.match(page, /Showing results for <strong>levocetirizine<\/strong>, the closest spelling we found/);
  assert.match(page, /86 studies on ClinicalTrials\.gov/);
  assert.deepEqual(resultIds(page), ['NCT01000002', 'NCT01000003']);
  assert.match(page, /value="levocetirizine"/); // the search box shows the spelling used
  assert.match(page, /href="\/search\?exact=1&amp;q=levocitrizine">Search only for “levocitrizine”/);
});

test('"search only for what I typed" skips the spelling check', async (t) => {
  const speller = fakeSpeller();
  const ctx = await startTestApp({ speller });
  t.after(ctx.close);
  const page = await (await ctx.get('/search?exact=1&q=levocitrizine')).text();
  assert.doesNotMatch(page, /Showing results for/);
  assert.deepEqual(resultIds(page), ['NCT01000001']);
  assert.match(page, /<p class="count">1 study on ClinicalTrials\.gov\.<\/p>/);
  assert.equal(speller.calls.length, 0);
});

test('no suggestion, or a suggestion that finds no more studies, leaves the search as typed', async (t) => {
  const speller = fakeSpeller();
  const trials = fakeTrials();
  const ctx = await startTestApp({ speller, trials });
  t.after(ctx.close);
  assert.doesNotMatch(await (await ctx.get('/search?q=type%202%20diabetes')).text(), /Showing results for/); // no suggestion
  const page = await (await ctx.get('/search?q=zzzz')).text(); // suggestion "zzzzz" finds 0 studies
  assert.doesNotMatch(page, /Showing results for/);
  assert.deepEqual(trials.countCalls, ['zzzzz']);
});

test('if the spelling services are down, the original results still show', async (t) => {
  const ctx = await startTestApp({ speller: fakeSpeller({ down: true }) });
  t.after(ctx.close);
  const res = await ctx.get('/search?q=levocitrizine');
  assert.equal(res.status, 200);
  assert.deepEqual(resultIds(await res.text()), ['NCT01000001']);
});

test('editDistance counts a swap of two neighbouring letters as one edit', () => {
  assert.equal(editDistance('metfromin', 'metformin'), 1);
  assert.equal(editDistance('metfromin', 'merbromin'), 2);
  assert.equal(editDistance('levocitrizine', 'levocetirizine'), 2);
  assert.equal(editDistance('same', 'same'), 0);
});

test('only plain words go to NCBI; numbers and codes stay where they were', () => {
  const words = wordsToCheck('diabetis type 2 HER2 covid-19');
  assert.deepEqual(words.positions, [0, 1]); // "diabetis", "type"
  assert.equal(putBack(words, 'diabetes type'), 'diabetes type 2 HER2 covid-19');
  assert.equal(putBack(words, 'diabetes'), null); // a dropped word means the correction is not trusted
});

test('the speller merges NCBI and RxNorm, closest first, and retries NCBI once when told to slow down', async () => {
  let espellCalls = 0;
  const fetchImpl = async (url) => {
    if (url.includes('espell')) {
      espellCalls++;
      if (espellCalls === 1) return new Response('slow down', { status: 429 });
      return new Response('<eSpellResult><Query>metfromin</Query><CorrectedQuery>metformin</CorrectedQuery></eSpellResult>');
    }
    return Response.json({ suggestionGroup: { suggestionList: { suggestion: ['merbromin', 'metformin'] } } });
  };
  const speller = makeSpeller({ fetchImpl, minIntervalMs: 0 });
  assert.deepEqual(await speller.suggestions('metfromin'), ['metformin', 'merbromin']);
  assert.equal(espellCalls, 2);
});

test('one spelling service failing is fine; both failing is an error the page can ignore', async () => {
  const rxOnly = makeSpeller({
    minIntervalMs: 0,
    fetchImpl: async (url) => (url.includes('espell') ? new Response('', { status: 500 }) : Response.json({ suggestionGroup: { suggestionList: { suggestion: ['levocetirizine'] } } })),
  });
  assert.deepEqual(await rxOnly.suggestions('levocitrizine'), ['levocetirizine']);
  const none = makeSpeller({ minIntervalMs: 0, fetchImpl: async () => new Response('', { status: 503 }) });
  await assert.rejects(none.suggestions('levocitrizine'), /HTTP 503/);
});
