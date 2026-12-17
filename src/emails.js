import { html, pubmedSearchUrl, pubmedUrl, trialUrl } from './util.js';

/*
 * Email HTML is built for every mail app, not just browsers: tables for layout,
 * inline styles, fonts every app has (Georgia, Arial), and buttons made of a
 * coloured table cell. That is what Outlook for Windows (which renders with Word),
 * Gmail, Apple Mail, Yahoo and phone apps all display the same way.
 * Every email also has a plain-text version.
 */

const SIGNATURE = 'ArticlesAboutMe.org';
const C = { ink: '#121212', muted: '#55606a', rule: '#d4dce1', slate: '#2e6f8e', red: '#e3120b', page: '#eef2f4' };
const SANS = 'Arial,Helvetica,sans-serif';
const SERIF = "Georgia,'Times New Roman',serif";

const trialText = (t) => {
  const id = t.nctId ?? t.nct_id;
  return t.title ? `${id}: ${t.title}` : id;
};

function wrap({ title, preheader, body, footer }) {
  return String(html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.page};opacity:0;">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background-color:${C.page};">
<tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background-color:#ffffff;">
    <tr><td style="padding:0 32px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td bgcolor="${C.red}" style="background-color:${C.red};padding:22px 14px 10px;font-family:${SERIF};font-size:18px;line-height:20px;font-weight:bold;color:#ffffff;">ArticlesAboutMe</td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:28px 32px 4px;font-family:${SANS};font-size:16px;line-height:24px;color:${C.ink};">
${body}
    </td></tr>
    <tr><td style="padding:12px 32px 28px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="border-top:1px solid ${C.rule};padding-top:16px;font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};">${footer}</td>
      </tr></table>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`);
}

const h1 = (text) => html`<h1 style="margin:0 0 14px;font-family:${SERIF};font-size:26px;line-height:32px;font-weight:bold;color:${C.ink};">${text}</h1>`;
const p = (inner, extra = '') => html`<p style="margin:0 0 16px;${extra}">${inner}</p>`;
const small = (inner) => p(inner, `font-size:13px;line-height:20px;color:${C.muted};`);
const link = (href, label, extra = '') => html`<a href="${href}" style="color:${C.slate};${extra}">${label}</a>`;

function button(href, label) {
  return html`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px;"><tr>
  <td bgcolor="${C.ink}" style="background-color:${C.ink};padding:14px 26px;">
    <a href="${href}" style="font-family:${SANS};font-size:16px;line-height:20px;font-weight:bold;color:#ffffff;text-decoration:none;display:inline-block;">${label}</a>
  </td>
</tr></table>`;
}

/** Trials as ruled rows: the ID, then the title. */
function trialRows(trials) {
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-top:2px solid ${C.ink};">
${trials.map((t) => {
    const id = t.nctId ?? t.nct_id;
    return html`<tr><td style="padding:12px 0;border-bottom:1px solid ${C.rule};font-family:${SANS};font-size:14px;line-height:20px;">
  ${link(trialUrl(id), id, 'font-weight:bold;text-decoration:none;')}${
      t.title ? html`<br><span style="font-family:${SERIF};font-size:17px;line-height:24px;font-weight:bold;color:${C.ink};">${t.title}</span>` : ''
    }
</td></tr>`;
  })}
</table>`;
}

const trialsPhrase = (list) => (list.length === 1 ? 'the following clinical trial' : 'the following clinical trials');

export function confirmationEmail({ confirmUrl, pending, active = [] }) {
  const request = `We received a request to send email alerts to this address when new articles are published about ${trialsPhrase(pending)}:`;
  const ignore = "If you did not make this request, you can safely ignore this email. You won't get alerts unless you confirm.";
  const text = [
    'Hello,',
    '',
    request,
    ...pending.map((t) => `- ${trialText(t)}`),
    '',
    'To confirm your subscription, open the link below. It expires in 7 days.',
    confirmUrl,
    '',
    ...(active.length ? ['This address is already subscribed to alerts for:', ...active.map((t) => `- ${trialText(t)}`), ''] : []),
    ignore,
    '',
    SIGNATURE,
  ].join('\n');

  const subject = 'Confirm your ArticlesAboutMe alert';
  const body = wrap({
    title: subject,
    preheader: 'Please confirm your subscription. No alerts are sent until you do.',
    body: html`${h1('Please confirm your subscription')}
${p(request)}
${trialRows(pending)}
${button(confirmUrl, 'Confirm subscription')}
${small(html`This link expires in 7 days. If the button does not work, copy and paste this link into your browser: ${link(confirmUrl, confirmUrl, 'word-break:break-all;')}`)}
${active.length ? html`${p('This address is already subscribed to alerts for:')}${trialRows(active)}` : ''}`,
    footer: ignore,
  });

  return { subject, text, html: body };
}

export function alreadySubscribedEmail({ active, manageUrl }) {
  const text = [
    'Hello,',
    '',
    'We received a request to send alerts to this address. It is already subscribed to alerts for:',
    ...active.map((t) => `- ${trialText(t)}`),
    '',
    'To view or manage your alerts, open the link below. It expires in 24 hours.',
    manageUrl,
    '',
    'If you did not make this request, you can safely ignore this email.',
    '',
    SIGNATURE,
  ].join('\n');

  const subject = 'You already get these ArticlesAboutMe alerts';
  const body = wrap({
    title: subject,
    preheader: 'This address is already subscribed to alerts for these trials.',
    body: html`${h1('You are already subscribed')}
${p('We received a request to send alerts to this address. It is already subscribed to alerts for:')}
${trialRows(active)}
${button(manageUrl, 'Manage my alerts')}
${small('This link expires in 24 hours.')}`,
    footer: 'If you did not make this request, you can safely ignore this email.',
  });

  return { subject, text, html: body };
}

export function manageLinkEmail({ manageUrl }) {
  const text = [
    'Hello,',
    '',
    'Use this link to see your ArticlesAboutMe alerts and stop any of them (it works for 24 hours):',
    manageUrl,
    '',
    "If you didn't ask for this link, you can ignore this email.",
    '',
    SIGNATURE,
  ].join('\n');

  const subject = 'Your ArticlesAboutMe alerts';
  const body = wrap({
    title: subject,
    preheader: 'See your alerts and stop any of them.',
    body: html`${h1('Your alerts')}
${p('Use this button to see your alerts and stop any of them.')}
${button(manageUrl, 'See my alerts')}
${small(html`The link works for 24 hours. If the button doesn't work, copy this link into your browser: ${link(manageUrl, manageUrl, 'word-break:break-all;')}`)}`,
    footer: "If you didn't ask for this link, you can ignore this email.",
  });

  return { subject, text, html: body };
}

/**
 * The alert itself. `isFirst` is true for a subscriber's first email, which lists
 * every article published so far instead of only new ones.
 */
export function alertEmail({ trial, articles, isFirst, unsubscribeUrl, manageUrl, maxListed = 50 }) {
  const n = articles.length;
  const shown = articles.slice(0, maxListed);
  const more = n - shown.length;
  const noun = n === 1 ? 'article' : 'articles';
  const subject = isFirst ? `${n} ${noun} about trial ${trial.nctId}` : `${n} new ${noun} about trial ${trial.nctId}`;
  const intro = isFirst
    ? `${n === 1 ? 'This article has' : `These ${n} articles have`} been published so far about the clinical trial ${trialText(trial)}.`
    : `${n === 1 ? 'A new article has' : `${n} new articles have`} been published about the clinical trial ${trialText(trial)}.`;
  const metaLine = (a) => [a.journal, a.pubdate].filter(Boolean).join(', ');

  const text = [
    'Hello,',
    '',
    intro,
    '',
    ...shown.flatMap((a, i) => [`${i + 1}. ${a.title || `PubMed article ${a.pmid}`}`, ...(metaLine(a) ? [`   ${metaLine(a)}`] : []), `   ${pubmedUrl(a.pmid)}`, '']),
    ...(more > 0 ? [`...and ${more} more: ${pubmedSearchUrl(trial.nctId)}`, ''] : []),
    `The trial on ClinicalTrials.gov: ${trialUrl(trial.nctId)}`,
    '',
    `Stop alerts for this trial: ${unsubscribeUrl}`,
    `See or stop all your alerts: ${manageUrl}`,
    '',
    'You get this email because this address subscribed to alerts for this trial on ArticlesAboutMe.org.',
  ].join('\n');

  const heading = isFirst ? `${n} ${noun} so far` : `${n === 1 ? 'A new article' : `${n} new articles`}`;
  const body = wrap({
    title: subject,
    preheader: shown[0]?.title ?? subject,
    body: html`${h1(heading)}
${p(html`About trial ${link(trialUrl(trial.nctId), trial.nctId, 'font-weight:bold;')}${trial.title ? html`: ${trial.title}` : ''}`, `font-size:15px;line-height:22px;color:${C.muted};`)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-top:2px solid ${C.ink};">
${shown.map(
  (a) => html`<tr><td style="padding:16px 0;border-bottom:1px solid ${C.rule};">
  <a href="${pubmedUrl(a.pmid)}" style="font-family:${SERIF};font-size:19px;line-height:26px;font-weight:bold;color:${C.ink};text-decoration:none;">${a.title || `PubMed article ${a.pmid}`}</a>
  ${metaLine(a) ? html`<p style="margin:6px 0 0;font-family:${SANS};font-size:14px;line-height:20px;color:${C.muted};">${metaLine(a)}</p>` : ''}
  <p style="margin:8px 0 0;font-family:${SANS};font-size:14px;line-height:20px;">${link(pubmedUrl(a.pmid), 'Read on PubMed', 'font-weight:bold;')}</p>
</td></tr>`,
)}
</table>
${more > 0 ? p(link(pubmedSearchUrl(trial.nctId), `See ${more} more on PubMed`, 'font-weight:bold;')) : ''}
${button(trialUrl(trial.nctId), 'See the trial on ClinicalTrials.gov')}`,
    footer: html`You get this email because this address subscribed to alerts for trial ${trial.nctId} on ArticlesAboutMe.org.<br>${link(unsubscribeUrl, 'Stop alerts for this trial')} &nbsp;·&nbsp; ${link(manageUrl, 'See all your alerts')}`,
  });

  return { subject, text, html: body };
}
