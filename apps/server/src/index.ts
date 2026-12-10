import { mkdirSync } from 'node:fs';
import { pickObj } from '@m170/utils/node';
import { buildApp } from './app.js';
import { dataDir } from './configs/dirs.js';
import { ROOT } from './configs/env.js';
import { addSchedule, serverInit } from './configs/schedule.js';
import { HOST, PORT } from './configs/static.js';
import { logSection, prefixMap } from './configs/utils.js';
import { tableHealthCheck, tableInit } from './database/index.js';
import { closeIdleAccountBrowsers } from './hooks/customer-content/harness/browser-account.js';
import { openTaskStore } from './store/tasks.js';

logSection('CONF', pickObj(ROOT, ['MEDO_PROD']));
logSection('PREFIX', prefixMap);

mkdirSync(dataDir, { recursive: true });
await serverInit();
await tableInit({ list: '*' });
const health = await tableHealthCheck();
if (health.length) {
  console.error(health);
}

const store = await openTaskStore(ROOT.pg);
await closeIdleAccountBrowsers(store);
const app = buildApp({
  store,
  runner: process.env.PUBLISHER_RUNNER !== '0',
});

await app.listen({ host: HOST, port: PORT });
addSchedule(store);
console.log(`\nhttp://${HOST}:${PORT}/`);
