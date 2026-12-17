import { openDb } from './db.js';
import { makeDrugNames } from './drugs.js';
import { makeMailer } from './mailer.js';
import { makeMeshClient } from './mesh.js';
import { makePubmedClient } from './pubmed.js';
import { makeSpeller } from './spelling.js';
import { makeTokens } from './tokens.js';
import { makeTrialsClient } from './trials.js';

/** Real services for the server and scripts. Tests build fakes instead. */
export function buildDeps(config) {
  return {
    db: openDb(config.dbPath),
    mailer: makeMailer(config.mail),
    trials: makeTrialsClient(),
    pubmed: makePubmedClient(config.ncbi),
    mesh: makeMeshClient(),
    speller: makeSpeller({ ncbi: config.ncbi }),
    drugs: makeDrugNames(),
    tokens: makeTokens(config.secret),
    log: console,
  };
}
