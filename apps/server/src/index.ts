import { mkdirSync } from 'node:fs';

import { buildApp } from './app.js';
import { dataDir, dbPath, port } from './config.js';
import { TaskStore } from './store/tasks.js';

mkdirSync(dataDir, { recursive: true });

const app = buildApp({
  store: new TaskStore(dbPath),
  runner: process.env.PUBLISHER_RUNNER !== '0',
});

await app.listen({ host: '127.0.0.1', port });
console.log(`cmc-publisher http://127.0.0.1:${port}`);
