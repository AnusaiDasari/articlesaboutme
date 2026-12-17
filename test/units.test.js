import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAlertCheck } from '../src/alerts.js';
import { openDb } from '../src/db.js';
import { alertEmail } from '../src/emails.js';
import { makeMailer } from '../src/mailer.js';
import { makeTokens } from '../src/tokens.js';
import { parseNctList } from '../src/trials.js';
import { escapeHtml, html } from '../src/util.js';
import { BASE_URL, fakePubmed, fakeTrials, quietLog } from './helpers.js';

test('parseNctList: splits, upper-cases, removes duplicates, separates bad IDs', () => {
  assert.deepEqual(parseNctList(' nct04244448,NCT04244448; NCT01735383\nfoo NCT1 '), {
    valid: ['NCT04244448', 'NCT01735383'],
    invalid: ['FOO', 'NCT1'],
  });
  assert.deepEqual(parseNctList(''), { valid: [], invalid: [] });
});

test('tokens: round trip, wrong secret, wrong purpose, expiry', () => {
  const tokens = makeTokens('secret-a');
  const token = tokens.sign('unsub', 42);
  assert.equal(tokens.verify('unsub', token), 42);
  assert.equal(tokens.verify('manage', token), null);
  assert.equal(makeTokens('secret-b').verify('unsub', token), null);
  assert.equal(tokens.verify('unsub', `${token}x`), null);
  assert.equal(tokens.verify('unsub', 'a.b.c'), null);

  const expired = tokens.sign('manage', 1, -10);
  assert.equal(tokens.verify('manage', expired), null);
});

test('html template escapes values but keeps nested html', () => {
  const name = '<b>"x"</b>';
  assert.equal(String(html`<p>${name}</p>`), '<p>&lt;b&gt;&quot;x&quot;&lt;/b&gt;</p>');
  assert.equal(String(html`<div>${html`<i>${'&'}</i>`}</div>`), '<div><i>&amp;</i></div>');
  assert.equal(escapeHtml(null), '');
});

test('alert email caps a long list and links to the rest on PubMed', () => {
  const articles = Array.from({ length: 60 }, (_, i) => ({ pmid: String(1000 + i), title: `T${i}`, journal: 'J', pubdate: '2026' }));
  const email = alertEmail({ trial: { nctId: 'NCT00000620', title: 'ACCORD' }, articles, isFirst: true, unsubscribeUrl: 'u', manageUrl: 'm' });
  assert.equal(email.subject, '60 articles about trial NCT00000620');
  assert.match(email.text, /\.\.\.and 10 more: https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\?term=NCT00000620%5Bsi%5D/);
  assert.match(email.html, /See 10 more on PubMed/);
});

test('alert job: one PubMed summary call per trial, per-subscriber history, unconfirmed sign-ups purged', async () => {
  const db = openDb(':memory:');
  const mailer = makeMailer({ transport: 'memory', from: 'x' });
  const tokens = makeTokens('s');
  const config = { baseUrl: BASE_URL };
  db.upsertTrial({ nctId: 'NCT04244448', title: 'Biktarvy' });

  const a = db.importActive('a@example.com', 'NCT04244448');
  const b = db.importActive('b@example.com', 'NCT04244448');
  db.markSent(b, ['111']); // b already got article 111 on the old site
  db.createOrRefreshPending('old-pending@example.com', 'NCT04244448');

  const pubmed = fakePubmed({ NCT04244448: ['111', '222'] });
  const later = () => new Date(Date.now() + 31 * 24 * 3600 * 1000);
  const stats = await runAlertCheck({ db, mailer, pubmed, trials: fakeTrials(), tokens, config, log: quietLog, now: later });

  assert.equal(stats.emailsSent, 2);
  assert.equal(pubmed.summaryCalls, 1);
  const toA = mailer.sent.find((m) => m.to === 'a@example.com');
  const toB = mailer.sent.find((m) => m.to === 'b@example.com');
  assert.match(toA.subject, /^3 articles/); // 111, 222 and 36322475 from ClinicalTrials.gov
  assert.match(toB.subject, /^2 new articles/); // 222 and 36322475; 111 was already sent
  assert.equal(db.sentPmids(a).size, 3);
  assert.equal(stats.unconfirmedDeleted, 1);
  assert.equal(db.listByEmail('old-pending@example.com').length, 0);
});

test('alert job: a PubMed failure for one trial does not stop the others', async () => {
  const db = openDb(':memory:');
  const mailer = makeMailer({ transport: 'memory', from: 'x' });
  db.upsertTrial({ nctId: 'NCT04244448' });
  db.upsertTrial({ nctId: 'NCT01735383' });
  db.importActive('a@example.com', 'NCT04244448');
  db.importActive('a@example.com', 'NCT01735383');

  const pubmed = fakePubmed({ NCT01735383: ['555'] });
  const original = pubmed.findPmidsForTrial.bind(pubmed);
  pubmed.findPmidsForTrial = async (id) => {
    if (id === 'NCT04244448') throw new Error('PubMed esearch returned HTTP 500');
    return original(id);
  };

  const stats = await runAlertCheck({ db, mailer, pubmed, trials: fakeTrials(), tokens: makeTokens('s'), config: { baseUrl: BASE_URL }, log: quietLog });
  assert.equal(stats.errors.length, 1);
  assert.match(stats.errors[0], /NCT04244448/);
  assert.equal(stats.emailsSent, 1);
  assert.match(mailer.sent[0].subject, /NCT01735383/);
});
