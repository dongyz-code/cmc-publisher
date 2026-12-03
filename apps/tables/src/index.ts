import { BASE } from './utils.js';

import type { CreateOptCustom } from '@m170/sql';
import type { BASE_COL_TYPE_EXTRA, ColSqlData } from './utils.js';

export type { TransactionQuery } from '@m170/sql';

type TaskStatus =
  /** 已取消(尚未执行) */
  | 'cancelled'
  /** 已杀死(已执行) */
  | 'killed'
  /** 执行失败 */
  | 'failed'
  /** 已完成 */
  | 'completed'
  /** 进行中 */
  | 'pending'
  /** 待开始 */
  | 'todo';

export type ColType = BASE_COL_TYPE_EXTRA & {
  status: TaskStatus;
  'task.trigger_method': 'manual' | 'auto';
  'user.status': 'active' | 'disabled';
};

export function helper<T extends CreateOptCustom<ColType>>(data: T) {
  return data;
}

/** 发布服务使用的 PostgreSQL 表。 */
export const models = {
  /** 系统内部用户。 */
  users: helper({
    comment: '系统内部用户',
    cols: {
      user_id: BASE.uuid({
        primary: true,
        comment: '内部用户ID',
      }),
      username: BASE.varchar255({
        comment: '登录名',
      }),
      nickname: BASE.varchar255({
        comment: '显示名',
      }),
      email: BASE.varchar255({
        comment: '邮箱',
        noNull: false,
      }),
      status: {
        ...BASE.varchar255({ index: true }),
        tsType: 'user.status',
        comment: '用户状态',
      },
      last_login_timestamp: BASE.timestamp({ comment: '最近登录时间' }),
      create_timestamp: BASE.timestamp({ comment: '创建时间' }),
      last_update_timestamp: BASE.timestamp({ comment: '最后更新时间' }),
    },
    timestampTriggerStatus: {
      field: 'last_update_timestamp',
      status: ['INSERT', 'UPDATE'],
    },
  }),

  /** 任务列表，重试任务是生成新的任务 */
  tasks: helper({
    comment: '任务列表',
    cols: {
      task_id: BASE.uuid({
        primary: true,
        comment: '任务ID',
      }),
      task_key: BASE.id({
        comment: '任务标识，分类',
        index: true,
      }),
      task_name: BASE.text({
        comment: '可以为空，默认就是 task_key，也可根据 detail 自行生成',
        noNull: false,
      }),
      search_key: BASE.text({
        comment: '用于快速检索的 KEY',
        noNull: false,
      }),
      pending_mark: BASE.varchar255({
        comment:
          '运行中的任务的唯一标识，可避免重复执行，如果已经存在进行中的同 pending_mark 任务，则无法添加任务',
        noNull: false,
        index: true,
      }),
      status: {
        ...BASE.varchar255({ index: true }),
        tsType: 'status',
      },
      execution_user_id: BASE.uuid({
        comment: '执行用户/添加任务的用户, 自动更新的可以填 null',
        noNull: false,
      }),
      trigger_method: {
        ...BASE.varchar255({}),
        tsType: 'task.trigger_method',
      },
      msg: BASE.text({
        comment: '任务执行短消息, 用于前端展示',
        noNull: false,
      }),
      create_timestamp: BASE.timestamp({
        comment: '添加任务到队列的时间',
        index: true,
      }),
      start_timestamp: BASE.timestamp({
        comment: '开始执行任务的时间',
        noNull: false,
      }),
      end_timestamp: BASE.timestamp({
        comment: '任务完成的时间',
        noNull: false,
      }),
    },
  }),

  /** 渠道发布账号。同一渠道、品牌、名称只有一条。 */
  publish_account: helper({
    comment: '渠道发布账号',
    union: [{ index: 'UNIQUE', fields: ['channel', 'brand', 'name'] }],
    cols: {
      account_id: BASE.uuid({
        primary: true,
        comment: '账号ID',
      }),
      name: BASE.varchar255({ comment: '账号名称' }),
      channel: BASE.varchar255({ comment: '渠道', index: true }),
      brand: BASE.varchar255({ comment: '品牌', index: true }),
      headless: BASE.bool({ comment: '是否无头浏览器' }),
      browser_status: BASE.varchar255({ comment: '浏览器状态', index: true }),
      login_status: BASE.varchar255({ comment: '登录态', index: true }),
      login_checked_at: BASE.timestamp({
        comment: '最近一次登录检查时间',
        noNull: false,
      }),
      endpoint: BASE.text({ comment: '浏览器调试地址', noNull: false }),
      debug_port: BASE.int4({ comment: '浏览器调试端口', noNull: false }),
      browser_pid: BASE.int4({ comment: '浏览器进程', noNull: false }),
      create_timestamp: BASE.timestamp({ comment: '创建时间', index: true }),
      last_update_timestamp: BASE.timestamp({ comment: '最后更新时间' }),
    },
  }),

  /** 发布任务。 */
  publish_task: helper({
    comment: '发布任务',
    cols: {
      task_id: BASE.uuid({
        primary: true,
        comment: '任务ID',
      }),
      account_id: BASE.uuid({ comment: '账号ID', index: true }),
      account_name: BASE.varchar255({ comment: '账号名称' }),
      title: BASE.text({ comment: '标题' }),
      channel: BASE.varchar255({ comment: '渠道', index: true }),
      brand: BASE.varchar255({ comment: '品牌', index: true }),
      original_content: BASE.text({ comment: '正文' }),
      submit: BASE.bool({ comment: '是否允许真正发布' }),
      status: BASE.varchar255({ comment: '任务状态', index: true }),
      url: BASE.text({ comment: '发布链接', noNull: false }),
      error_message: BASE.text({ comment: '错误信息', noNull: false }),
      queued_at: BASE.timestamp({ comment: '入队时间', noNull: false, index: true }),
      create_timestamp: BASE.timestamp({ comment: '创建时间', index: true }),
      last_update_timestamp: BASE.timestamp({ comment: '最后更新时间' }),
    },
  }),
};

export type SqlData = {
  [key in keyof typeof models]: ColSqlData<
    ColType,
    (typeof models)[key]['cols']
  >;
};
