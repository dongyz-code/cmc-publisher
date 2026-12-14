import { copyFileSync, mkdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { dayJsformat } from '@m170/utils/node';
import { initDirs, initTempDirs } from '@/lib/utils/dirs.js';

const root = join(import.meta.dirname, '../../');

/** 服务根目录，package.json 所在位置。 */
export const rootDir = root;

export const dataDir = join(root, 'data');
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

/**
 * 一次 Harness 执行的工作目录，也是沙箱允许读写的根。
 * 任务说明、原稿副本、结果和截图都在这个目录里。
 */
export function harnessRunDir(taskId: string, date = new Date()) {
  const dir = join(datedTempDir(date), 'run', safeName(taskId));
  mkdirSync(join(dir, 'browser'), { recursive: true });
  return dir;
}

/** 把原稿复制进工作目录。返回 Harness 在当前目录里使用的文件名。 */
export function stageManuscript(workspace: string, filePath: string) {
  const name = `source${extname(filePath)}`;
  copyFileSync(filePath, join(workspace, name));
  return name;
}

/** 同一次执行里的浏览器截图、页面快照和控制台日志。 */
export function browserArtifactDir(taskId: string, date = new Date()) {
  return join(harnessRunDir(taskId, date), 'browser');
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
