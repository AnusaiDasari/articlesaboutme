import assert from 'node:assert/strict';
import { test } from 'node:test';
import nodemailer from 'nodemailer';
import { runAlertCheck } from '../src/alerts.js';
import { SEARCH_SAMPLE } from '../src/trials.js';
import { isValidEmail } from '../src/util.js';
import { fakePubmed, quietLog, startTestApp } from './helpers.js';

const EMAIL = 'test@example.com';

test('an accepted address is delivered to exactly that address', async () => {
  const transport = nodemailer.createTransport({ jsonTransport: true });
  for (const good of ['a@example.com', "o'neil+trials@mail.example.co.uk", 'a_b-c.d@example.org', 'josé@exämple.de']) {
    assert.ok(isValidEmail(good), good);
    const { envelope } = await transport.sendMail({ from: 'x@example.com', to: good, text: 'x' });
    assert.equal(envelope.to.length, 1);
    assert.equal(envelope.to[0].split('@')[0], good.split('@')[0]);
  }
  for (const bad of ['', 'a', 'a@b', 'a@b..com', 'x:v@example.com', '(x)v@example.com', '"x"v@example.com', 'v@example.com(x)', 'a@b.com,c@d.com', 'a b@c.com']) {
    assert.ok(!isValidEmail(bad), bad);
  }
});

test('My alerts answers the same, without waiting for the email, whether or not the address has alerts', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  ctx.db.upsertTrial({ nctId: 'NCT04244448' });
  ctx.db.importActive(EMAIL, 'NCT04244448');
  const ask = async (email) => {
    const res = await ctx.post('/subscriptions', { email });
    return { status: res.status, page: (await res.text()).replaceAll(email, '') };
  };
  const unknown = await ask('nobody@example.com');

  let calls = 0;
  let finish;
  ctx.mailer.send = () => {
    calls += 1;
    return new Promise((resolve) => { finish = resolve; }); // a mail server that has not answered yet
  };
  assert.deepEqual(await ask(EMAIL), unknown);
  finish();
  ctx.mailer.send = async () => {
    calls += 1;
    throw new Error('mail server down');
  };
  assert.deepEqual(await ask(EMAIL), unknown);
  assert.equal(calls, 2);
});

/** A registry where each search term finds a given number of studies. */
const registry = (cond, text) => ({
  searchStudies: async (q) => ({ matchedBy: q in cond ? 'condition' : 'text', total: cond[q] ?? text[q], studies: [] }),
  countStudies: async (q) => text[q] ?? 0,
});
const spellerFor = (map) => ({ calls: 0, async suggestions(q) { this.calls += 1; return map[q] ?? []; } });

test('spelling: judged by how many more studies the correction finds, not by a fixed count', async (t) => {
  const speller = spellerFor({ asthmma: ['asthma'], raredisease: ['otherdisease'] });
  // "raredisease": 30 as a condition, 60 in the whole record; the suggestion's 90 is not twice 60.
  const trials = registry({ asthmma: SEARCH_SAMPLE - 1, raredisease: 30, common: SEARCH_SAMPLE }, { asthmma: SEARCH_SAMPLE, asthma: 5000, raredisease: 60, otherdisease: 90 });
  const ctx = await startTestApp({ trials, speller, drugs: null });
  t.after(ctx.close);
  const search = async (q) => (await ctx.get(`/search?q=${q}`)).text();
  assert.match(await search('asthmma'), /Showing results for <strong>asthma<\/strong>/);
  assert.doesNotMatch(await search('raredisease'), /Showing results for/);
  const before = speller.calls;
  await search('common'); // plenty of studies: nothing to check
  assert.equal(speller.calls, before);
});

test('alert job looks up only the articles somebody has not been sent', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  ctx.db.upsertTrial({ nctId: 'NCT01735383' });
  ctx.db.markSent(ctx.db.importActive(EMAIL, 'NCT01735383'), ['1', '2', '3']);
  const pubmed = fakePubmed({ NCT01735383: ['1', '2', '3', '4'] });
  const asked = [];
  const summaries = pubmed.summaries.bind(pubmed);
  pubmed.summaries = (pmids) => { asked.push(pmids); return summaries(pmids); };
  const run = () => runAlertCheck({ ...ctx, pubmed, log: quietLog });
  assert.equal((await run()).articlesSent, 1);
  assert.equal((await run()).articlesSent, 0);
  assert.deepEqual(asked, [['4']]);
});
