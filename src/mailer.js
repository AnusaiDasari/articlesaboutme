import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Where real email can be sent from. "mailbox" providers are personal or work
 * mailboxes: they only send as the signed-in address, and need an app password.
 * The others are sending services, which can send as info@articlesaboutme.org once
 * the domain is verified with them (SPF and DKIM records).
 */
/** Give up on a stalled mail server in seconds, not the default 10 minutes. */
const TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 };

export const PROVIDERS = {
  gmail: {
    name: 'Gmail', host: 'smtp.gmail.com', port: 465, secure: true, mailbox: true,
    domains: ['gmail.com', 'googlemail.com'],
    help: 'Use a Google app password (https://myaccount.google.com/apppasswords, needs 2-Step Verification), not your normal password.',
  },
  outlook: {
    name: 'Outlook.com / Hotmail', host: 'smtp-mail.outlook.com', port: 587, secure: false, mailbox: true,
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    help: 'Turn on two-step verification and use an app password (https://account.microsoft.com/security). If Microsoft still refuses, it wants its newer sign-in (OAuth), which this setup does not do: use a sending service such as Brevo or Amazon SES instead.',
  },
  microsoft365: {
    name: 'Microsoft 365 (work or school)', host: 'smtp.office365.com', port: 587, secure: false, mailbox: true,
    domains: [],
    help: 'Microsoft 365 blocks this by default: the IT admin must turn on "Authenticated SMTP" for the mailbox.',
  },
  yahoo: {
    name: 'Yahoo Mail', host: 'smtp.mail.yahoo.com', port: 465, secure: true, mailbox: true,
    domains: ['yahoo.com', 'ymail.com', 'rocketmail.com'],
    help: 'Use a Yahoo app password (Account security > Generate app password).',
  },
  icloud: {
    name: 'iCloud Mail', host: 'smtp.mail.me.com', port: 587, secure: false, mailbox: true,
    domains: ['icloud.com', 'me.com', 'mac.com'],
    help: 'Use an app-specific password from https://account.apple.com (Sign-In and Security).',
  },
  aol: { name: 'AOL Mail', host: 'smtp.aol.com', port: 587, secure: false, mailbox: true, domains: ['aol.com'], help: 'Use an AOL app password.' },
  zoho: { name: 'Zoho Mail', host: 'smtp.zoho.com', port: 465, secure: true, mailbox: true, domains: ['zoho.com', 'zohomail.com'], help: 'Use a Zoho app-specific password.' },
  fastmail: { name: 'Fastmail', host: 'smtp.fastmail.com', port: 465, secure: true, mailbox: true, domains: ['fastmail.com'], help: 'Use a Fastmail app password.' },
  ses: {
    name: 'Amazon SES', host: 'email-smtp.us-east-1.amazonaws.com', port: 465, secure: true,
    help: 'Use SES SMTP credentials (created in the SES console), not AWS access keys, and verify the sending domain in SES.',
  },
  brevo: { name: 'Brevo', host: 'smtp-relay.brevo.com', port: 587, secure: false, help: 'Use the SMTP login and SMTP key from Brevo > SMTP & API.' },
  sendgrid: { name: 'SendGrid', host: 'smtp.sendgrid.net', port: 587, secure: false, help: 'SMTP_USER is the word apikey and SMTP_PASS is the API key.' },
  mailgun: { name: 'Mailgun', host: 'smtp.mailgun.org', port: 465, secure: true, help: "Use the domain's SMTP login from Mailgun." },
  postmark: { name: 'Postmark', host: 'smtp.postmarkapp.com', port: 587, secure: false, help: 'SMTP_USER and SMTP_PASS are both the server API token.' },
  resend: { name: 'Resend', host: 'smtp.resend.com', port: 465, secure: true, help: 'SMTP_USER is the word resend and SMTP_PASS is the API key.' },
};

/** Picks the provider: SMTP_PROVIDER if set, else from the address's domain. */
export function findProvider(name, user = '') {
  if (name) {
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const alias = { hotmail: 'outlook', live: 'outlook', office365: 'microsoft365', m365: 'microsoft365', amazonses: 'ses', google: 'gmail' };
    const provider = PROVIDERS[alias[key] ?? key];
    if (!provider) throw new Error(`Unknown SMTP_PROVIDER "${name}". Use one of: ${Object.keys(PROVIDERS).join(', ')}, or set SMTP_HOST instead.`);
    return provider;
  }
  const domain = user.split('@')[1]?.toLowerCase();
  return Object.values(PROVIDERS).find((p) => p.domains?.includes(domain)) ?? null;
}

/**
 * Ways to "send" email:
 *   smtp    real email: a provider above (SMTP_USER + SMTP_PASS), any SMTP_HOST, or SMTP_URL
 *   outbox  development: each email is saved as JSON in ./outbox and shown at /dev/outbox
 *   memory  tests: emails are kept in `mailer.sent`
 */
export function makeMailer({ transport, smtpUrl, provider: providerName, host, port, user, pass, from, outboxDir }) {
  if (transport === 'memory' || transport === 'outbox') {
    const sent = [];
    return {
      kind: transport,
      from,
      sent,
      async send(message) {
        const record = { id: crypto.randomUUID(), date: new Date().toISOString(), from, ...message };
        sent.push(record);
        if (transport === 'outbox') {
          fs.mkdirSync(outboxDir, { recursive: true });
          const name = `${record.date.replace(/[:.]/g, '-')}-${record.id.slice(0, 8)}.json`;
          fs.writeFileSync(path.join(outboxDir, name), JSON.stringify(record, null, 2));
        }
        return record;
      },
      list() {
        if (transport === 'memory') return [...sent].reverse();
        if (!fs.existsSync(outboxDir)) return [];
        return fs
          .readdirSync(outboxDir)
          .filter((f) => f.endsWith('.json'))
          .sort()
          .reverse()
          .slice(0, 100)
          .map((f) => JSON.parse(fs.readFileSync(path.join(outboxDir, f), 'utf8')));
      },
    };
  }

  if (transport !== 'smtp') throw new Error(`Unknown MAIL_TRANSPORT "${transport}" (use smtp, outbox or memory)`);

  let options;
  let provider = null;
  if (smtpUrl) {
    options = smtpUrl;
  } else {
    if (!user || !pass) throw new Error('Set SMTP_USER and SMTP_PASS in .env to send real email (see .env.example).');
    provider = host ? null : findProvider(providerName, user);
    if (!host && !provider) {
      throw new Error(`Can't tell which provider ${user} uses. Set SMTP_PROVIDER (${Object.keys(PROVIDERS).join(', ')}) or SMTP_HOST and SMTP_PORT.`);
    }
    const p = provider ?? { host, port: Number(port || 587), secure: Number(port) === 465 };
    options = { host: p.host, port: p.port, secure: p.secure, requireTLS: !p.secure, auth: { user, pass }, ...TIMEOUTS };
    // A personal or work mailbox only sends as itself.
    if (provider?.mailbox && !from.toLowerCase().includes(user.toLowerCase())) from = `ArticlesAboutMe <${user}>`;
  }

  let transporter;
  const connect = async () => {
    if (!transporter) {
      const { default: nodemailer } = await import('nodemailer');
      transporter = nodemailer.createTransport(typeof options === 'string' ? { url: options, ...TIMEOUTS } : options);
    }
    return transporter;
  };
  return {
    kind: 'smtp',
    from,
    via: provider?.name ?? (smtpUrl ? 'SMTP_URL' : host),
    help: provider?.help ?? '',
    /** Checks the login without sending anything. */
    async verify() {
      return (await connect()).verify();
    },
    async send(message) {
      return (await connect()).sendMail({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        headers: message.headers,
      });
    },
    list: () => [],
  };
}

/** Turns common SMTP errors into a next step. */
export function explainMailError(err, mailer = {}) {
  const msg = String(err?.message ?? err);
  if (/\b53[45]\b|BadCredentials|not accepted|Invalid login|authentication (failed|unsuccessful)|EAUTH/i.test(msg) || err?.code === 'EAUTH') {
    return `${msg}\nThe provider refused the login.${mailer.help ? ` ${mailer.help}` : ''}`;
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ESOCKET|ECONNECTION/i.test(msg)) return `${msg}\nCould not reach the mail server. Check the internet connection and SMTP settings.`;
  return msg;
}
