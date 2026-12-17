// Fixes for the gaps found in the December 17 review.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runAlertCheck } from '../src/alerts.js';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { makePubmedClient } from '../src/pubmed.js';
import { makeTrialsClient, parseNctList, plainSearchWords } from '../src/trials.js';
import { rateLimitKey } from '../src/util.js';
import { fakePubmed, fakeTrials, linkIn, quietLog, startTestApp, tokenOf } from './helpers.js';

const EMAIL = 'test@example.com';

async function signUp(ctx, nctNumbers = 'NCT04244448', email = EMAIL) {
  await ctx.post('/subscribe', { nctNumbers, email });
  return linkIn(ctx.mailer.sent.at(-1).text, '/confirm');
}

async function alertEmailUnsubPath(ctx) {
  const pubmed = fakePubmed({ NCT04244448: ['36322475'] });
  const confirmPath = await signUp(ctx);
  await ctx.post('/confirm', { t: tokenOf(confirmPath) });
  const deps = { db: ctx.db, mailer: ctx.mailer, pubmed, trials: ctx.trials, tokens: ctx.tokens, config: ctx.config, log: quietLog };
  await runAlertCheck(deps);
  const header = ctx.mailer.sent.at(-1).headers['List-Unsubscribe'];
  return new URL(header.slice(1, -1)).pathname + new URL(header.slice(1, -1)).search;
}

test('one-click unsubscribe works with a multipart body or no body (mail apps send both)', async (t) => {
  for (const body of ['multipart', 'empty']) {
    const ctx = await startTestApp();
    t.after(ctx.close);
    const unsubPath = await alertEmailUnsubPath(ctx);
    const init = { method: 'POST', redirect: 'manual' };
    if (body === 'multipart') {
      const form = new FormData();
      form.set('List-Unsubscribe', 'One-Click');
      init.body = form;
    }
    const res = await fetch(ctx.base + unsubPath, init);
    assert.equal(res.status, 200, body);
    assert.equal(await res.text(), 'Unsubscribed');
    assert.equal(ctx.db.listByEmail(EMAIL)[0].status, 'unsubscribed', body);
  }
});

test('an old confirmation link after stopping alerts shows a page, not an error', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const confirmPath = await signUp(ctx, 'NCT04244448, NCT01735383');
  await ctx.post('/confirm', { t: tokenOf(confirmPath) });
  const [a, b] = ctx.db.listByEmail(EMAIL);

  ctx.db.unsubscribe(a.id);
  let res = await ctx.get(confirmPath);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /You&#39;re subscribed[\s\S]*NCT04244448|You're subscribed/);

  ctx.db.unsubscribe(b.id);
  res = await ctx.get(confirmPath);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /These alerts are stopped/);
  res = await ctx.post('/confirm', { t: tokenOf(confirmPath) });
  assert.match(await res.text(), /These alerts are stopped/);
});

test('opening a confirmation link again does not start another PubMed check', async (t) => {
  const pubmed = fakePubmed({ NCT04244448: ['36322475'] });
  const ctx = await startTestApp({ pubmed });
  t.after(ctx.close);
  const confirmPath = await signUp(ctx);
  await ctx.post('/confirm', { t: tokenOf(confirmPath) });
  await ctx.app.locals.background;
  const calls = pubmed.findCalls;
  for (let i = 0; i < 3; i++) {
    const res = await ctx.post('/confirm', { t: tokenOf(confirmPath) });
    assert.doesNotMatch(await res.text(), /on their way/);
  }
  await ctx.app.locals.background;
  assert.equal(pubmed.findCalls, calls);
});

test('forms sent from another site are refused; forms from this site work', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const form = { nctNumbers: 'NCT04244448', email: EMAIL };
  let res = await ctx.post('/subscribe', form, { 'sec-fetch-site': 'cross-site' });
  assert.equal(res.status, 403);
  res = await ctx.post('/subscribe', form, { origin: 'https://evil.example' });
  assert.equal(res.status, 403);
  assert.equal(ctx.mailer.sent.length, 0);

  res = await ctx.post('/subscribe', form, { origin: ctx.config.baseUrl, 'sec-fetch-site': 'same-origin' });
  assert.equal(res.status, 200);
  res = await ctx.post('/subscribe', { ...form, email: 'b@example.com' }, { origin: ctx.base });
  assert.equal(res.status, 200);
  assert.equal(ctx.mailer.sent.length, 2);
});

test('the per-address limit counts name+tag@ addresses together', async (t) => {
  assert.equal(rateLimitKey('victim+1@example.com'), 'victim@example.com');
  assert.equal(rateLimitKey('a+b+c@x.org'), 'a@x.org');
  const ctx = await startTestApp({ emailLimit: 2 });
  t.after(ctx.close);
  for (const email of ['victim@example.com', 'victim+1@example.com']) {
    assert.equal((await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email })).status, 200);
  }
  assert.equal((await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: 'victim+2@example.com' })).status, 429);
});

test('a site-wide cap stops a flood of sign-up emails from many addresses', async (t) => {
  const ctx = await startTestApp({ env: { RATE_LIMIT_SIGNUP_EMAILS: '2' } });
  t.after(ctx.close);
  for (const email of ['a@example.com', 'b@example.com']) {
    assert.equal((await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email })).status, 200);
  }
  assert.equal((await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: 'c@example.com' })).status, 429);
  assert.equal(ctx.mailer.sent.length, 2);
});

test('the built-in secret is refused when the site has a real address', () => {
  assert.throws(() => loadConfig({ BASE_URL: 'https://articlesaboutme.org' }), /set APP_SECRET/);
  assert.doesNotThrow(() => loadConfig({ BASE_URL: 'http://localhost:3000' }));
  assert.doesNotThrow(() => loadConfig({}));
  assert.doesNotThrow(() => loadConfig({ BASE_URL: 'https://articlesaboutme.org', APP_SECRET: 'a-real-secret' }));
});

test('searches are rate-limited per visitor', async (t) => {
  const ctx = await startTestApp({ env: { RATE_LIMIT_SEARCHES: '2' } });
  t.after(ctx.close);
  assert.equal((await ctx.get('/search?q=diabetes')).status, 200);
  assert.equal((await ctx.get('/search?q=diabetes')).status, 200);
  assert.equal((await ctx.get('/search?q=diabetes')).status, 429);
});

test('a search ClinicalTrials.gov cannot read retries with the plain words, or says so', async (t) => {
  assert.equal(plainSearchWords('"breast cancer'), 'breast cancer');
  assert.equal(plainSearchWords('breast cancer)'), 'breast cancer');
  assert.equal(plainSearchWords('cancer OR'), 'cancer');
  assert.equal(plainSearchWords('AND'), '');
  const trials = fakeTrials();
  const search = trials.searchStudies.bind(trials);
  trials.searchStudies = async (q, opts) => {
    if (/["()]|\b(AND|OR|NOT)\b/.test(q)) throw Object.assign(new Error('ClinicalTrials.gov returned HTTP 400'), { status: 400 });
    return search(q, opts);
  };
  const ctx = await startTestApp({ trials });
  t.after(ctx.close);
  let res = await ctx.get(`/search?q=${encodeURIComponent('"breast cancer')}`);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/search?q=breast+cancer');
  res = await ctx.get('/search?q=AND');
  assert.equal(res.status, 400);
  assert.match(await res.text(), /couldn&#39;t read that search/);
});

test('a trial ID ClinicalTrials.gov rejects (NCT00000000) counts as not found', async () => {
  const client = makeTrialsClient({ fetchImpl: async () => new Response('bad', { status: 400 }) });
  assert.equal(await client.getTrial('NCT00000000'), null);
  const down = makeTrialsClient({ fetchImpl: async () => new Response('down', { status: 503 }) });
  await assert.rejects(down.getTrial('NCT04244448'), /HTTP 503/);
});

test('trial IDs typed with a space or dash are read', async (t) => {
  assert.deepEqual(parseNctList('NCT 01735383, nct-04244448').valid, ['NCT01735383', 'NCT04244448']);
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.get(`/search?q=${encodeURIComponent('NCT 01735383')}`);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/subscribe?nct=NCT01735383');
});

test('PubMed "too many requests" is retried', async () => {
  let calls = 0;
  const client = makePubmedClient({
    minIntervalMs: 0,
    retryDelayMs: 1,
    fetchImpl: async () => (++calls < 3 ? new Response('', { status: 429 }) : Response.json({ esearchresult: { idlist: ['1'] } })),
  });
  assert.deepEqual(await client.findPmidsForTrial('NCT04244448'), ['1']);
  assert.equal(calls, 3);
});

test('a database error on one trial does not stop the daily check for the others', async () => {
  const db = openDb(':memory:');
  for (const nctId of ['NCT01735383', 'NCT04244448']) {
    db.upsertTrial({ nctId, title: nctId });
    const { id } = db.createOrRefreshPending(EMAIL, nctId);
    db.confirm([id]);
  }
  const brokenDb = { ...db, setTrialChecked(nctId) { if (nctId === 'NCT01735383') throw new Error('database is locked'); } };
  const { makeMailer } = await import('../src/mailer.js');
  const config = loadConfig({ APP_SECRET: 'test-secret', MAIL_TRANSPORT: 'memory' });
  const mailer = makeMailer(config.mail);
  const { makeTokens } = await import('../src/tokens.js');
  const stats = await runAlertCheck({
    db: brokenDb, mailer, pubmed: fakePubmed({ NCT01735383: ['1'], NCT04244448: ['2'] }), trials: fakeTrials(),
    tokens: makeTokens(config.secret), config, log: quietLog,
  });
  assert.equal(stats.emailsSent, 1);
  assert.match(stats.errors.join(), /NCT01735383: database is locked/);
});

test('the database waits for a lock held by another process instead of failing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aam-lock-'));
  const file = path.join(dir, 'lock.db');
  openDb(file).close();
  const holder = spawn(process.execPath, ['-e', `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(${JSON.stringify(file)});
    db.exec('BEGIN IMMEDIATE');
    console.log('locked');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
    db.exec('COMMIT');`]);
  await new Promise((resolve) => holder.stdout.once('data', resolve));
  const db = openDb(file);
  const started = Date.now();
  db.upsertTrial({ nctId: 'NCT04244448', title: 'x' }); // would throw "database is locked" without the wait
  assert.ok(Date.now() - started >= 200, 'waited for the other process');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the check-your-email page explains the email for an address that is already subscribed', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: EMAIL });
  assert.match(await res.text(), /Already subscribed\? Then the email says so instead/);
  assert.match(ctx.mailer.sent.at(-1).text, /You won't get alerts unless you confirm/);
});

test('each Stop button on My alerts names its trial for screen readers', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  await ctx.post('/confirm', { t: tokenOf(await signUp(ctx)) });
  const manage = `/manage?t=${ctx.tokens.sign('manage', ctx.db.listByEmail(EMAIL)[0].id, 3600)}`;
  assert.match(await (await ctx.get(manage)).text(), /aria-label="Stop alerts for NCT04244448"/);
});
