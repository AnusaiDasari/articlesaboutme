// Small helpers shared by pages, emails and the alert job.

/** HTML that is already safe and must not be escaped again. */
export class Raw {
  constructor(value) {
    this.value = String(value);
  }
  toString() {
    return this.value;
  }
}

export const raw = (value) => new Raw(value);

export function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

function renderValue(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof Raw) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  return escapeHtml(value);
}

/**
 * Tagged template for HTML: every ${value} is escaped unless it is Raw
 * (for example the result of another html`` call). This keeps user input
 * from ever being written into a page as markup.
 */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += renderValue(values[i]) + strings[i + 1];
  return new Raw(out);
}

export function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

/** name+anything@example.com reaches name@example.com, so rate limits count them together. */
export function rateLimitKey(email) {
  const at = email.lastIndexOf('@');
  if (at < 0) return email;
  return `${email.slice(0, at).split('+')[0]}${email.slice(at)}`;
}

// The unquoted address form of RFC 5322 (letters in any alphabet). Allowing only these characters
// matters: mail libraries read ":" "(" and quotes as syntax, so "x:a@b.com" would be sent to a@b.com.
const EMAIL = /^[\p{L}\p{M}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{M}\p{N}-]+(\.[\p{L}\p{M}\p{N}-]+)+$/u;

export function isValidEmail(email) {
  return email.length <= 254 && EMAIL.test(email);
}

export function groupBy(items, keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

/** "ACTIVE_NOT_RECRUITING" -> "Active Not Recruiting" */
export function titleCaseStatus(status) {
  return String(status ?? '')
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

export const trialUrl = (nctId) => `https://clinicaltrials.gov/study/${nctId}`;
export const pubmedUrl = (pmid) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
export const pubmedSearchUrl = (nctId) => `https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(`${nctId}[si]`)}`;
