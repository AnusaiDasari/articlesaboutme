import crypto from 'node:crypto';

/**
 * Signed links. A token is base64url(JSON payload) + "." + HMAC-SHA256 signature.
 * Payloads hold only database ids, never email addresses, so links in logs
 * don't expose who is subscribed.
 *
 *   confirm  -> array of subscription ids, expires after 7 days
 *   unsub    -> one subscription id, never expires (links in old emails keep working)
 *   manage   -> one subscription id of that email, expires after 24 hours
 */
export function makeTokens(secret) {
  const mac = (payload) => crypto.createHmac('sha256', secret).update(payload).digest();

  function sign(purpose, data, ttlSeconds = 0) {
    const body = { p: purpose, d: data };
    if (ttlSeconds) body.e = Math.floor(Date.now() / 1000) + ttlSeconds;
    const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
    return `${payload}.${mac(payload).toString('base64url')}`;
  }

  function verify(purpose, token) {
    if (typeof token !== 'string' || token.length > 2000) return null;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const given = Buffer.from(signature, 'base64url');
    const expected = mac(payload);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    let body;
    try {
      body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!body || body.p !== purpose) return null;
    if (body.e && body.e < Math.floor(Date.now() / 1000)) return null;
    return body.d;
  }

  return { sign, verify };
}
