import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = fileURLToPath(new URL('..', import.meta.url));

export const dataDir = join(rootDir, 'data');
export const tasksDir = join(rootDir, 'tasks');
export const resultsDir = join(rootDir, 'results');
export const browsersDir = join(dataDir, 'browsers');
export const patchesDir = join(dataDir, 'patches');
export const dbPath = join(dataDir, 'publisher.sqlite');

export const dshHome = join(rootDir, '.dsh');
export const dshBin = join(rootDir, 'node_modules', '.bin', 'dsh');
export const browserPatch = join(rootDir, 'harness', 'browser.cordis.yml');

/** 一次性执行用的 profile，来自 headless 模板，不启动 Web UI。 */
export const runProfile = 'publisher-run';

export const port = Number(process.env.PORT || 3090);
export const taskTimeoutMs = Number(process.env.PUBLISHER_TASK_TIMEOUT_MS || 15 * 60 * 1000);
/** 同时执行的发布数。同一个账号仍然只会跑一条。 */
export const queueConcurrency = Math.max(
  1,
  Number(process.env.PUBLISHER_QUEUE_CONCURRENCY || 1),
);
