import { listNames } from './drugs.js';
import { phaseLabel } from './trials.js';
import { escapeHtml, html, raw, titleCaseStatus, trialUrl } from './util.js';

const NAV = [
  ['/search', 'Find a trial', 'search'],
  ['/subscribe', 'Create alert', 'subscribe'],
  ['/subscriptions', 'My alerts', 'subscriptions'],
  ['/about', 'About', 'about'],
];

export function layout({ title = '', active = '', body }) {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title ? `${title} | ArticlesAboutMe` : 'ArticlesAboutMe: follow clinical trial results'}</title>
<meta name="description" content="Get an email when a new scientific article reports results from a clinical trial you follow.">
<meta name="color-scheme" content="light dark">
<link rel="stylesheet" href="/fonts/serif/opsz.css">
<link rel="stylesheet" href="/fonts/sans/index.css">
<link rel="stylesheet" href="/static/style.css">
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="top">
  <div class="wrap">
    <a class="brand" href="/">ArticlesAboutMe</a>
    <nav aria-label="Main">
      <ul>${NAV.map(([href, label, key]) => html`<li><a href="${href}"${key === active ? raw(' aria-current="page"') : ''}>${label}</a></li>`)}</ul>
    </nav>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="foot">
  <div class="wrap">
    <div>
      <strong>ArticlesAboutMe.org</strong>
      <p>Email alerts when new articles report results from a clinical trial. Trials come from ClinicalTrials.gov and articles from PubMed, both run by the U.S. National Library of Medicine.</p>
    </div>
    <p class="foot-links"><a href="/about">About</a><a href="/subscriptions">My alerts</a><a href="mailto:info@articlesaboutme.org">info@articlesaboutme.org</a></p>
  </div>
</footer>
</body>
</html>`;
}

/** A plain page: one column of text under the header. */
const page = (body, { wide = false } = {}) => html`<div class="wrap band"><div class="${wide ? '' : 'narrow'}">${body}</div></div>`;

function notice(kind, messages) {
  const list = (Array.isArray(messages) ? messages : [messages]).filter(Boolean);
  if (!list.length) return '';
  const role = kind === 'error' ? 'alert' : 'status';
  return html`<div class="notice ${kind}" role="${role}">${
    list.length === 1 ? html`<p>${list[0]}</p>` : html`<ul>${list.map((m) => html`<li>${m}</li>`)}</ul>`
  }</div>`;
}

const testModeNotice = (testMode) =>
  testMode
    ? notice(
        'info',
        html`<strong>Test mode:</strong> this computer saves emails instead of sending them. <a href="/dev/outbox">Open the saved email</a>. To really send, put SMTP_USER and SMTP_PASS in the .env file.`,
      )
    : '';

/** Tells people exactly what to look for, since school and work mail often files a new sender under Spam. */
function findItHint(subject) {
  return html`<div class="find-it">
  <dl>
    <dt>From</dt><dd>ArticlesAboutMe</dd>
    <dt>Subject</dt><dd>${subject}</dd>
  </dl>
  <p>Not in your inbox? Check your spam or junk folder and mark the email as <strong>Not spam</strong>, so future alerts reach your inbox. University and workplace email systems often filter messages from new senders.</p>
</div>`;
}

function trialLine(t) {
  const id = t.nctId ?? t.nct_id;
  return html`<a class="trial-id" href="${trialUrl(id)}" rel="noopener">${id}</a>${t.title ? html`<span class="trial-title">${t.title}</span>` : ''}`;
}

const trialList = (trials) => html`<ul class="trial-list">${trials.map((t) => html`<li>${trialLine(t)}</li>`)}</ul>`;

const hiddenToken = (token) => html`<input type="hidden" name="t" value="${token}">`;

/**
 * Spam trap: a hidden field people never see, so only bots fill it in. Its name must mean
 * nothing to browsers and password managers, or their autofill fills it and a real person
 * is treated as a bot (the old name, "website", did exactly that).
 */
export const TRAP_FIELD = 'aam_trap_7q';
const honeypot = html`<div class="hp" aria-hidden="true"><label for="${TRAP_FIELD}">Leave this empty</label><input id="${TRAP_FIELD}" name="${TRAP_FIELD}" type="text" value="" tabindex="-1" autocomplete="off" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other"></div>`;

function searchForm({ q = '', label = 'Condition, treatment, trial name or ID' } = {}) {
  return html`<form class="find" method="get" action="/search" role="search">
  <label for="q">${label}</label>
  <div class="find-row"><input id="q" name="q" type="search" value="${q}" placeholder="for example: type 2 diabetes" required><button type="submit">Find trials</button></div>
</form>`;
}

/** The home page's picture: what an alert looks like, with a real article from PubMed. */
const sampleAlert = html`<figure class="mail">
  <div class="mail-card" aria-label="Example alert email">
    <div class="mail-head">
      <p><span>From</span>ArticlesAboutMe</p>
      <p><span>Subject</span><b>1 new article about trial NCT04244448</b></p>
    </div>
    <div class="mail-body">
      <p class="mail-brand">ArticlesAboutMe</p>
      <p class="mail-trial">Trial NCT04244448: Bioequivalence of Solid/Crushed/Dissolved Forms of Biktarvy®</p>
      <p class="mail-title">Bioavailability of dissolved and crushed single tablets of bictegravir, emtricitabine, tenofovir alafenamide in healthy adults: the SOLUBIC randomized crossover study</p>
      <p class="mail-meta">Journal of Antimicrobial Chemotherapy · December 2022</p>
      <p><span class="mail-button">Read on PubMed</span></p>
      <p class="mail-stop"><span>Stop alerts for this trial</span> · See all your alerts</p>
    </div>
  </div>
  <figcaption>An example alert. The trial and article are real.</figcaption>
</figure>`;

export function homePage() {
  return layout({
    body: html`
<section class="wrap band hero">
  <div>
    <h1>Know when your trial's results are published</h1>
    <p class="lead">Follow a clinical trial, and we'll email you each time a new scientific article reports its results.</p>
    ${searchForm({ label: 'Your condition, a treatment, or a trial ID' })}
    <p class="try">Try <a href="/search?q=type+2+diabetes">type 2 diabetes</a>, <a href="/search?q=breast+cancer">breast cancer</a>, <a href="/search?q=HIV">HIV</a>, or a trial ID such as <a href="/subscribe?nct=NCT04244448">NCT04244448</a>.</p>
  </div>
  ${sampleAlert}
</section>
<section class="panel">
  <div class="wrap band how">
    <h2>How it works</h2>
    <div class="cols">
      <div><h3>Pick a trial</h3><p>Search by condition, treatment or name. Or enter the trial's ClinicalTrials.gov ID, which starts with NCT.</p></div>
      <div><h3>Confirm your email</h3><p>We send you one email with a button. Alerts start only after you press it.</p></div>
      <div><h3>Get each new article</h3><p>We check PubMed and ClinicalTrials.gov every day and send each new article's title, journal and link. You never get the same article twice.</p></div>
    </div>
  </div>
</section>`,
  });
}

function conditionPanel(profile, q) {
  if (!profile) return '';
  const chips = (items) => html`<ul class="chips">${items.map((x) => html`<li>${x}</li>`)}</ul>`;
  return html`<section class="term" aria-label="How we read your search">
  <div>
    <p class="term-label">Medical term for “${q}”</p>
    <h2>${profile.readableTerm}</h2>
    ${profile.categories.length ? html`<p class="cats">${profile.categories.join(' · ')}</p>` : ''}
    <p class="term-link"><a href="/about#how-we-find-studies">How we find and order studies</a></p>
  </div>
  <dl>
    ${profile.synonyms.length ? html`<div><dt>Also matching</dt><dd>${chips(profile.synonyms)}</dd></div>` : ''}
    ${profile.treatments.length ? html`<div><dt>Often studied</dt><dd>${chips(profile.treatments)}</dd></div>` : ''}
  </dl>
</section>`;
}

function matchFlags(r, profile) {
  if (!r.match) return '';
  const name = profile.readableTerm.toLowerCase();
  return html`<p class="flags">${
    r.match.about ? html`<span class="flag about">About ${name}</span>` : html`<span class="flag mentions">Mentions ${name}</span>`
  }${r.match.knownTreatment ? html`<span class="flag treat">Tests a common treatment</span>` : ''}</p>`;
}

function countLine(total, shown, profile) {
  const found = total === 1 ? '1 study on ClinicalTrials.gov.' : `${Number(total).toLocaleString('en-US')} studies on ClinicalTrials.gov.`;
  if (shown >= total) return found;
  return `${found} Showing the ${shown} most relevant${profile ? ', studies about the condition first' : ''}.`;
}

function spellingNote(spelling) {
  if (!spelling) return '';
  return html`<p class="spelling">Showing results for <strong>${spelling.corrected}</strong>, the closest spelling we found. <a href="/search?exact=1&amp;q=${encodeURIComponent(spelling.original)}">Search only for “${spelling.original}”</a></p>`;
}

function brandNote(brand) {
  if (!brand) return '';
  const generic = brand.ingredients.length === 1 ? brand.ingredients[0] : `${listNames(brand.ingredients)} together`;
  return html`<p class="spelling"><strong>${brand.name}</strong> is a brand name for <strong>${generic}</strong>. Showing studies that use either name. <a href="/search?exact=1&amp;q=${encodeURIComponent(brand.query)}">Search only for “${brand.query}”</a></p>`;
}

export function searchPage({ q = '', results = null, total = 0, profile = null, spelling = null, brand = null, error = '' } = {}) {
  let list = '';
  if (results && !results.length) {
    list = html`<p class="count">No trials found for “${q}”. Try a broader term.</p>`;
  } else if (results) {
    list = html`${conditionPanel(profile, q)}
<p class="count">${countLine(total, results.length, profile)}</p>
<ul class="results">${results.map((r) => {
      const meta = [r.nctId, r.status && titleCaseStatus(r.status), phaseLabel(r.phases)].filter(Boolean);
      return html`<li>
  <div>
    <h2><a href="${trialUrl(r.nctId)}" rel="noopener">${r.title || r.nctId}</a></h2>
    <p class="meta">${meta.join(' · ')}</p>
    ${matchFlags(r, profile)}
    ${r.conditions?.length ? html`<p class="conditions">${r.conditions.slice(0, 4).join(', ')}</p>` : ''}
  </div>
  <a class="button quiet small" href="/subscribe?nct=${r.nctId}">Create alert</a>
</li>`;
    })}</ul>`;
  }

  return layout({
    title: q ? `Search: ${q}` : 'Find a trial',
    active: 'search',
    body: page(
      html`<h1>Find a trial</h1>
${searchForm({ q })}
${spellingNote(spelling)}
${brandNote(brand)}
${notice('error', error)}
${list}`,
      { wide: true },
    ),
  });
}

export function subscribeForm({ values = {}, errors = [] } = {}) {
  return layout({
    title: 'Create an alert',
    active: 'subscribe',
    body: page(html`
<h1>Create an alert</h1>
<p class="lead">Enter one or more ClinicalTrials.gov IDs and your email. Separate several IDs with commas or spaces.</p>
${notice('error', errors)}
<form class="form" method="post" action="/subscribe">
  <label for="nctNumbers">Trial ID(s)</label>
  <input id="nctNumbers" name="nctNumbers" value="${values.nctNumbers ?? ''}" placeholder="NCT04244448" autocomplete="off" required>
  <p class="hint">Don't know the ID? <a href="/search">Search for a trial</a>.</p>
  <label for="email">Email</label>
  <input id="email" name="email" type="email" value="${values.email ?? ''}" autocomplete="email" required>
  ${honeypot}
  <button type="submit">Create alert</button>
</form>
<p class="fine">We use your email only to send these alerts. Every email has a link to stop them.</p>`),
  });
}

export function checkEmailPage({ email, trials = [], testMode = false }) {
  return layout({
    title: 'Check your email',
    active: 'subscribe',
    body: page(html`
<h1>Check your email</h1>
${testModeNotice(testMode)}
<p class="lead">We sent a confirmation email to <strong>${email}</strong>. Open it and select <strong>Confirm subscription</strong> to start receiving alerts. The link expires in 7 days.</p>
${findItHint('Confirm your ArticlesAboutMe alert')}
${trials.length ? html`<h2 class="small-head">You asked for alerts about</h2>${trialList(trials)}` : ''}
<p class="fine">Already subscribed? Then the email says so instead, with a link to manage your alerts.</p>
<p class="fine">Didn't receive it, or used the wrong address? <a href="/subscribe${trials.length ? `?nct=${trials.map((t) => t.nctId ?? t.nct_id).join(',')}` : ''}">Sign up again</a></p>`),
  });
}

export function confirmPromptPage({ token, subs }) {
  return layout({
    title: 'Confirm your subscription',
    body: page(html`
<h1>Confirming your subscription…</h1>
<p class="lead">Email alerts for <strong>${subs[0].email}</strong> about:</p>
${trialList(subs)}
<form id="confirm-form" method="post" action="/confirm">${hiddenToken(token)}<button type="submit">Confirm subscription</button></form>
<p class="fine">This page confirms on its own. If it doesn't continue, select Confirm subscription.</p>
<script src="/static/confirm.js" defer></script>`),
  });
}

export function confirmDonePage({ subs, sendingNow = false }) {
  return layout({
    title: 'Alerts started',
    body: page(html`
<h1>You're subscribed</h1>
${notice('ok', 'Your alerts are on.')}
<p class="lead">We will email <strong>${subs[0].email}</strong> when new articles are published about:</p>
${trialList(subs)}
<p>${sendingNow
  ? "Articles already published that we haven't sent you are on their way to your inbox now. If there are none yet, we'll email you when the first one is published. We check every day."
  : "We check for new articles every day and email you when one is published."}</p>
<p class="actions"><a class="button" href="/search">Follow another trial</a><a class="button quiet" href="/subscriptions">Manage your alerts</a></p>`),
  });
}

export function alertsStoppedPage({ subs }) {
  return layout({
    title: 'Alerts stopped',
    body: page(html`
<h1>These alerts are stopped</h1>
${trialList(subs)}
<p>To get them again, <a href="/subscribe?nct=${subs.map((s) => s.nct_id).join(',')}">sign up again</a>.</p>`),
  });
}

export function invalidLinkPage() {
  return layout({
    title: 'Link not valid',
    body: page(html`
<h1>This link has expired or isn't valid</h1>
<p class="lead">Confirmation links work for 7 days, and links to manage your alerts work for 24 hours.</p>
<p class="actions"><a class="button" href="/subscriptions">Get a new link</a><a class="button quiet" href="/subscribe">Sign up again</a></p>`),
  });
}

export function unsubscribePromptPage({ token, sub }) {
  return layout({
    title: 'Stop alerts',
    body: page(html`
<h1>Stop these alerts?</h1>
<p class="lead">You'll no longer get emails at <strong>${sub.email}</strong> about:</p>
${trialList([sub])}
<form method="post" action="/unsubscribe">${hiddenToken(token)}<button type="submit" class="danger">Stop alerts</button></form>`),
  });
}

export function unsubscribeDonePage({ sub }) {
  return layout({
    title: 'Unsubscribed',
    body: page(html`
<h1>You're unsubscribed</h1>
${notice('ok', `You won't get more emails about ${sub.nct_id}.`)}
<p class="actions"><a class="button quiet" href="/subscribe?nct=${sub.nct_id}">Subscribe again</a><a class="button quiet" href="/subscriptions">See all your alerts</a></p>`),
  });
}

export function requestLinkPage({ kind = 'manage', email = '', errors = [] } = {}) {
  const stopping = kind === 'unsubscribe';
  return layout({
    title: stopping ? 'Stop your alerts' : 'My alerts',
    active: stopping ? '' : 'subscriptions',
    body: page(html`
<h1>${stopping ? 'Stop your alerts' : 'My alerts'}</h1>
<p class="lead">Enter your email and we'll send you a link to see your alerts and stop any of them. The link works for 24 hours.</p>
${notice('error', errors)}
<form class="form" method="post" action="${stopping ? '/unsubscribe' : '/subscriptions'}">
  <label for="email">Email</label>
  <input id="email" name="email" type="email" value="${email}" autocomplete="email" required>
  ${honeypot}
  <button type="submit">Send me a link</button>
</form>
<p class="fine">Got an alert email? Its "Stop alerts" link works right away, with no new link needed.</p>`),
  });
}

export function linkSentPage({ email, testMode = false }) {
  return layout({
    title: 'Check your email',
    active: 'subscriptions',
    body: page(html`
<h1>Check your email</h1>
${testModeNotice(testMode)}
<p class="lead">If <strong>${email}</strong> has active alerts, we sent it a link to view and manage them. The link expires in 24 hours.</p>
${findItHint('Your ArticlesAboutMe alerts')}`),
  });
}

export function managePage({ token, email, subs, notice: message = '' }) {
  const anyActive = subs.some((s) => s.status === 'active');
  return layout({
    title: 'My alerts',
    active: 'subscriptions',
    body: page(html`
<h1>My alerts</h1>
<p class="lead">Alerts for <strong>${email}</strong></p>
${notice('ok', message)}
${subs.length
  ? html`<ul class="manage-list">${subs.map(
      (s) => html`<li class="${s.status}">
  <div>${trialLine(s)}<span class="status">${s.status === 'active' ? 'On' : 'Stopped'}</span></div>
  ${s.status === 'active'
    ? html`<form method="post" action="/manage">${hiddenToken(token)}<input type="hidden" name="action" value="stop"><input type="hidden" name="id" value="${s.id}"><button type="submit" class="quiet small" aria-label="Stop alerts for ${s.nct_id}">Stop</button></form>`
    : html`<a class="button quiet small" href="/subscribe?nct=${s.nct_id}">Turn back on</a>`}
</li>`,
    )}</ul>`
  : html`<p>No alerts for this address.</p>`}
<p class="actions">${anyActive ? html`<form method="post" action="/manage">${hiddenToken(token)}<input type="hidden" name="action" value="stop-all"><button type="submit" class="danger">Stop all alerts</button></form>` : ''}<a class="button quiet" href="/search">Follow another trial</a></p>`),
  });
}

/** [name, title, organization], in the order the original site listed them. */
const TEAM = [
  ['James J. Cimino, M.D.', 'Chair, Department of Biomedical Informatics and Data Science, Heersink School of Medicine', 'University of Alabama at Birmingham'],
  ['Vojtech Huser, M.D., Ph.D.', 'Assistant Clinical Investigator, Laboratory of Informatics Development', 'NIH Clinical Center'],
  ['Chunhua Weng, Ph.D., M.S.', 'Professor, Department of Biomedical Informatics', 'Columbia University'],
  ['Anil Yaman, M.S.', 'Research Associate, Department of Biomedical Informatics', 'Columbia University'],
  ['Yat So, B.S.', 'Senior Programmer Analyst, Irving Institute for Clinical and Translational Research', 'Columbia University'],
];

export function aboutPage() {
  return layout({
    title: 'About',
    active: 'about',
    body: html`
<div class="wrap band about">
  <header class="about-head">
    <h1>About ArticlesAboutMe</h1>
    <p class="lead">ArticlesAboutMe.org lets you follow a clinical study. It emails you every time a new scientific article reports results from that study.</p>
  </header>
  <section class="about-row" id="how-we-find-studies">
    <h2>How we find studies</h2>
    <p>We search ClinicalTrials.gov, the U.S. government's list of clinical studies, including other names for your condition, so you see a study even when it uses a different name. Every study shown names your condition. Studies about it come before studies that only mention it, and studies testing a usual treatment rank a little higher.</p>
  </section>
  <section class="about-row" id="team">
    <h2>Team</h2>
    <ul class="team">${TEAM.map(([name, title, org]) => html`<li><strong>${name}</strong><span>${title}<br><em>${org}</em></span></li>`)}</ul>
  </section>
</div>`,
  });
}

export function messagePage({ title, heading, text }) {
  return layout({ title, body: page(html`<h1>${heading}</h1><p class="lead">${text}</p><p><a href="/">Go to the home page</a></p>`) });
}

/** Development only: shows the emails the app would have sent, as they would look. */
export function outboxPage({ emails }) {
  const linkify = (text) => raw(escapeHtml(text).replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`));
  return layout({
    title: 'Outbox',
    body: page(
      html`
<h1>Outbox</h1>
<p class="lead">Test mode: emails are saved here instead of being sent. Newest first.</p>
<div class="outbox">${emails.length
  ? emails.map(
      (e) => html`<article>
  <h2>${e.subject}</h2>
  <p class="meta">To ${e.to} · ${e.date}</p>
  ${e.html ? html`<iframe title="${e.subject}" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${e.html.replace('<head>', '<head><base target="_blank">')}"></iframe>` : ''}
  <details><summary>Plain-text version, with working links</summary><pre>${linkify(e.text)}</pre></details>
</article>`,
    )
  : html`<p>No emails yet.</p>`}</div>`,
      { wide: true },
    ),
  });
}
