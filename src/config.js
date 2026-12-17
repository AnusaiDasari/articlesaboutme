import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

export function loadConfig(env = process.env) {
  const isProd = env.NODE_ENV === 'production';
  const port = Number(env.PORT || 3000);

  const secret = env.APP_SECRET || (isProd ? '' : 'dev-only-secret');
  if (!secret || (isProd && secret.length < 32)) {
    throw new Error('Set APP_SECRET to a random string of at least 32 characters (for example: openssl rand -hex 32).');
  }
  const baseUrl = (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  // The built-in secret is public (it's in this file), so links signed with it can be forged.
  if (secret === 'dev-only-secret' && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname)) {
    throw new Error(`BASE_URL is ${baseUrl}, so set APP_SECRET in .env (openssl rand -hex 32).`);
  }

  return {
    isProd,
    port,
    host: env.HOST || (isProd ? '127.0.0.1' : 'localhost'),
    baseUrl,
    secret,
    dbPath: env.DB_PATH || path.join(ROOT, 'data', 'articlesaboutme.db'),
    trustProxy: env.TRUST_PROXY !== undefined ? Number(env.TRUST_PROXY) : isProd ? 1 : 0,
    checkIntervalHours: Number(env.CHECK_INTERVAL_HOURS || 0),
    rateLimit: {
      perIpPerHour: Number(env.RATE_LIMIT_PER_IP || 30),
      perEmailPerHour: Number(env.RATE_LIMIT_PER_EMAIL || 5),
      signupEmailsPerHour: Number(env.RATE_LIMIT_SIGNUP_EMAILS || 300),
      searchesPerIpPerHour: Number(env.RATE_LIMIT_SEARCHES || 120),
    },
    mail: {
      // With SMTP_USER and SMTP_PASS (or SMTP_URL) in .env, email is really sent; otherwise it is saved to ./outbox.
      transport: env.MAIL_TRANSPORT || (env.SMTP_URL || (env.SMTP_USER && env.SMTP_PASS) || isProd ? 'smtp' : 'outbox'),
      smtpUrl: env.SMTP_URL || '',
      provider: env.SMTP_PROVIDER || '',
      host: env.SMTP_HOST || '',
      port: env.SMTP_PORT || '',
      user: (env.SMTP_USER || '').trim(),
      // App passwords are often shown in groups of four letters; the spaces are not part of them.
      pass: env.SMTP_PROVIDER || env.SMTP_HOST ? env.SMTP_PASS || '' : (env.SMTP_PASS || '').replace(/\s+/g, ''),
      from: env.MAIL_FROM || 'ArticlesAboutMe <info@articlesaboutme.org>',
      outboxDir: env.OUTBOX_DIR || path.join(ROOT, 'outbox'),
    },
    ncbi: {
      apiKey: env.NCBI_API_KEY || '',
      tool: env.NCBI_TOOL || 'articlesaboutme',
      email: env.NCBI_EMAIL || '',
    },
  };
}
