// Daily job: email subscribers about new articles.
// Run by cron on the server, for example:  15 6 * * *  cd /srv/articlesaboutme && npm run check-articles
import { runAlertCheck } from '../src/alerts.js';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';

const config = loadConfig();
const deps = buildDeps(config);
const started = Date.now();

const stats = await runAlertCheck({ ...deps, config });
console.log(JSON.stringify({ finishedAt: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), ...stats }, null, 2));
deps.db.close();
if (stats.errors.length) process.exitCode = 1;
