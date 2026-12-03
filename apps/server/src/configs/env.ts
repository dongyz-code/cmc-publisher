import { getSysConf } from '@repo/configs';

const conf = getSysConf();

/** 系统配置。连接信息来自 packages/configs/.conf/conf.json。 */
export const ROOT = {
  ...conf,
  MEDO_PROD: conf.PROD,
};
