import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { dayJsformat, fse } from '@m170/utils/node';

type InitDirOpts<T extends string> = {
  /** 应用根路径（package.json 所在目录） */
  root: string;
  /** 补充目录配置, static/extra 下 */
  extra?: T[];
};

export function initDirs<K extends string = string>({
  root,
  extra = [],
}: InitDirOpts<K>) {
  const CONFIG_FILE = join(root, '.conf/conf.json');
  const STATIC_DATA = join(root, 'static-data');
  const STATIC = join(root, 'static');
  const LOG = join(STATIC, 'logs');
  const TEMP = join(STATIC, 'temp');

  const EXTRA = {} as Record<K, string>;
  extra.forEach((key) => {
    EXTRA[key] = join(STATIC, 'extra', key);
  });

  async function ensure() {
    await Promise.all(
      [LOG, TEMP, ...(Object.values(EXTRA) as string[])].map((dir) =>
        fse.ensureDir(dir),
      ),
    );
  }

  return {
    /** 全局目录配置 */
    DIRS: {
      /** 确保所有定义的目录存在 */
      ensure,
      /** 应用配置文件 */
      CONFIG_FILE,
      /** 应用根路径（package.json 所在目录） */
      ROOT: root,
      /** 应用静态数据目录 */
      STATIC_DATA,
      /** 应用运行过程中产生的文件夹, 静态目录 */
      STATIC,
      /** 日志文件夹 */
      LOG,
      /** 临时文件夹，需要定期清理 */
      TEMP,
      /** 补充的文件夹 */
      EXTRA,
    },
  };
}

/** 临时文件夹 */
export function initTempDirs({
  tempDir,
  keepDay = 3,
}: {
  /** 指定临时目录文件夹 */
  tempDir: string;
  /** 临时目录最大保留天数（整数） */
  keepDay?: number;
}) {
  keepDay = Math.floor(keepDay);
  if (keepDay < 1) {
    keepDay = 1;
  }

  /** 移除过期临时目录 */
  async function removeDirs() {
    const now = new Date();
    now.setDate(now.getDate() - keepDay - 1);

    const dateStr = dayJsformat(now, 'YYYY-MM-DD');
    const dirs = await fse.readdir(tempDir);

    const list = dirs.filter((x) => x <= dateStr);

    await Promise.all(list.map((x) => fse.remove(join(tempDir, x))));
  }

  async function get() {
    const dir = join(
      tempDir,
      dayJsformat(undefined, 'YYYY-MM-DD'),
      randomUUID(),
    );
    await fse.ensureDir(dir);
    return dir;
  }

  return {
    /** 获取临时目录 */
    get,
    /** 移除过期临时目录 */
    removeDirs,
  };
}
