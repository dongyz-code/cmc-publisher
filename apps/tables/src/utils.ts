import type { BASE_COL_TYPE, CreateOptCustom } from '@m170/sql';
import type { Merge, Simplify } from '@m170/types';

/** 基础 SQL 数据类型 */
export type BASE_COL_TYPE_EXTRA = BASE_COL_TYPE & {
  /** 二进程数据，必要情况下配置 gzip 使用 */
  buffer: Buffer;
};

type Col = CreateOptCustom<BASE_COL_TYPE_EXTRA>['cols'][string];
type Opts = Partial<
  Pick<Col, 'noNull' | 'index' | 'primary' | 'type' | 'tsType'> & {
    comment: string;
  }
>;

function helperCol<T extends Col>(data: T) {
  return data;
}

/** ---------------------- 基础数据列 ---------------------- */
export const BASE = {
  /** UUID相关, 默认非空、无索引、非主键, 查询的结果是带短横线，小写 */
  uuid: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'uuid',
      tsType: 'string',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /**
   * ID相关, 默认非空、无索引、非主键
   *
   * 32位类 md5 id 优先使用 uuid
   */
  id: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'varchar(255)',
      tsType: 'string',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** 时间相关，默认非空、无索引、非主键 */
  timestamp: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'timestamptz(6)',
      tsType: 'date',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** 长文本相关，默认空、无索引、非主键 */
  text: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'text',
      tsType: 'string',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** 短文本相关，默认空、无索引、非主键 */
  varchar255: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'varchar(255)',
      tsType: 'string',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** int2 0 / 1 */
  '0/1': <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'int2',
      tsType: '0/1',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** int2 */
  int2: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'int2',
      tsType: 'number',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** int4 */
  int4: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'int4',
      tsType: 'number',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** int8 */
  int8: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'int8',
      tsType: 'number',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** float4 */
  float4: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'float4',
      tsType: 'number',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** buffer */
  buffer: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'bytea',
      tsType: 'buffer',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
  /** buffer */
  bool: <T extends Opts>(opts?: T) => {
    const base = helperCol({
      type: 'bool',
      tsType: 'bool',
      comment: opts?.comment ?? '',
      noNull: true,
    });
    return Object.assign(base, opts) as Merge<typeof base, T>;
  },
};

/** 表构造辅助函数，基础模式 */
export function helperBase<T extends CreateOptCustom<BASE_COL_TYPE_EXTRA>>(
  data: T,
) {
  return data;
}

/** sql列 推测对应的 SQL 数据行格式 */
export type ColSqlData<
  Model extends BASE_COL_TYPE_EXTRA,
  Cols extends CreateOptCustom<Model>['cols'],
> = Simplify<{
  [key in keyof Cols]: Cols[key]['noNull'] extends true
    ? Model[Cols[key]['tsType']]
    : Cols[key]['primary'] extends true
      ? Model[Cols[key]['tsType']]
      : Model[Cols[key]['tsType']] | null;
}>;
