# ArticlesAboutMe.org 2.0

Email alerts when a new scientific article reports results from a clinical trial.
A rebuild of articlesaboutme.org (Department of Biomedical Informatics, Columbia University).

## What it does

- **Find a trial** by condition, treatment, name or NCT ID. A condition search shows the
  medical (MeSH) term, other names for it, its disease categories and the treatments most
  often studied, and orders studies with three checks (see `src/conditions.js`).
- **Create an alert** for one or more trials. Alerts start only after the person confirms
  by email (double opt-in).
- **Daily check** (`npm run check-articles`): finds articles about each trial in PubMed
  (`NCT…[si]`) and in the trial's ClinicalTrials.gov result references, and emails each
  subscriber the ones they haven't had yet. The first email lists everything published so far.
- **Stop alerts** from any email: a "Stop alerts" link, plus the one-click unsubscribe
  header that Gmail and Yahoo show as their own button. "My alerts" emails a 24-hour link
  to see and stop every alert for an address.

### Fixed from the old site

| Old site | Now |
|---|---|
| `/unsubscribe` returned a server error | Works, and every email has its own stop link |
| No unsubscribe link in emails | Link in every email + one-click unsubscribe header |
| Anyone could sign up any address | Email confirmation first; hidden-field bot trap; rate limits |
| "My Subscriptions" not built | Built |
| Trial ID only | Search by condition or name; trial title shown before confirming |
| Retired Google Analytics tag | No tracking |
| One email setup | Sends through any provider; emails display right in every mail app |

## Run it on your laptop

Needs Node.js 22.13 or newer (it uses Node's built-in SQLite).

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:3000. Until you add an email login, emails are not sent: read them at
http://localhost:3000/dev/outbox.

### Send real email

Put a mailbox and its **app password** (not the normal password) in `.env`:

```
SMTP_USER=you@gmail.com
SMTP_PASS=abcd efgh ijkl mnop
```

The provider is worked out from the address: Gmail, Outlook.com/Hotmail/Live, Yahoo, iCloud,
AOL, Zoho and Fastmail. A Microsoft 365 work or school mailbox also needs
`SMTP_PROVIDER=microsoft365` (and IT must allow SMTP). Sending services work too:
`SMTP_PROVIDER=ses`, `brevo`, `sendgrid`, `mailgun`, `postmark` or `resend`. Anything else:
`SMTP_HOST` and `SMTP_PORT`. Then check it:

```bash
npm run send-test-email -- you@example.com
```

The server also checks the login when it starts and prints the provider's own fix if it is refused.

Emails are built to display the same in Gmail, Outlook (including Outlook for Windows), Apple
Mail, Yahoo and phone apps: table layout, inline styles, common fonts, and a plain-text version.

To send the alert emails for confirmed sign-ups:

```bash
npm run check-articles
```

## Tests

```bash
npm test
```

The tests use fake ClinicalTrials.gov, PubMed and MeSH services and an in-memory database,
so they run offline in under a second.

## Project layout

```
src/server.js       starts the web server
src/app.js          pages and forms (routes)
src/views.js        HTML for each page
src/emails.js       email text and HTML
src/alerts.js       the daily article check
src/conditions.js   condition summary and study ordering
src/trials.js       ClinicalTrials.gov API
src/pubmed.js       PubMed (NCBI E-utilities)
src/mesh.js         MeSH other names (NLM)
src/drugs.js        brand and generic drug names (RxNorm)
src/spelling.js     spelling suggestions (NCBI, RxNorm)
src/mailer.js       sends email, or saves it in test mode
src/db.js           SQLite tables and queries
src/tokens.js       signed links in emails
scripts/            check-articles (cron) and import-subscribers
public/style.css    the look
test/               automated tests
```

## Put it on the server

On the existing Ubuntu + Apache machine:

1. Install Node.js 22 LTS or newer, copy this folder to `/srv/articlesaboutme`, run `npm ci --omit=dev`,
   then let the service user write its database and logs:

   ```bash
   sudo mkdir -p /srv/articlesaboutme/data /srv/articlesaboutme/logs
   sudo chown www-data: /srv/articlesaboutme/data /srv/articlesaboutme/logs
   ```

2. Create `.env` with `NODE_ENV=production`, `BASE_URL=https://articlesaboutme.org`, a random
   `APP_SECRET` (`openssl rand -hex 32`), `NCBI_EMAIL`, an `NCBI_API_KEY` (free from an NCBI
   account; it raises PubMed's limit from 3 to 10 requests a second), and a sending service:
   `SMTP_PROVIDER=ses` (or brevo, sendgrid…), `SMTP_USER`, `SMTP_PASS`,
   `MAIL_FROM=ArticlesAboutMe <info@articlesaboutme.org>`. So that Gmail, Outlook and Yahoo
   put the emails in the inbox, add the service's SPF and DKIM records and a DMARC record
   (`_dmarc.articlesaboutme.org TXT "v=DMARC1; p=none"`) to the domain's DNS.
   `.env` holds passwords: `sudo chown root:www-data .env && sudo chmod 640 .env`.
3. Run it as a service (`/etc/systemd/system/articlesaboutme.service`):

   ```ini
   [Unit]
   Description=ArticlesAboutMe
   After=network.target

   [Service]
   WorkingDirectory=/srv/articlesaboutme
   ExecStart=/usr/bin/npm start
   Restart=always
   User=www-data

   [Install]
   WantedBy=multi-user.target
   ```

4. Point Apache at it (in the `articlesaboutme.org` HTTPS site):

   ```apache
   ProxyPreserveHost On
   ProxyPass        / http://127.0.0.1:3000/
   ProxyPassReverse / http://127.0.0.1:3000/
   ```

5. Daily article check (`crontab -u www-data -e`). The log goes in the app's own `logs/` folder,
   which www-data can write to (it can't create files in `/var/log`, and cron then skips the job
   without saying so):

   ```cron
   15 6 * * * cd /srv/articlesaboutme && npm run -s check-articles >> logs/check.log 2>&1
   ```

   The check prints a summary with an `errors` list; read `logs/check.log` after the first runs.

6. Back up the database daily. It is one file, `data/articlesaboutme.db`, but copying it while
   the app runs can give a broken copy; use SQLite's own backup instead (as root, `crontab -e`):

   ```cron
   45 6 * * * sqlite3 /srv/articlesaboutme/data/articlesaboutme.db ".backup /var/backups/articlesaboutme-$(date +\%a).db"
   ```

   That keeps one copy for each day of the week.

## Moving subscribers from the old site

Export the old subscribers as a CSV with the columns `email` and `nct_id`, then:

```bash
npm run import-subscribers -- old-subscribers.csv --baseline
```

They start active (they already signed up). `--baseline` marks every article published so
far as already sent, so they only get articles that appear after the move. It looks up every
trial before writing anything, so if PubMed or ClinicalTrials.gov fails, nothing is imported
and you can run it again.

## Data sources

- ClinicalTrials.gov API v2 (NIH, U.S. National Library of Medicine): trials, search, result references
- PubMed via NCBI E-utilities: articles that list a trial's NCT number
- MeSH (NLM): other names for conditions
