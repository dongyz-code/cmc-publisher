import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { dayJsformat } from '@m170/utils/node';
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

function runDate(date = new Date()) {
  return dayJsformat(date, 'YYYY-MM-DD');
}

function safeName(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]/gu, '_').slice(0, 120);
}

/** 当天临时目录。午夜清理只删除这一层的日期目录。 */
export function datedTempDir(date = new Date()) {
  const dir = join(DIRS.TEMP, runDate(date));
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** 一次发布或登录的浏览器截图、页面快照和控制台日志。 */
export function browserArtifactDir(taskId: string, date = new Date()) {
  const dir = join(datedTempDir(date), 'browser', safeName(taskId));
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Harness 操作日志。按日期存放，保留时间长于截图。 */
export function harnessLogFile(taskId: string, date = new Date()) {
  const dir = join(DIRS.LOG, 'harness', runDate(date));
  mkdirSync(dir, { recursive: true });
  return join(dir, `${safeName(taskId)}.log`);
}

/** pnpm 的无扩展名 shim 和 dsh.cmd 都不能被 Node 直接 spawn。入口脚本由当前 node 启动。 */
export const dshBin = join(
  root,
  'node_modules',
  '@deepseek-ai',
  'dsh',
  'lib',
  'bin.js',
);
export const browserPatch = join(root, 'harness', 'browser.cordis.yml');

/** 全局目录配置 */
export const { DIRS } = initDirs({
  root,
});

/** 创建临时目录相关 */
export const TEMP_DIRS = initTempDirs({
  tempDir: DIRS.TEMP,
});
