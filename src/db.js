import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS trials (
  nct_id          TEXT PRIMARY KEY,
  title           TEXT,
  status          TEXT,
  last_checked_at TEXT
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  email           TEXT NOT NULL,
  nct_id          TEXT NOT NULL REFERENCES trials(nct_id),
  status          TEXT NOT NULL CHECK (status IN ('pending', 'active', 'unsubscribed')),
  created_at      TEXT NOT NULL,
  confirmed_at    TEXT,
  unsubscribed_at TEXT,
  UNIQUE (email, nct_id)
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_email ON subscriptions(email);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status, nct_id);

-- Which articles each subscription has already been emailed about.
CREATE TABLE IF NOT EXISTS sent_articles (
  subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  pmid            TEXT NOT NULL,
  sent_at         TEXT NOT NULL,
  PRIMARY KEY (subscription_id, pmid)
);
`;

const SUB_COLUMNS = `s.id, s.email, s.nct_id, s.status, s.created_at, s.confirmed_at, s.unsubscribed_at, t.title`;

export function openDb(file = ':memory:') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  // The web app and the daily check share this file: wait up to 5 s for a lock instead of failing.
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.exec(SCHEMA);
  const nowIso = () => new Date().toISOString();

  const q = {
    upsertTrial: db.prepare(`
      INSERT INTO trials (nct_id, title, status) VALUES (?, ?, ?)
      ON CONFLICT(nct_id) DO UPDATE SET
        title = COALESCE(excluded.title, trials.title),
        status = COALESCE(excluded.status, trials.status)`),
    setTrialChecked: db.prepare(`UPDATE trials SET last_checked_at = ? WHERE nct_id = ?`),
    findSub: db.prepare(`SELECT * FROM subscriptions WHERE email = ? AND nct_id = ?`),
    insertSub: db.prepare(`INSERT INTO subscriptions (email, nct_id, status, created_at) VALUES (?, ?, 'pending', ?)`),
    importSub: db.prepare(`
      INSERT OR IGNORE INTO subscriptions (email, nct_id, status, created_at, confirmed_at)
      VALUES (?, ?, 'active', ?, ?)`),
    resetPending: db.prepare(`
      UPDATE subscriptions SET status = 'pending', created_at = ?, confirmed_at = NULL, unsubscribed_at = NULL
      WHERE id = ?`),
    getSub: db.prepare(`SELECT ${SUB_COLUMNS} FROM subscriptions s JOIN trials t ON t.nct_id = s.nct_id WHERE s.id = ?`),
    listByEmail: db.prepare(`
      SELECT ${SUB_COLUMNS} FROM subscriptions s JOIN trials t ON t.nct_id = s.nct_id
      WHERE s.email = ? ORDER BY s.nct_id`),
    unsubscribe: db.prepare(`
      UPDATE subscriptions SET status = 'unsubscribed', unsubscribed_at = ?
      WHERE id = ? AND status != 'unsubscribed'`),
    unsubscribeAll: db.prepare(`
      UPDATE subscriptions SET status = 'unsubscribed', unsubscribed_at = ?
      WHERE email = ? AND status = 'active'`),
    active: db.prepare(`
      SELECT ${SUB_COLUMNS} FROM subscriptions s JOIN trials t ON t.nct_id = s.nct_id
      WHERE s.status = 'active' ORDER BY s.nct_id, s.id`),
    sentPmids: db.prepare(`SELECT pmid FROM sent_articles WHERE subscription_id = ?`),
    markSent: db.prepare(`INSERT OR IGNORE INTO sent_articles (subscription_id, pmid, sent_at) VALUES (?, ?, ?)`),
    purgePending: db.prepare(`DELETE FROM subscriptions WHERE status = 'pending' AND created_at < ?`),
  };

  const placeholders = (n) => Array(n).fill('?').join(', ');

  return {
    raw: db,

    upsertTrial({ nctId, title, status }) {
      q.upsertTrial.run(nctId, title || null, status || null);
    },

    setTrialChecked(nctId, at = nowIso()) {
      q.setTrialChecked.run(at, nctId);
    },

    /** Creates a pending subscription, or re-opens one that was pending or unsubscribed. */
    createOrRefreshPending(email, nctId) {
      const existing = q.findSub.get(email, nctId);
      if (!existing) {
        const result = q.insertSub.run(email, nctId, nowIso());
        return { id: Number(result.lastInsertRowid), status: 'pending' };
      }
      if (existing.status === 'active') return { id: existing.id, status: 'active' };
      q.resetPending.run(nowIso(), existing.id);
      return { id: existing.id, status: 'pending' };
    },

    /** For moving subscribers from the old site: they already agreed, so they start active. */
    importActive(email, nctId) {
      const at = nowIso();
      const result = q.importSub.run(email, nctId, at, at);
      return result.changes ? Number(result.lastInsertRowid) : null;
    },

    confirm(ids) {
      if (!ids.length) return 0;
      const stmt = db.prepare(`
        UPDATE subscriptions SET status = 'active', confirmed_at = ?
        WHERE status = 'pending' AND id IN (${placeholders(ids.length)})`);
      return Number(stmt.run(nowIso(), ...ids).changes);
    },

    getSubscription(id) {
      return q.getSub.get(id) ?? null;
    },

    getSubscriptionsByIds(ids) {
      if (!ids.length) return [];
      return db
        .prepare(`SELECT ${SUB_COLUMNS} FROM subscriptions s JOIN trials t ON t.nct_id = s.nct_id
                  WHERE s.id IN (${placeholders(ids.length)}) ORDER BY s.nct_id`)
        .all(...ids);
    },

    listByEmail(email) {
      return q.listByEmail.all(email);
    },

    unsubscribe(id) {
      return Number(q.unsubscribe.run(nowIso(), id).changes);
    },

    unsubscribeAll(email) {
      return Number(q.unsubscribeAll.run(nowIso(), email).changes);
    },

    activeSubscriptions() {
      return q.active.all();
    },

    sentPmids(subscriptionId) {
      return new Set(q.sentPmids.all(subscriptionId).map((row) => row.pmid));
    },

    markSent(subscriptionId, pmids, at = nowIso()) {
      db.exec('BEGIN');
      try {
        for (const pmid of pmids) q.markSent.run(subscriptionId, String(pmid), at);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    /** Sign-ups nobody confirmed are deleted after `days`, so we don't keep those addresses. */
    purgeStalePending(days = 30, now = new Date()) {
      const cutoff = new Date(now.getTime() - days * 24 * 3600 * 1000).toISOString();
      return Number(q.purgePending.run(cutoff).changes);
    },

    close() {
      db.close();
    },
  };
}
