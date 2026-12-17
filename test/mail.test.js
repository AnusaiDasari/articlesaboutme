import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../src/config.js';
import { alertEmail, confirmationEmail } from '../src/emails.js';
import { explainMailError, findProvider, makeMailer } from '../src/mailer.js';
import { checkEmailPage } from '../src/views.js';

test('works out the provider from the address: Gmail, Microsoft, Yahoo, iCloud and others', () => {
  const name = (provider, user) => findProvider(provider, user)?.name ?? null;
  assert.equal(name('', 'a@gmail.com'), 'Gmail');
  assert.equal(name('', 'a@outlook.com'), 'Outlook.com / Hotmail');
  assert.equal(name('', 'a@hotmail.com'), 'Outlook.com / Hotmail');
  assert.equal(name('', 'a@live.com'), 'Outlook.com / Hotmail');
  assert.equal(name('', 'a@yahoo.com'), 'Yahoo Mail');
  assert.equal(name('', 'a@icloud.com'), 'iCloud Mail');
  assert.equal(name('', 'a@aol.com'), 'AOL Mail');
  assert.equal(name('', 'a@columbia.edu'), null); // a work domain needs SMTP_PROVIDER or SMTP_HOST
  assert.equal(name('Office 365', 'a@columbia.edu'), 'Microsoft 365 (work or school)');
  assert.equal(name('ses', 'AKIA...'), 'Amazon SES');
  assert.throws(() => findProvider('pigeon', ''), /Unknown SMTP_PROVIDER "pigeon"/);
});

test('email is only really sent when a login is set; a mailbox sends as itself', () => {
  assert.equal(loadConfig({}).mail.transport, 'outbox');
  assert.equal(loadConfig({ SMTP_USER: 'a@gmail.com' }).mail.transport, 'outbox'); // no password yet
  const config = loadConfig({ SMTP_USER: 'a@outlook.com', SMTP_PASS: 'abcd efgh ijkl mnop' });
  assert.equal(config.mail.transport, 'smtp');
  assert.equal(config.mail.pass, 'abcdefghijklmnop'); // the spaces Google and Microsoft show are dropped
  const mailer = makeMailer(config.mail);
  assert.equal(mailer.via, 'Outlook.com / Hotmail');
  assert.equal(mailer.from, 'ArticlesAboutMe <a@outlook.com>');

  const ses = makeMailer(loadConfig({ SMTP_PROVIDER: 'ses', SMTP_USER: 'AKIA', SMTP_PASS: 'secret' }).mail);
  assert.equal(ses.from, 'ArticlesAboutMe <info@articlesaboutme.org>'); // a sending service keeps the site's address
  const custom = makeMailer(loadConfig({ SMTP_HOST: 'smtp.example.org', SMTP_PORT: '465', SMTP_USER: 'u', SMTP_PASS: 'p' }).mail);
  assert.equal(custom.via, 'smtp.example.org');
  assert.throws(() => makeMailer(loadConfig({ SMTP_USER: 'a@columbia.edu', SMTP_PASS: 'x' }).mail), /Can't tell which provider/);
});

test('a refused login comes with the provider\'s own next step', () => {
  const mailer = makeMailer(loadConfig({ SMTP_USER: 'a@gmail.com', SMTP_PASS: 'x' }).mail);
  const message = explainMailError(Object.assign(new Error('Invalid login: 535-5.7.8 Username and Password not accepted'), { code: 'EAUTH' }), mailer);
  assert.match(message, /refused the login/);
  assert.match(message, /myaccount\.google\.com\/apppasswords/);
});

test('email HTML is built for every mail app: tables, inline styles, no style sheet or script', () => {
  const trial = { nctId: 'NCT04244448', title: 'Bioequivalence of Biktarvy' };
  const emails = [
    alertEmail({ trial, articles: [{ pmid: '36322475', title: 'SOLUBIC', journal: 'J Antimicrob Chemother', pubdate: '2022 Dec 23' }], isFirst: true, unsubscribeUrl: 'https://a.test/u', manageUrl: 'https://a.test/m' }),
    confirmationEmail({ confirmUrl: 'https://a.test/c', pending: [trial] }),
  ];
  for (const email of emails) {
    assert.match(email.html, /<table role="presentation"/);
    assert.match(email.html, /bgcolor="#121212"/); // the button is a coloured table cell, which Outlook shows
    assert.doesNotMatch(email.html, /<style|<script|<link|display:\s*flex|grid/i);
    assert.match(email.html, /<head>/);
    assert.ok(email.text.length > 50, 'has a plain-text version');
  }
  assert.match(emails[0].html, /href="https:\/\/a\.test\/u"[^>]*>Stop alerts for this trial</);
  assert.match(emails[0].html, /href="https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/36322475\/"/);
});

test('in test mode the "check your email" page says where the email went', () => {
  assert.match(String(checkEmailPage({ email: 'a@b.co', testMode: true })), /href="\/dev\/outbox"/);
  assert.doesNotMatch(String(checkEmailPage({ email: 'a@b.co' })), /dev\/outbox/);
});

test('the "check your email" page names the email to look for, and says to look in Spam', () => {
  const page = String(checkEmailPage({ email: 'a@columbia.edu' }));
  assert.match(page, /<dt>From<\/dt><dd>ArticlesAboutMe<\/dd>/);
  assert.match(page, /<dt>Subject<\/dt><dd>Confirm your ArticlesAboutMe alert<\/dd>/);
  assert.doesNotMatch(page, /@gmail\.com/); // the sending mailbox is never shown on the page
  assert.match(page, /Check your spam or junk folder/);
  assert.match(page, /mark the email as <strong>Not spam<\/strong>/);
});
