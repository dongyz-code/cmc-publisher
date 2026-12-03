import { readFileSync } from 'node:fs';

import { CONF_FILE, env } from './env.js';

import type { CONF, MEDO_ENV } from './type.js';

export type * from './type.js';

type CONF_FULL = CONF & {
  PROD: boolean;
  MEDO_ENV: MEDO_ENV;
  SYS_ADMIN_USER_ID: string;
};

function readConf(file: string) {
  const text = (() => {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      throw new Error(`The configuration file does not exist: ${file}`);
    }
  })();
  try {
    return JSON.parse(text) as CONF;
  } catch {
    throw new Error(`The configuration file verification failed: ${file}`);
  }
}

/** 获取系统配置。docker 内自行映射相应目录。 */
export function getSysConf() {
  const { MEDO_ENV = 'default', PROD = '0' } = env;
  const conf = readConf(CONF_FILE);
  const root: CONF_FULL = {
    ...conf,
    PROD: PROD === '1',
    MEDO_ENV,
    SYS_ADMIN_USER_ID: '-',
  };
  return root;
}
