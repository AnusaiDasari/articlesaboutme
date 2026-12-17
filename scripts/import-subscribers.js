// Moves subscribers from the old site into this one.
//
//   npm run import-subscribers -- old-subscribers.csv [--baseline]
//
// The CSV needs a header row with the columns email and nct_id (other columns are ignored).
// Imported subscribers start active, because they already signed up on the old site.
// --baseline marks every article published so far as already sent, so imported
// subscribers only get articles that appear after the move (recommended).
import fs from 'node:fs';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { isValidEmail, normalizeEmail } from '../src/util.js';

const [file, ...flags] = process.argv.slice(2);
if (!file) {
  console.error('Usage: npm run import-subscribers -- <file.csv> [--baseline]');
  process.exit(2);
}
const baseline = flags.includes('--baseline');

const config = loadConfig();
const { db, pubmed, trials } = buildDeps(config);

const rows = parseCsv(fs.readFileSync(file, 'utf8'));
const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
const emailCol = header.indexOf('email');
const nctCol = header.indexOf('nct_id');
if (emailCol < 0 || nctCol < 0) {
  console.error('The first row must name the columns, including email and nct_id.');
  process.exit(2);
}

const wanted = [];
let skipped = 0;
for (const cols of rows) {
  const email = normalizeEmail(cols[emailCol]);
  const nctId = String(cols[nctCol] ?? '').trim().toUpperCase();
  if (!isValidEmail(email) || !/^NCT\d{8}$/.test(nctId)) skipped += 1;
  else wanted.push({ email, nctId });
}

// Every network lookup happens before anything is written. If PubMed or ClinicalTrials.gov
// fails, nothing is imported and the script can simply be run again; otherwise subscribers
// imported without a baseline would be emailed every old article on the next daily check.
const pmidsByTrial = new Map();
const trialInfo = new Map();
if (baseline) {
  for (const nctId of new Set(wanted.map((w) => w.nctId))) {
    const fromPubmed = await pubmed.findPmidsForTrial(nctId);
    const trial = await trials.getTrial(nctId);
    if (trial) trialInfo.set(nctId, trial);
    pmidsByTrial.set(nctId, [...new Set([...fromPubmed, ...(trial?.resultPmids ?? [])].map(String))]);
  }
}

let imported = 0;
const markSent = db.raw.prepare('INSERT OR IGNORE INTO sent_articles (subscription_id, pmid, sent_at) VALUES (?, ?, ?)');
const at = new Date().toISOString();
db.raw.exec('BEGIN');
try {
  for (const { email, nctId } of wanted) {
    db.upsertTrial(trialInfo.get(nctId) ?? { nctId });
    const id = db.importActive(email, nctId);
    if (!id) {
      skipped += 1; // already here
      continue;
    }
    imported += 1;
    if (baseline) for (const pmid of pmidsByTrial.get(nctId)) markSent.run(id, pmid, at);
  }
  db.raw.exec('COMMIT');
} catch (err) {
  db.raw.exec('ROLLBACK');
  throw err;
}

console.log(JSON.stringify({ imported, skipped, trials: new Set(wanted.map((w) => w.nctId)).size, baseline }, null, 2));
db.close();

/** CSV rows, with quoted fields that may hold commas, quotes ("") or line breaks. */
function parseCsv(text) {
  const out = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim())) out.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) out.push(row);
  return out;
}
