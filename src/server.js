import { runAlertCheck } from './alerts.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { buildDeps } from './deps.js';
import { explainMailError } from './mailer.js';

const config = loadConfig();
const deps = buildDeps(config);
const app = createApp({ ...deps, config });

app.listen(config.port, config.host, () => {
  console.log(`ArticlesAboutMe is running at ${config.baseUrl}`);
  if (deps.mailer.kind === 'outbox') console.log(`Emails are saved, not sent. Read them at ${config.baseUrl}/dev/outbox`);
  if (deps.mailer.verify) {
    deps.mailer
      .verify()
      .then(() => console.log(`Emails are really sent through ${deps.mailer.via}, from ${deps.mailer.from}`))
      .catch((err) => console.error(`EMAIL LOGIN FAILED: ${explainMailError(err, deps.mailer)}`));
  }
});

// Optional: run the article check inside the web process. In production a daily
// cron job running `npm run check-articles` is simpler to watch.
if (config.checkIntervalHours > 0) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      console.log('article check:', JSON.stringify(await runAlertCheck({ ...deps, config })));
    } catch (err) {
      console.error('article check failed:', err);
    } finally {
      running = false;
    }
  };
  setInterval(run, config.checkIntervalHours * 3600 * 1000).unref();
}
