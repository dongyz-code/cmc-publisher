import { join } from 'node:path';
import { initDirs, initTempDirs } from '@/lib/utils/dirs.js';

const root = join(import.meta.dirname, '../../');

/** 服务根目录，package.json 所在位置。 */
export const rootDir = root;

export const dataDir = join(root, 'data');
export const tasksDir = join(root, 'tasks');
export const resultsDir = join(root, 'results');
export const browsersDir = join(dataDir, 'browsers');
export const patchesDir = join(dataDir, 'patches');

export const dshHome = join(root, '.dsh');
export const dshBin = join(root, 'node_modules', '.bin', 'dsh');
export const browserPatch = join(root, 'harness', 'browser.cordis.yml');

/** 全局目录配置 */
export const { DIRS } = initDirs({
  root,
});

/** 创建临时目录相关 */
export const TEMP_DIRS = initTempDirs({
  tempDir: DIRS.TEMP,
});
