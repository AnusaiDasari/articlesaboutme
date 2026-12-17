// Sends one test email, to check that real sending works.
// Usage: npm run send-test-email -- you@example.com
import { loadConfig } from '../src/config.js';
import { explainMailError, makeMailer } from '../src/mailer.js';
import { isValidEmail, normalizeEmail } from '../src/util.js';

const to = normalizeEmail(process.argv[2] ?? '');
if (!isValidEmail(to)) {
  console.error('Usage: npm run send-test-email -- you@example.com');
  process.exit(2);
}

const config = loadConfig();
let mailer;
try {
  mailer = makeMailer(config.mail);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
if (!mailer.verify) {
  console.error(`MAIL_TRANSPORT is "${mailer.kind}", so emails are saved on this computer, not sent.`);
  console.error('To really send, put SMTP_USER and SMTP_PASS in .env (see .env.example).');
  process.exit(1);
}

try {
  await mailer.send({
    to,
    subject: 'ArticlesAboutMe test email',
    text: 'If you can read this, ArticlesAboutMe can send real email.\n\nArticlesAboutMe.org',
    html: '<p>If you can read this, ArticlesAboutMe can send real email.</p><p>ArticlesAboutMe.org</p>',
  });
  console.log(`Sent to ${to} through ${mailer.via}, from ${mailer.from}. Check the inbox, and the spam or junk folder.`);
} catch (err) {
  console.error(`Could not send: ${explainMailError(err, mailer)}`);
  process.exit(1);
}
