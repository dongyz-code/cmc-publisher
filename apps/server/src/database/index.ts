import { PostgreSql, pgsqlHelper } from '@m170/sql';
import { models } from '@repo/tables';
import { ROOT } from '@/configs/env.js';
import { prefixMap } from '@/configs/utils.js';

import type { ColType } from '@repo/tables';

export { getFilterQuery, getUpdateSql } from '@m170/sql';
export { migrateDatabase } from './migrations/index.js';

export const pgsql = new PostgreSql({ ...ROOT.pg, min: 0, max: 100 });

export const sqlHelper = pgsqlHelper({
  pgsql,
  colType: {} as ColType,
  tableStructure: models,
  tableName: (key) => `${prefixMap.db}${key}`,
});

export const {
  tables,
  getHelper,
  insertHelper,
  updateHelper,
  countHelper,
  removeHelper,
  tableInit,
  tableHealthCheck,
  queryTransactionWrap,
  TYPE_MAP,
} = sqlHelper;

/** 所有表名 */
export type Table = (typeof TYPE_MAP)['Table'];

/** 数据库表模型 */
export type SqlData = (typeof TYPE_MAP)['SqlData'];
