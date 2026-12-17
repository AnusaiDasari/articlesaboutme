import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRAP_FIELD } from '../src/views.js';
import { fakeMesh, fakeTrials, startTestApp } from './helpers.js';

test('rejects badly formatted trial IDs and bad emails, and keeps what was typed', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.post('/subscribe', { nctNumbers: 'XYZ, NCT123', email: 'not-an-email' });
  assert.equal(res.status, 400);
  const page = await res.text();
  assert.match(page, /Not a valid trial ID: XYZ, NCT123/);
  assert.match(page, /Enter a valid email address/);
  assert.match(page, /value="XYZ, NCT123"/);
  assert.equal(ctx.mailer.sent.length, 0);
});

test('rejects a trial ID that does not exist on ClinicalTrials.gov', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.post('/subscribe', { nctNumbers: 'NCT99999999', email: 'a@example.com' });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /No trial on ClinicalTrials\.gov has the ID NCT99999999/);
  assert.equal(ctx.mailer.sent.length, 0);
});

test('says so plainly when ClinicalTrials.gov is down', async (t) => {
  const trials = fakeTrials();
  trials.down = true;
  const ctx = await startTestApp({ trials });
  t.after(ctx.close);
  let res = await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: 'a@example.com' });
  assert.equal(res.status, 503);
  assert.match(await res.text(), /could not reach ClinicalTrials\.gov/);
  res = await ctx.get('/search?q=biktarvy');
  assert.equal(res.status, 503);
});

test('bots that fill the hidden field get a normal page but no email', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: 'victim@example.com', [TRAP_FIELD]: 'http://spam' });
  assert.equal(res.status, 200);
  assert.equal(ctx.mailer.sent.length, 0);
  assert.equal(ctx.db.listByEmail('victim@example.com').length, 0);
});

test('a field filled by browser autofill (like the old "website" trap) does not block a real sign-up', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: 'real@columbia.edu', website: 'https://example.org' });
  const page = await res.text();
  assert.match(page, /You asked for alerts about/);
  assert.match(page, /<a href="\/subscribe\?nct=NCT04244448">Sign up again<\/a>/); // trial filled in, email never put in the link
  assert.equal(ctx.mailer.sent.length, 1);
  assert.equal(ctx.mailer.sent[0].to, 'real@columbia.edu');
});

test('the spam trap is hidden from autofill and password managers on both forms', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  assert.doesNotMatch(TRAP_FIELD, /web|url|site|name|mail|phone|fax|company|address|zip|city|country/i);
  for (const path of ['/subscribe', '/subscriptions']) {
    const page = await (await ctx.get(path)).text();
    const input = page.match(new RegExp(`<input id="${TRAP_FIELD}"[^>]*>`))?.[0];
    assert.ok(input, `${path} has the trap field`);
    for (const attr of ['autocomplete="off"', 'tabindex="-1"', 'data-1p-ignore', 'data-lpignore="true"', 'data-bwignore']) assert.ok(input.includes(attr), `${path}: ${attr}`);
  }
});

test('rate limit: too many sign-ups for one address are refused', async (t) => {
  const ctx = await startTestApp({ emailLimit: 2 });
  t.after(ctx.close);
  const form = { nctNumbers: 'NCT04244448', email: 'a@example.com' };
  assert.equal((await ctx.post('/subscribe', form)).status, 200);
  assert.equal((await ctx.post('/subscribe', form)).status, 200);
  assert.equal((await ctx.post('/subscribe', form)).status, 429);
});

test('tampered, wrong-purpose and garbage links are refused', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: 'a@example.com' });
  const [sub] = ctx.db.listByEmail('a@example.com');

  const unsub = ctx.tokens.sign('unsub', sub.id);
  const tampered = `${unsub.slice(0, -2)}xx`;
  const wrongPurpose = ctx.tokens.sign('manage', sub.id, 60);

  assert.equal((await ctx.get(`/unsubscribe?t=${tampered}`)).status, 400);
  assert.equal((await ctx.get(`/unsubscribe?t=${wrongPurpose}`)).status, 400);
  assert.equal((await ctx.get('/confirm?t=garbage')).status, 400);
  assert.equal((await ctx.get('/manage?t=')).status, 400);
  assert.equal((await ctx.post('/unsubscribe?t=garbage', { 'List-Unsubscribe': 'One-Click' })).status, 400);
});

test('search lists trials with a Create alert button', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.get('/search?q=biktarvy');
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /NCT04244448/);
  assert.match(page, /href="\/subscribe\?nct=NCT04244448"/);

  const form = await (await ctx.get('/subscribe?nct=NCT04244448')).text();
  assert.match(form, /value="NCT04244448"/);
});

test('condition search: medical term, other names, common treatments and categories', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const page = await (await ctx.get('/search?q=type%202%20diabetes')).text();
  assert.match(page, /Medical term for “type 2 diabetes”/);
  assert.match(page, /<h2>Type 2 Diabetes Mellitus<\/h2>/);
  // Synonyms that repeat the term or the query are dropped.
  assert.match(page, /<dt>Also matching<\/dt><dd><ul class="chips"><li>Adult-Onset Diabetes Mellitus<\/li><li>Type II Diabetes Mellitus<\/li><\/ul>/);
  // Placebo is never a "treatment"; a treatment needs at least 2 studies.
  assert.match(page, /<dt>Often studied<\/dt><dd><ul class="chips"><li>metformin<\/li><li>semaglutide<\/li><\/ul>/);
  assert.match(page, /Endocrine System Diseases/);
  assert.match(page, /Phase 3/);
});

test('condition search ranks: about it first, common treatment as a bonus, mentions last and labelled', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const page = await (await ctx.get('/search?q=type%202%20diabetes')).text();
  const order = [...page.matchAll(/<h2><a href="https:\/\/clinicaltrials\.gov\/study\/(NCT\d+)"/g)].map((m) => m[1]);
  // 3, 4 and 5 are about it and test a common treatment (metformin or semaglutide), 2 is about it,
  // 1 only mentions it: last, even though it tests metformin and ClinicalTrials.gov ranked it first.
  assert.deepEqual(order, ['NCT00000003', 'NCT00000004', 'NCT00000005', 'NCT00000002', 'NCT00000001']);
  assert.match(page, /Mentions type 2 diabetes mellitus/);
  assert.equal([...page.matchAll(/About type 2 diabetes mellitus/g)].length, 4);
});

test('condition search still works when MeSH is down, and an NCT ID goes straight to the alert form', async (t) => {
  const ctx = await startTestApp({ mesh: fakeMesh({ down: true }) });
  t.after(ctx.close);
  const res = await ctx.get('/search?q=type%202%20diabetes');
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /Type 2 Diabetes Mellitus/);
  assert.doesNotMatch(page, /Also matching/);

  const jump = await ctx.get('/search?q=nct04244448');
  assert.equal(jump.status, 303);
  assert.equal(jump.headers.get('location'), '/subscribe?nct=NCT04244448');
});

test('user input is escaped, not run as HTML', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const page = await (await ctx.get('/search?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E')).text();
  assert.doesNotMatch(page, /<script>alert\(1\)<\/script>/);
  assert.match(page, /&lt;script&gt;/);
});

test('security headers are set and every page loads', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  for (const path of ['/', '/search', '/subscribe', '/subscriptions', '/unsubscribe', '/about', '/static/style.css']) {
    const res = await ctx.get(path);
    assert.equal(res.status, 200, path);
  }
  const res = await ctx.get('/');
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal((await ctx.get('/nope')).status, 404);
});
