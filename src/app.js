import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { runAlertCheck } from './alerts.js';
import { cleanSynonyms, rankStudies, summarizeCondition } from './conditions.js';
import { ROOT } from './config.js';
import { brandQuery } from './drugs.js';
import * as emails from './emails.js';
import { makeRateLimiter } from './ratelimit.js';
import { MAX_TRIALS_PER_REQUEST, SEARCH_SAMPLE, joinNctIds, parseNctList, plainSearchWords } from './trials.js';
import { isValidEmail, normalizeEmail, rateLimitKey } from './util.js';
import * as views from './views.js';

const HOUR_MS = 60 * 60 * 1000;
const CONFIRM_TTL_SECONDS = 7 * 24 * 3600;
const MANAGE_TTL_SECONDS = 24 * 3600;

/** A corrected spelling is used only if it finds at least this many times more studies. */
const BETTER_SPELLING_RATIO = 2;
const MAX_SPELLINGS_TRIED = 3;
const RESULTS_SHOWN = 20;

export function createApp({ config, db, mailer, trials, tokens, mesh = null, speller = null, drugs = null, pubmed = null, log = console }) {
  // Emails are saved on this computer, not sent: say so where people wait for one.
  const testMode = !config.isProd && mailer.kind === 'outbox';
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        // Over plain http (local development) this directive would break the page's own CSS.
        directives: { upgradeInsecureRequests: config.isProd ? [] : null },
      },
    }),
  );
  app.use('/static', express.static(path.join(ROOT, 'public'), { maxAge: config.isProd ? '7d' : 0 }));
  // Typefaces are served from this site, so visitors' browsers never contact a font service.
  for (const [route, pkg] of [['/fonts/serif', 'source-serif-4'], ['/fonts/sans', 'inter']]) {
    app.use(route, express.static(path.join(ROOT, 'node_modules', '@fontsource-variable', pkg), { index: false, maxAge: config.isProd ? '30d' : 0 }));
  }
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  app.use((req, res, next) => {
    req.body ??= {}; // multipart or empty POSTs (some mail apps' one-click unsubscribe) have no parsed body
    next();
  });

  // Forms are only accepted from this site, so another site can't make visitors' browsers
  // sign up an address. Mail apps' one-click unsubscribe (POST /unsubscribe?t=…) is exempt.
  const ownOrigins = new Set([new URL(config.baseUrl).origin]);
  app.use((req, res, next) => {
    if (req.method !== 'POST' || (req.path === '/unsubscribe' && req.query.t !== undefined)) return next();
    const origin = req.get('origin');
    const crossSite = req.get('sec-fetch-site') === 'cross-site' ||
      (origin && origin !== 'null' && !ownOrigins.has(origin) && origin !== `${req.protocol}://${req.get('host')}`);
    if (!crossSite) return next();
    log.warn(`${req.path}: refused a form sent from another site (${origin || 'cross-site'})`);
    return send(res, views.messagePage({ title: 'Not allowed', heading: 'Please use the form on this site', text: `Open ${config.baseUrl} and try again.` }), 403);
  });

  const allowIp = makeRateLimiter({ windowMs: HOUR_MS, max: config.rateLimit.perIpPerHour });
  const allowEmail = makeRateLimiter({ windowMs: HOUR_MS, max: config.rateLimit.perEmailPerHour });
  // A cap on all sign-up emails, so a flood from many addresses still stops.
  const allowSiteEmail = makeRateLimiter({ windowMs: HOUR_MS, max: config.rateLimit.signupEmailsPerHour });
  // Each search makes several calls to free government services, which block sites that overuse them.
  const allowSearch = makeRateLimiter({ windowMs: HOUR_MS, max: config.rateLimit.searchesPerIpPerHour });
  const allowConfirm = makeRateLimiter({ windowMs: HOUR_MS, max: config.rateLimit.perIpPerHour });
  const link = (pathAndQuery) => `${config.baseUrl}${pathAndQuery}`;
  const send = (res, page, status = 200) => res.status(status).type('html').send(String(page));
  const tooMany = (res) =>
    send(res, views.messagePage({ title: 'Too many requests', heading: 'Too many requests', text: 'Please wait a while and try again.' }), 429);

  // ---------- simple pages ----------

  app.get('/', (req, res) => send(res, views.homePage()));
  app.get('/about', (req, res) => send(res, views.aboutPage()));
  app.get('/healthz', (req, res) => res.json({ ok: true }));

  app.get('/search', async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 200);
    if (!q) return send(res, views.searchPage());
    const asId = joinNctIds(q).toUpperCase();
    if (/^NCT\d{8}$/.test(asId)) return res.redirect(303, `/subscribe?nct=${asId}`);
    if (!allowSearch(`search:${req.ip}`)) return tooMany(res);

    // exact=1 ("Search only for …") keeps the words as typed: no spelling fix, no brand -> generic.
    const exact = req.query.exact === '1';
    const lookUpDrug = async (name) => {
      if (!drugs) return null;
      try {
        return await drugs.lookUp(name);
      } catch (err) {
        log.warn(`drug-name lookup failed: ${err.message}`); // search the name as typed
        return null;
      }
    };
    // A drug is searched in the whole study record (it is usually the treatment, not the
    // condition), and a brand name ("Xyzal") together with its generic ("levocetirizine").
    const searchFor = (name, drug) => {
      if (!drug) return trials.searchStudies(name);
      const query = drug.kind === 'brand' && !exact ? brandQuery(drug) : name;
      return trials.searchStudies(query, { textOnly: true });
    };

    let term = q;
    let drug = await lookUpDrug(q);
    let result;
    try {
      result = await searchFor(q, drug);
    } catch (err) {
      if (err.status === 400) {
        // ClinicalTrials.gov reads quotes, brackets and AND/OR/NOT as search syntax: try the plain words.
        const plain = plainSearchWords(q);
        if (plain && plain !== q) return res.redirect(303, `/search?${new URLSearchParams({ q: plain, ...(exact ? { exact: '1' } : {}) })}`);
        return send(res, views.searchPage({ q, error: "We couldn't read that search. Try a condition, drug or trial name, such as breast cancer or metformin." }), 400);
      }
      log.warn(`search failed: ${err.message}`);
      return send(res, views.searchPage({ q, error: 'We could not reach ClinicalTrials.gov. Please try again in a few minutes.' }), 503);
    }

    // Too few studies to fill one search? The words may be misspelled ("levocitrizine", "xyzall").
    // Use the closest spelling that finds clearly more studies, and say so on the page.
    let spelling = null;
    if (speller && !exact && !drug && result.total < SEARCH_SAMPLE) {
      try {
        const candidates = (await speller.suggestions(q)).slice(0, MAX_SPELLINGS_TRIED);
        // Compare like with like: both spellings counted in the whole study record.
        const typedCount = candidates.length && result.matchedBy === 'condition' ? await trials.countStudies(q) : result.total;
        for (const candidate of candidates) {
          const candidateDrug = await lookUpDrug(candidate);
          const count = await trials.countStudies(candidateDrug?.kind === 'brand' ? brandQuery(candidateDrug) : candidate);
          if (count >= BETTER_SPELLING_RATIO * Math.max(typedCount, 1)) {
            result = await searchFor(candidate, candidateDrug);
            spelling = { original: q, corrected: candidate };
            term = candidate;
            drug = candidateDrug;
            break;
          }
        }
      } catch (err) {
        log.warn(`spelling check failed: ${err.message}`); // show the original results
      }
    }

    const profile = result.matchedBy === 'condition' ? summarizeCondition(result.studies) : null;
    if (profile && mesh) {
      try {
        profile.synonyms = cleanSynonyms(await mesh.synonyms(profile.meshId), [profile.term, profile.readableTerm, term]);
      } catch (err) {
        log.warn(`MeSH lookup failed: ${err.message}`); // the search still works without other names
      }
    }
    const results = rankStudies(result.studies, profile, term).slice(0, RESULTS_SHOWN);
    const brand = drug?.kind === 'brand' && !exact ? drug : null;
    return send(res, views.searchPage({ q: term, total: result.total, results, profile, spelling, brand }));
  });

  // ---------- sign up (double opt-in) ----------

  app.get('/subscribe', (req, res) => {
    const { valid } = parseNctList(req.query.nct);
    send(res, views.subscribeForm({ values: { nctNumbers: valid.join(', ') } }));
  });

  /** True when the hidden spam-trap field was filled in. Logged so a false alarm is visible. */
  function isBot(req) {
    if (!String(req.body?.[views.TRAP_FIELD] ?? '').trim()) return false;
    log.warn(`${req.path}: ignored a form with the hidden spam-trap field filled in (no email sent)`);
    return true;
  }

  app.post('/subscribe', async (req, res) => {
    const values = { nctNumbers: String(req.body.nctNumbers ?? ''), email: String(req.body.email ?? '') };
    const email = normalizeEmail(values.email);
    if (isBot(req)) return send(res, views.checkEmailPage({ testMode, email })); // same page, nothing sent
    if (!allowIp(`ip:${req.ip}`)) return tooMany(res);

    const { valid, invalid } = parseNctList(values.nctNumbers);
    const errors = [];
    if (invalid.length) errors.push(`Not a valid trial ID: ${invalid.join(', ')}. A trial ID looks like NCT04244448.`);
    if (!valid.length && !invalid.length) errors.push('Enter at least one trial ID.');
    if (valid.length > MAX_TRIALS_PER_REQUEST) errors.push(`Enter at most ${MAX_TRIALS_PER_REQUEST} trial IDs at a time.`);
    if (!isValidEmail(email)) errors.push('Enter a valid email address.');
    if (errors.length) return send(res, views.subscribeForm({ values, errors }), 400);
    if (!allowEmail(`email:${rateLimitKey(email)}`)) return tooMany(res);

    const found = [];
    try {
      for (const nctId of valid) {
        const trial = await trials.getTrial(nctId);
        if (trial) found.push(trial);
        else errors.push(`No trial on ClinicalTrials.gov has the ID ${nctId}.`);
      }
    } catch (err) {
      log.warn(`trial lookup failed: ${err.message}`);
      const message = 'We could not reach ClinicalTrials.gov to check the trial ID. Please try again in a few minutes.';
      return send(res, views.subscribeForm({ values, errors: [message] }), 503);
    }
    if (errors.length) return send(res, views.subscribeForm({ values, errors }), 400);

    const pending = [];
    const active = [];
    for (const trial of found) {
      db.upsertTrial(trial);
      const sub = db.createOrRefreshPending(email, trial.nctId);
      (sub.status === 'active' ? active : pending).push({ ...trial, id: sub.id });
    }

    if (!allowSiteEmail('all')) {
      log.warn('sign-up email cap reached for this hour');
      return tooMany(res);
    }
    try {
      if (pending.length) {
        const token = tokens.sign('confirm', pending.map((t) => t.id), CONFIRM_TTL_SECONDS);
        await mailer.send({ to: email, ...emails.confirmationEmail({ confirmUrl: link(`/confirm?t=${token}`), pending, active }) });
      } else {
        // Same answer on screen either way, so the form can't be used to learn who is subscribed.
        const token = tokens.sign('manage', active[0].id, MANAGE_TTL_SECONDS);
        await mailer.send({ to: email, ...emails.alreadySubscribedEmail({ active, manageUrl: link(`/manage?t=${token}`) }) });
      }
    } catch (err) {
      log.error(`could not send email: ${err.message}`);
      return send(res, views.subscribeForm({ values, errors: ['We could not send the confirmation email. Please try again later.'] }), 502);
    }
    return send(res, views.checkEmailPage({ testMode, email, trials: found }));
  });

  function confirmTarget(token) {
    const ids = tokens.verify('confirm', token);
    if (!Array.isArray(ids) || !ids.length || !ids.every(Number.isInteger)) return null;
    const subs = db.getSubscriptionsByIds(ids);
    return subs.length ? { ids, subs } : null;
  }

  // GET only shows a form, which the page's script submits at once in a real browser (one
  // click from the email). Mail scanners fetch links without running scripts, so they can't confirm.
  app.get('/confirm', (req, res) => {
    const token = String(req.query.t ?? '');
    const target = confirmTarget(token);
    if (!target) return send(res, views.invalidLinkPage(), 400);
    const pending = target.subs.filter((s) => s.status === 'pending');
    if (pending.length) return send(res, views.confirmPromptPage({ token, subs: pending }));
    // Nothing left to confirm: already on, or stopped since.
    const active = target.subs.filter((s) => s.status === 'active');
    if (active.length) return send(res, views.confirmDonePage({ subs: active }));
    return send(res, views.alertsStoppedPage({ subs: target.subs }));
  });

  // The first alert (every article published so far) goes out right after confirming,
  // in the background so the page isn't kept waiting. Tests wait on app.locals.background.
  app.locals.background = Promise.resolve();
  function sendFirstAlerts(ids) {
    app.locals.background = app.locals.background
      .then(() => runAlertCheck({ db, mailer, pubmed, trials, tokens, config, log, subscriptionIds: ids }))
      .then((stats) => {
        if (stats.errors.length) log.warn(`first alert: ${stats.errors.join('; ')}`);
      })
      .catch((err) => log.error(`first alert failed: ${err.message}`));
  }

  app.post('/confirm', (req, res) => {
    if (!allowConfirm(`confirm:${req.ip}`)) return tooMany(res);
    const target = confirmTarget(String(req.body.t ?? ''));
    if (!target) return send(res, views.invalidLinkPage(), 400);
    const pendingIds = target.subs.filter((s) => s.status === 'pending').map((s) => s.id);
    db.confirm(pendingIds);
    const subs = db.getSubscriptionsByIds(target.ids);
    const nowActive = subs.filter((s) => s.status === 'active');
    if (!nowActive.length) return send(res, views.alertsStoppedPage({ subs }));
    // Only alerts this request turned on get a first email; opening the link again sends nothing.
    const newlyActive = nowActive.filter((s) => pendingIds.includes(s.id)).map((s) => s.id);
    if (pubmed && newlyActive.length) sendFirstAlerts(newlyActive);
    return send(res, views.confirmDonePage({ subs: nowActive, sendingNow: Boolean(pubmed && newlyActive.length) }));
  });

  // ---------- unsubscribe ----------

  function subscriptionFromUnsubToken(token) {
    const id = tokens.verify('unsub', token);
    return Number.isInteger(id) ? db.getSubscription(id) : null;
  }

  app.get('/unsubscribe', (req, res) => {
    if (req.query.t === undefined) return send(res, views.requestLinkPage({ kind: 'unsubscribe' }));
    const token = String(req.query.t);
    const sub = subscriptionFromUnsubToken(token);
    if (!sub) return send(res, views.invalidLinkPage(), 400);
    if (sub.status === 'unsubscribed') return send(res, views.unsubscribeDonePage({ sub }));
    return send(res, views.unsubscribePromptPage({ token, sub }));
  });

  // Handles the button on the page, mail apps' one-click unsubscribe (RFC 8058),
  // and the "send me a link" form when there is no token.
  app.post('/unsubscribe', async (req, res) => {
    const token = String(req.query.t ?? req.body.t ?? '');
    if (!token) return handleLinkRequest(req, res, 'unsubscribe');

    // The token in the address means a mail app's one-click unsubscribe (RFC 8058), whatever the
    // body says (form, multipart or empty); the page's own button sends it in the form instead.
    const oneClick = req.query.t !== undefined;
    const sub = subscriptionFromUnsubToken(token);
    if (!sub) return oneClick ? res.status(400).type('text').send('Invalid link') : send(res, views.invalidLinkPage(), 400);
    db.unsubscribe(sub.id);
    if (oneClick) return res.type('text').send('Unsubscribed');
    return send(res, views.unsubscribeDonePage({ sub: db.getSubscription(sub.id) }));
  });

  // ---------- manage all alerts for an email ----------

  async function handleLinkRequest(req, res, kind) {
    const email = normalizeEmail(req.body.email);
    if (isBot(req)) return send(res, views.linkSentPage({ testMode, email }));
    if (!isValidEmail(email)) {
      return send(res, views.requestLinkPage({ kind, email: String(req.body.email ?? ''), errors: ['Enter a valid email address.'] }), 400);
    }
    if (!allowIp(`ip:${req.ip}`) || !allowEmail(`email:${rateLimitKey(email)}`)) return tooMany(res);

    const active = db.listByEmail(email).filter((s) => s.status === 'active');
    if (active.length) {
      const token = tokens.sign('manage', active[0].id, MANAGE_TTL_SECONDS);
      // Not awaited: a slower answer, or a sending error, would reveal that this address has alerts.
      mailer
        .send({ to: email, ...emails.manageLinkEmail({ manageUrl: link(`/manage?t=${token}`) }) })
        .catch((err) => log.error(`could not send email: ${err.message}`));
    }
    // Same page, just as fast, whether or not the address has alerts.
    return send(res, views.linkSentPage({ testMode, email }));
  }

  app.get('/subscriptions', (req, res) => send(res, views.requestLinkPage({ kind: 'manage' })));
  app.post('/subscriptions', (req, res) => handleLinkRequest(req, res, 'manage'));

  function manageContext(token) {
    const id = tokens.verify('manage', token);
    if (!Number.isInteger(id)) return null;
    const anchor = db.getSubscription(id);
    if (!anchor) return null;
    const subs = db.listByEmail(anchor.email).filter((s) => s.status !== 'pending');
    return { email: anchor.email, subs };
  }

  app.get('/manage', (req, res) => {
    const token = String(req.query.t ?? '');
    const ctx = manageContext(token);
    if (!ctx) return send(res, views.invalidLinkPage(), 400);
    return send(res, views.managePage({ token, ...ctx }));
  });

  app.post('/manage', (req, res) => {
    const token = String(req.body.t ?? '');
    const ctx = manageContext(token);
    if (!ctx) return send(res, views.invalidLinkPage(), 400);

    let message = '';
    if (req.body.action === 'stop-all') {
      db.unsubscribeAll(ctx.email);
      message = 'All your alerts are stopped.';
    } else if (req.body.action === 'stop') {
      const sub = ctx.subs.find((s) => s.id === Number(req.body.id));
      if (sub) {
        db.unsubscribe(sub.id);
        message = `Alerts for ${sub.nct_id} are stopped.`;
      }
    }
    const subs = db.listByEmail(ctx.email).filter((s) => s.status !== 'pending');
    return send(res, views.managePage({ token, email: ctx.email, subs, notice: message }));
  });

  // ---------- development helpers ----------

  if (!config.isProd && mailer.kind === 'outbox') {
    app.get('/dev/outbox', (req, res) => send(res, views.outboxPage({ emails: mailer.list() })));
  }

  // ---------- errors ----------

  app.use((req, res) =>
    send(res, views.messagePage({ title: 'Not found', heading: 'Page not found', text: "We couldn't find that page." }), 404),
  );

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) log.error(err);
    send(res, views.messagePage({ title: 'Error', heading: 'Something went wrong', text: 'Please try again later.' }), status);
  });

  return app;
}
