import { alertEmail } from './emails.js';
import { groupBy } from './util.js';

const newestFirst = (a, b) =>
  String(b.sortdate ?? '').localeCompare(String(a.sortdate ?? '')) || Number(b.pmid) - Number(a.pmid);

/**
 * The daily job. For each trial with active subscribers:
 *   1. collect article IDs (PMIDs) from PubMed ([si] search) and from the
 *      trial's "result" references on ClinicalTrials.gov;
 *   2. for each subscriber, email the PMIDs they haven't been sent yet;
 *   3. record what was sent, so nobody gets the same article twice.
 * A subscriber's first email lists every article published so far.
 * `subscriptionIds` limits the run to those subscriptions: used right after someone
 * confirms, so their first email arrives at once instead of at the next daily check.
 */
export async function runAlertCheck({ db, mailer, pubmed, trials, tokens, config, log = console, now = () => new Date(), subscriptionIds = null }) {
  const subs = subscriptionIds
    ? db.getSubscriptionsByIds(subscriptionIds).filter((s) => s.status === 'active')
    : db.activeSubscriptions();
  const stats = { activeSubscriptions: subs.length, trialsChecked: 0, emailsSent: 0, articlesSent: 0, errors: [] };

  for (const [nctId, trialSubs] of groupBy(subs, (s) => s.nct_id)) {
    try {
      await checkTrial(nctId, trialSubs);
    } catch (err) {
      stats.errors.push(`${nctId}: ${err.message}`);
    }
  }

  if (!subscriptionIds) stats.unconfirmedDeleted = db.purgeStalePending(30, now());
  return stats;

  async function checkTrial(nctId, trialSubs) {
    let title = trialSubs[0].title;
    let pmids;
    try {
      const fromPubmed = await pubmed.findPmidsForTrial(nctId);
      let fromRegistry = [];
      try {
        const trial = await trials.getTrial(nctId);
        if (trial) {
          fromRegistry = trial.resultPmids ?? [];
          db.upsertTrial(trial);
          title = trial.title || title;
        }
      } catch (err) {
        log.warn(`ClinicalTrials.gov lookup failed for ${nctId}: ${err.message}`);
      }
      pmids = [...new Set([...fromPubmed, ...fromRegistry].map(String))];
    } catch (err) {
      stats.errors.push(`${nctId}: ${err.message}`);
      return;
    }

    stats.trialsChecked += 1;
    db.setTrialChecked(nctId, now().toISOString());
    if (!pmids.length) return;

    const due = trialSubs
      .map((sub) => {
        const alreadySent = db.sentPmids(sub.id);
        return { sub, isFirst: alreadySent.size === 0, fresh: pmids.filter((p) => !alreadySent.has(p)) };
      })
      .filter(({ fresh }) => fresh.length);
    if (!due.length) return;

    // One lookup per trial, and only for articles somebody is about to be sent.
    let details;
    try {
      const needed = [...new Set(due.flatMap(({ fresh }) => fresh))];
      details = new Map((await pubmed.summaries(needed)).map((a) => [a.pmid, a]));
    } catch (err) {
      // Try again on the next run rather than send emails without titles.
      stats.errors.push(`${nctId} summaries: ${err.message}`);
      return;
    }

    for (const { sub, isFirst, fresh } of due) {
      const articles = fresh
        .map((pmid) => details.get(pmid) ?? { pmid, title: '', journal: '', pubdate: '', sortdate: '' })
        .sort(newestFirst);
      const unsubscribeUrl = `${config.baseUrl}/unsubscribe?t=${tokens.sign('unsub', sub.id)}`;
      const message = alertEmail({
        trial: { nctId, title },
        articles,
        isFirst,
        unsubscribeUrl,
        manageUrl: `${config.baseUrl}/subscriptions`,
      });

      try {
        await mailer.send({
          to: sub.email,
          ...message,
          headers: {
            'List-Unsubscribe': `<${unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        });
      } catch (err) {
        stats.errors.push(`email for subscription ${sub.id}: ${err.message}`);
        continue;
      }
      stats.emailsSent += 1;
      stats.articlesSent += fresh.length;
      try {
        db.markSent(sub.id, fresh, now().toISOString());
      } catch (err) {
        // The email went out; without this record the same articles would be sent again tomorrow.
        stats.errors.push(`subscription ${sub.id}: sent, but could not record it (${err.message})`);
      }
    }
  }
}
