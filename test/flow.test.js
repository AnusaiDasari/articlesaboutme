import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAlertCheck } from '../src/alerts.js';
import { fakePubmed, linkIn, quietLog, startTestApp, tokenOf } from './helpers.js';

const EMAIL = 'test@example.com';

async function subscribeAndConfirm(ctx, nctNumbers = 'NCT04244448', email = EMAIL) {
  await ctx.post('/subscribe', { nctNumbers, email });
  const path = linkIn(ctx.mailer.sent.at(-1).text, '/confirm');
  await ctx.post('/confirm', { t: tokenOf(path) });
}

test('sign up, confirm, get each article once, then one-click unsubscribe', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);

  // 1. Sign up for two trials (lower-case ID and messy email on purpose).
  let res = await ctx.post('/subscribe', { nctNumbers: 'nct04244448, NCT01735383', email: '  Test@Example.com ' });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Check your email/);
  assert.equal(ctx.mailer.sent.length, 1);
  const confirmation = ctx.mailer.sent[0];
  assert.equal(confirmation.to, EMAIL);
  assert.match(confirmation.text, /NCT04244448: Bioequivalence of Solid/);
  assert.deepEqual(ctx.db.listByEmail(EMAIL).map((s) => s.status), ['pending', 'pending']);

  // 2. Opening the link returns a page whose script confirms at once in a browser. The fetch
  //    alone confirms nothing, so mail scanners can't start alerts.
  const confirmPath = linkIn(confirmation.text, '/confirm');
  res = await ctx.get(confirmPath);
  assert.equal(res.status, 200);
  const prompt = await res.text();
  assert.match(prompt, /<form id="confirm-form" method="post" action="\/confirm">/);
  assert.match(prompt, /<script src="\/static\/confirm\.js" defer><\/script>/);
  assert.match(prompt, /Confirm subscription/); // fallback button if scripts are off
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.deepEqual(ctx.db.listByEmail(EMAIL).map((s) => s.status), ['pending', 'pending']);
  const script = await ctx.get('/static/confirm.js');
  assert.match(res.headers.get('content-type') ? script.headers.get('content-type') : '', /javascript/);
  assert.match(await script.text(), /getElementById\('confirm-form'\)[\s\S]*requestSubmit/);

  res = await ctx.post('/confirm', { t: tokenOf(confirmPath) });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /subscribed/);
  assert.deepEqual(ctx.db.listByEmail(EMAIL).map((s) => s.status), ['active', 'active']);

  // 3. First check: one email listing every article so far (PubMed + ClinicalTrials.gov, no duplicates).
  const pubmed = fakePubmed({ NCT04244448: ['36322475', '40000001'] });
  const deps = { db: ctx.db, mailer: ctx.mailer, pubmed, trials: ctx.trials, tokens: ctx.tokens, config: ctx.config, log: quietLog };
  let stats = await runAlertCheck(deps);
  assert.equal(stats.emailsSent, 1);
  assert.equal(stats.articlesSent, 2);
  const first = ctx.mailer.sent.at(-1);
  assert.equal(first.subject, '2 articles about trial NCT04244448');
  assert.match(first.text, /https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/36322475\//);
  assert.match(first.headers['List-Unsubscribe'], /^<http:\/\/aam\.test\/unsubscribe\?t=.+>$/);
  assert.equal(first.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');

  // 4. Nothing new, nothing sent.
  stats = await runAlertCheck(deps);
  assert.equal(stats.emailsSent, 0);

  // 5. A new article: only that one is sent.
  pubmed.map.NCT04244448.push('40000002');
  stats = await runAlertCheck(deps);
  assert.equal(stats.emailsSent, 1);
  const second = ctx.mailer.sent.at(-1);
  assert.equal(second.subject, '1 new article about trial NCT04244448');
  assert.match(second.text, /40000002/);
  assert.doesNotMatch(second.text, /40000001/);

  // 6. Gmail-style one-click unsubscribe from the email header.
  const unsubPath = first.headers['List-Unsubscribe'].slice(1, -1).replace('http://aam.test', '');
  res = await ctx.post(unsubPath, { 'List-Unsubscribe': 'One-Click' });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'Unsubscribed');
  assert.equal(ctx.db.listByEmail(EMAIL).find((s) => s.nct_id === 'NCT04244448').status, 'unsubscribed');

  // 7. No more emails after unsubscribing.
  pubmed.map.NCT04244448.push('40000003');
  stats = await runAlertCheck(deps);
  assert.equal(stats.emailsSent, 0);
});

test('the unsubscribe link in an email: opening shows a button, the button stops alerts', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  await subscribeAndConfirm(ctx);
  const pubmed = fakePubmed({ NCT04244448: ['40000001'] });
  await runAlertCheck({ db: ctx.db, mailer: ctx.mailer, pubmed, trials: ctx.trials, tokens: ctx.tokens, config: ctx.config, log: quietLog });

  const unsubPath = linkIn(ctx.mailer.sent.at(-1).text, '/unsubscribe');
  let res = await ctx.get(unsubPath);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Stop these alerts\?/);
  assert.equal(ctx.db.listByEmail(EMAIL)[0].status, 'active');

  res = await ctx.post('/unsubscribe', { t: tokenOf(unsubPath) });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /unsubscribed/);
  assert.equal(ctx.db.listByEmail(EMAIL)[0].status, 'unsubscribed');

  // The same link still works later and says you're already out.
  res = await ctx.get(unsubPath);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /unsubscribed/);
});

test('/unsubscribe with no link shows a form instead of an error (the old site returned 500)', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.get('/unsubscribe');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Send me a link/);
});

test('My alerts: email link, list, stop one, stop all', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  await subscribeAndConfirm(ctx, 'NCT04244448 NCT01735383');

  let res = await ctx.post('/subscriptions', { email: EMAIL });
  assert.equal(res.status, 200);
  const managePath = linkIn(ctx.mailer.sent.at(-1).text, '/manage');
  assert.ok(managePath, 'manage link was emailed');

  res = await ctx.get(managePath);
  let page = await res.text();
  assert.match(page, /NCT04244448/);
  assert.match(page, /NCT01735383/);

  const [first] = ctx.db.listByEmail(EMAIL);
  res = await ctx.post('/manage', { t: tokenOf(managePath), action: 'stop', id: String(first.id) });
  page = await res.text();
  assert.match(page, new RegExp(`Alerts for ${first.nct_id} are stopped`));
  assert.deepEqual(ctx.db.listByEmail(EMAIL).map((s) => s.status).sort(), ['active', 'unsubscribed']);

  res = await ctx.post('/manage', { t: tokenOf(managePath), action: 'stop-all' });
  assert.match(await res.text(), /All your alerts are stopped/);
  assert.deepEqual(ctx.db.listByEmail(EMAIL).map((s) => s.status), ['unsubscribed', 'unsubscribed']);
});

test('asking for a link for an unknown address shows the same page and sends nothing', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const res = await ctx.post('/subscriptions', { email: 'nobody@example.com' });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /If <strong>nobody@example\.com<\/strong> has active alerts/);
  assert.equal(ctx.mailer.sent.length, 0);
});

test('signing up again for an active trial sends a "you already get these" email, not a new confirmation', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  await subscribeAndConfirm(ctx);
  const before = ctx.mailer.sent.length;

  const res = await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: EMAIL });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Check your email/);
  assert.equal(ctx.mailer.sent.length, before + 1);
  assert.equal(ctx.mailer.sent.at(-1).subject, 'You already get these ArticlesAboutMe alerts');
});

test('re-subscribing after unsubscribing needs a new confirmation', async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  await subscribeAndConfirm(ctx);
  const [sub] = ctx.db.listByEmail(EMAIL);
  ctx.db.unsubscribe(sub.id);

  await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: EMAIL });
  assert.equal(ctx.db.listByEmail(EMAIL)[0].status, 'pending');
  assert.equal(ctx.mailer.sent.at(-1).subject, 'Confirm your ArticlesAboutMe alert');
});

test('the first alert is emailed right after confirming, not at the next daily check', async (t) => {
  const pubmed = fakePubmed({ NCT04244448: ['36322475', '40000001'] });
  const ctx = await startTestApp({ pubmed });
  t.after(ctx.close);

  await ctx.post('/subscribe', { nctNumbers: 'NCT04244448', email: EMAIL });
  const path = linkIn(ctx.mailer.sent.at(-1).text, '/confirm');
  const res = await ctx.post('/confirm', { t: tokenOf(path) });
  assert.match(await res.text(), /on their way to your inbox now/);
  await ctx.app.locals.background;

  const first = ctx.mailer.sent.at(-1);
  assert.equal(first.to, EMAIL);
  assert.equal(first.subject, '2 articles about trial NCT04244448');
  assert.equal(first.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');

  // The daily check then has nothing more to send, and confirming twice sends nothing new.
  const deps = { db: ctx.db, mailer: ctx.mailer, pubmed, trials: ctx.trials, tokens: ctx.tokens, config: ctx.config, log: quietLog };
  assert.equal((await runAlertCheck(deps)).emailsSent, 0);
  const before = ctx.mailer.sent.length;
  await ctx.post('/confirm', { t: tokenOf(path) });
  await ctx.app.locals.background;
  assert.equal(ctx.mailer.sent.length, before);
});

test('a first-alert check touches only the newly confirmed subscriptions', async () => {
  const ctx = await startTestApp();
  await subscribeAndConfirm(ctx, 'NCT04244448', 'a@example.com');
  await subscribeAndConfirm(ctx, 'NCT04244448', 'b@example.com');
  const onlyB = ctx.db.listByEmail('b@example.com').map((s) => s.id);
  const pubmed = fakePubmed({ NCT04244448: ['36322475'] });
  const before = ctx.mailer.sent.length;
  const stats = await runAlertCheck({ db: ctx.db, mailer: ctx.mailer, pubmed, trials: ctx.trials, tokens: ctx.tokens, config: ctx.config, log: quietLog, subscriptionIds: onlyB });
  assert.equal(stats.emailsSent, 1);
  assert.equal(ctx.mailer.sent.length, before + 1);
  assert.equal(ctx.mailer.sent.at(-1).to, 'b@example.com');
  await ctx.close();
});
