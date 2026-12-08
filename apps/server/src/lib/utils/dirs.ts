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

  /** 移除过期的 YYYY-MM-DD 目录。其他名字的目录留给调用方处理。 */
  async function removeDirs() {
    await removeDatedDirs(tempDir, keepDay);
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

/** 删除目录下早于保留天数的 YYYY-MM-DD 子目录。 */
export async function removeDatedDirs(dir: string, keepDay = 3) {
  keepDay = Math.max(1, Math.floor(keepDay));
  const now = new Date();
  now.setDate(now.getDate() - keepDay - 1);
  const dateStr = dayJsformat(now, 'YYYY-MM-DD');
  let names: string[] = [];
  try {
    names = await fse.readdir(dir);
  } catch {
    return;
  }
  const expired = names.filter(
    (name) => /^\d{4}-\d{2}-\d{2}$/u.test(name) && name <= dateStr,
  );
  await Promise.all(expired.map((name) => fse.remove(join(dir, name))));
}
