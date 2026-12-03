import { pgsqlHelper, PostgreSql } from '@m170/sql';
import { models } from '@repo/tables';
import { prefixMap } from '@/configs/utils.js';

import type { PoolConfigCustom } from '@m170/sql';
import type {
  LoginStatus,
  PublishAccount,
  PublishTaskInfo,
  PublishTaskListItem,
  PublishTaskStatus,
} from '@repo/types';

const publishModels = {
  publish_account: models.publish_account,
  publish_task: models.publish_task,
};

const ACCOUNT = `${prefixMap.db}publish_account`;
const TASK = `${prefixMap.db}publish_task`;

export type CreateAccountInput = {
  account_id: string;
  name: string;
  channel: string;
  brand: string;
  headless: boolean;
  now: Date;
};

export type CreateTaskInput = {
  task_id: string;
  account_id: string;
  account_name: string;
  title: string;
  channel: string;
  brand: string;
  original_content: string;
  now: Date;
};

export type ListTaskQuery = {
  status?: PublishTaskStatus;
  account_id?: string;
  channel?: string;
  brand?: string;
  title?: string;
  current: number;
  size: number;
};

export type ListAccountQuery = {
  channel?: string;
  brand?: string;
  name?: string;
  login_status?: LoginStatus;
  current: number;
  size: number;
};

export type TaskResult = {
  status: 'success' | 'failed' | 'login_required';
  url: string | null;
  error_message: string | null;
};

export type LoginCheck = {
  login_status: 'ready' | 'login_required';
  error_message: string | null;
};

type AccountRow = {
  account_id: string;
  name: string;
  channel: string;
  brand: string;
  headless: boolean;
  browser_status: 'closed' | 'open';
  login_status: LoginStatus;
  login_checked_at: Date | string | null;
  endpoint: string | null;
  debug_port: number | null;
  browser_pid: number | null;
  create_timestamp: Date | string;
  last_update_timestamp: Date | string;
};

type TaskRow = {
  task_id: string;
  account_id: string;
  account_name: string;
  title: string;
  channel: string;
  brand: string;
  original_content: string;
  submit: boolean;
  status: PublishTaskStatus;
  url: string | null;
  error_message: string | null;
  queued_at: Date | string | null;
  create_timestamp: Date | string;
  last_update_timestamp: Date | string;
};

function toIso(value: Date | string | null) {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toAccount(row: AccountRow): PublishAccount {
  return {
    account_id: row.account_id,
    name: row.name,
    channel: row.channel,
    brand: row.brand,
    headless: row.headless,
    browser_status: row.browser_status,
    login_status: row.login_status ?? 'unknown',
    login_checked_at: toIso(row.login_checked_at),
    endpoint: row.endpoint,
    debug_port: row.debug_port,
    create_timestamp: toIso(row.create_timestamp) ?? '',
    last_update_timestamp: toIso(row.last_update_timestamp) ?? '',
  };
}

function toInfo(row: TaskRow): PublishTaskInfo {
  return {
    task_id: row.task_id,
    account_id: row.account_id,
    account_name: row.account_name,
    title: row.title,
    channel: row.channel,
    brand: row.brand,
    original_content: row.original_content,
    submit: row.submit,
    status: row.status,
    url: row.url,
    error_message: row.error_message,
    queued_at: toIso(row.queued_at),
    create_timestamp: toIso(row.create_timestamp) ?? '',
    last_update_timestamp: toIso(row.last_update_timestamp) ?? '',
  };
}

function toListItem(row: TaskRow): PublishTaskListItem {
  const { original_content: _originalContent, ...item } = toInfo(row);
  return item;
}

function likePattern(value: string) {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

type Query = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

export async function openTaskStore(config: PoolConfigCustom) {
  const schema = config.path || 'public';
  const db = new PostgreSql({ ...config, path: 'public' });
  if (schema !== 'public') {
    await db.query('CREATE SCHEMA IF NOT EXISTS ??', [schema]);
    db.sqlConfig.path = schema;
  }
  const helper = pgsqlHelper({
    colType: {} as never,
    tableStructure: publishModels,
    tableName: (key) => `${prefixMap.db}${key}`,
    pgsql: db,
    slient: true,
  });
  await helper.tableInit({ list: ['publish_account', 'publish_task'] });
  return new TaskStore(db, schema);
}

export class TaskStore {
  constructor(
    private readonly db: PostgreSql,
    private readonly schema: string,
  ) {}

  async close() {
    if (this.schema !== 'public') {
      this.db.sqlConfig.path = 'public';
      await this.db.query('DROP SCHEMA IF EXISTS ?? CASCADE', [this.schema]);
    }
    const pool = this.db as unknown as { sqlPool: { end(): Promise<void> } };
    await pool.sqlPool.end();
  }

  private query<T>(sql: string, params: unknown[] = []) {
    return this.db.query<T>(sql, params);
  }

  async createAccount(input: CreateAccountInput) {
    await this.query(
      `INSERT INTO ${ACCOUNT} (
        account_id, name, channel, brand, headless, browser_status, login_status,
        endpoint, debug_port, browser_pid, create_timestamp, last_update_timestamp
      ) VALUES (?, ?, ?, ?, ?, 'closed', 'unknown', NULL, NULL, NULL, ?, ?)`,
      [
        input.account_id,
        input.name,
        input.channel,
        input.brand,
        input.headless,
        input.now,
        input.now,
      ],
    );
  }

  async getAccount(accountId: string): Promise<PublishAccount | undefined> {
    const rows = await this.query<AccountRow>(
      `SELECT * FROM ${ACCOUNT} WHERE account_id = ?`,
      [accountId],
    );
    return rows[0] ? toAccount(rows[0]) : undefined;
  }

  async getAccountRuntime(accountId: string) {
    const rows = await this.query<{
      browser_pid: number | null;
      endpoint: string | null;
      debug_port: number | null;
      headless: boolean;
    }>(
      `SELECT browser_pid, endpoint, debug_port, headless FROM ${ACCOUNT} WHERE account_id = ?`,
      [accountId],
    );
    return rows[0];
  }

  async listAccounts(query: ListAccountQuery): Promise<{ list: PublishAccount[]; count: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.channel) {
      where.push('channel = ?');
      params.push(query.channel);
    }
    if (query.brand) {
      where.push('brand = ?');
      params.push(query.brand);
    }
    if (query.name) {
      where.push(`name LIKE ? ESCAPE '\\'`);
      params.push(likePattern(query.name));
    }
    if (query.login_status) {
      where.push('login_status = ?');
      params.push(query.login_status);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRows = await this.query<{ count: number | string }>(
      `SELECT COUNT(*)::int AS count FROM ${ACCOUNT} ${clause}`,
      params,
    );
    const rows = await this.query<AccountRow>(
      `SELECT * FROM ${ACCOUNT} ${clause}
       ORDER BY create_timestamp DESC, account_id DESC
       LIMIT ? OFFSET ?`,
      [...params, query.size, (query.current - 1) * query.size],
    );
    return { list: rows.map(toAccount), count: Number(countRows[0]?.count ?? 0) };
  }

  async updateAccount(accountId: string, patch: { name?: string; headless?: boolean }) {
    const current = await this.getAccount(accountId);
    if (!current) return false;
    await this.query(
      `UPDATE ${ACCOUNT}
       SET name = ?, headless = ?, last_update_timestamp = ?
       WHERE account_id = ?`,
      [patch.name ?? current.name, patch.headless ?? current.headless, new Date(), accountId],
    );
    return true;
  }

  async removeAccount(accountId: string) {
    const rows = await this.query<{ account_id: string }>(
      `DELETE FROM ${ACCOUNT} WHERE account_id = ? RETURNING account_id`,
      [accountId],
    );
    return rows.length === 1;
  }

  async markBrowserOpen(
    accountId: string,
    input: { endpoint: string; debugPort: number; pid: number },
  ) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET browser_status = 'open', endpoint = ?, debug_port = ?, browser_pid = ?, last_update_timestamp = ?
       WHERE account_id = ?`,
      [input.endpoint, input.debugPort, input.pid, new Date(), accountId],
    );
  }

  async markBrowserClosed(accountId: string) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET browser_status = 'closed', endpoint = NULL, browser_pid = NULL, last_update_timestamp = ?
       WHERE account_id = ?`,
      [new Date(), accountId],
    );
  }

  async applyLoginCheck(accountId: string, check: LoginCheck, now = new Date()) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET login_status = ?, login_checked_at = ?, last_update_timestamp = ?
       WHERE account_id = ?`,
      [check.login_status, now, now, accountId],
    );
  }

  /** 这个账号上还没发出去的任务全部停住，不再进入发布。 */
  async blockForLogin(accountId: string, message: string, now = new Date()) {
    await this.query(
      `UPDATE ${TASK}
       SET status = 'login_required', url = NULL, error_message = ?, last_update_timestamp = ?
       WHERE account_id = ? AND status IN ('running', 'pending')`,
      [message, now, accountId],
    );
  }

  async markTaskLoginRequired(taskId: string, message: string, now = new Date()) {
    const rows = await this.query<{ task_id: string }>(
      `UPDATE ${TASK}
       SET status = 'login_required', submit = false, url = NULL, error_message = ?,
           queued_at = NULL, last_update_timestamp = ?
       WHERE task_id = ? AND status IN ('draft', 'failed', 'cancelled', 'login_required')
       RETURNING task_id`,
      [message, now, taskId],
    );
    return rows.length === 1;
  }

  async usedDebugPorts() {
    const rows = await this.query<{ debug_port: number }>(
      `SELECT debug_port FROM ${ACCOUNT} WHERE debug_port IS NOT NULL`,
    );
    return rows.map((row) => row.debug_port);
  }

  async hasActiveTask(accountId: string) {
    const rows = await this.query<{ task_id: string }>(
      `SELECT task_id FROM ${TASK}
       WHERE account_id = ? AND status IN ('pending', 'running')
       LIMIT 1`,
      [accountId],
    );
    return rows.length > 0;
  }

  async create(input: CreateTaskInput) {
    await this.query(
      `INSERT INTO ${TASK} (
        task_id, account_id, account_name, title, channel, brand, original_content,
        submit, status, url, error_message, queued_at, create_timestamp, last_update_timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, false, 'draft', NULL, NULL, NULL, ?, ?)`,
      [
        input.task_id,
        input.account_id,
        input.account_name,
        input.title,
        input.channel,
        input.brand,
        input.original_content,
        input.now,
        input.now,
      ],
    );
  }

  async enqueue(taskId: string, submit: boolean, now: Date) {
    const rows = await this.query<{ task_id: string }>(
      `UPDATE ${TASK}
       SET status = 'pending', submit = ?, url = NULL, error_message = NULL,
           queued_at = ?, last_update_timestamp = ?
       WHERE task_id = ? AND status IN ('draft', 'failed', 'cancelled', 'login_required')
       RETURNING task_id`,
      [submit, now, now, taskId],
    );
    return rows.length === 1;
  }

  async get(taskId: string): Promise<PublishTaskInfo | undefined> {
    const rows = await this.query<TaskRow>(`SELECT * FROM ${TASK} WHERE task_id = ?`, [
      taskId,
    ]);
    return rows[0] ? toInfo(rows[0]) : undefined;
  }

  async list(query: ListTaskQuery): Promise<{ list: PublishTaskListItem[]; count: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.status) {
      where.push('status = ?');
      params.push(query.status);
    }
    if (query.account_id) {
      where.push('account_id = ?');
      params.push(query.account_id);
    }
    if (query.channel) {
      where.push('channel = ?');
      params.push(query.channel);
    }
    if (query.brand) {
      where.push('brand = ?');
      params.push(query.brand);
    }
    if (query.title) {
      where.push(`title LIKE ? ESCAPE '\\'`);
      params.push(likePattern(query.title));
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRows = await this.query<{ count: number | string }>(
      `SELECT COUNT(*)::int AS count FROM ${TASK} ${clause}`,
      params,
    );
    const rows = await this.query<TaskRow>(
      `SELECT * FROM ${TASK} ${clause}
       ORDER BY create_timestamp DESC, task_id DESC
       LIMIT ? OFFSET ?`,
      [...params, query.size, (query.current - 1) * query.size],
    );
    return { list: rows.map(toListItem), count: Number(countRows[0]?.count ?? 0) };
  }

  async queue(): Promise<{ running: PublishTaskListItem[]; pending: PublishTaskListItem[] }> {
    const running = await this.query<TaskRow>(
      `SELECT * FROM ${TASK} WHERE status = 'running'
       ORDER BY last_update_timestamp ASC, task_id ASC`,
    );
    const pending = await this.query<TaskRow>(
      `SELECT * FROM ${TASK} WHERE status = 'pending'
       ORDER BY queued_at ASC, task_id ASC`,
    );
    return {
      running: running.map(toListItem),
      pending: pending.map(toListItem),
    };
  }

  /** 取一条 pending。同一账号已有 running 时跳过，避免两个任务共用一个浏览器。 */
  async claimNext(): Promise<PublishTaskInfo | undefined> {
    return this.db.transactions(async (query: Query) => {
      const rows = await query<TaskRow>(
        `SELECT * FROM ${TASK}
         WHERE status = 'pending'
           AND account_id NOT IN (
             SELECT account_id FROM ${TASK} WHERE status = 'running'
           )
           AND account_id NOT IN (
             SELECT account_id FROM ${ACCOUNT} WHERE login_status = 'login_required'
           )
         ORDER BY queued_at ASC, task_id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
      );
      const row = rows[0];
      if (!row) return undefined;
      const now = new Date();
      await query(
        `UPDATE ${TASK}
         SET status = 'running', last_update_timestamp = ?
         WHERE task_id = ? AND status = 'pending'`,
        [now, row.task_id],
      );
      return { ...toInfo(row), status: 'running' as const, last_update_timestamp: now.toISOString() };
    });
  }

  async cancel(taskId: string) {
    const rows = await this.query<{ task_id: string }>(
      `UPDATE ${TASK}
       SET status = 'cancelled', last_update_timestamp = ?
       WHERE task_id = ? AND status IN ('draft', 'pending', 'failed', 'login_required')
       RETURNING task_id`,
      [new Date(), taskId],
    );
    return rows.length === 1;
  }

  async finish(taskId: string, result: TaskResult) {
    await this.query(
      `UPDATE ${TASK}
       SET status = ?, url = ?, error_message = ?, last_update_timestamp = ?
       WHERE task_id = ? AND status = 'running'`,
      [result.status, result.url, result.error_message, new Date(), taskId],
    );
  }
}
