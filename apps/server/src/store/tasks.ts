import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type {
  PublishAccount,
  PublishTaskInfo,
  PublishTaskListItem,
  PublishTaskStatus,
} from '@repo/types';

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
  current: number;
  size: number;
};

export type TaskResult = {
  status: 'success' | 'failed';
  url: string | null;
  error_message: string | null;
};

type AccountRow = {
  account_id: string;
  name: string;
  channel: string;
  brand: string;
  headless: number;
  browser_status: 'closed' | 'open';
  endpoint: string | null;
  debug_port: number | null;
  browser_pid: number | null;
  create_timestamp: string;
  last_update_timestamp: string;
};

type TaskRow = {
  task_id: string;
  account_id: string;
  account_name: string;
  title: string;
  channel: string;
  brand: string;
  original_content: string;
  submit: number;
  status: PublishTaskStatus;
  url: string | null;
  error_message: string | null;
  queued_at: string | null;
  create_timestamp: string;
  last_update_timestamp: string;
};

function toAccount(row: AccountRow): PublishAccount {
  return {
    account_id: row.account_id,
    name: row.name,
    channel: row.channel,
    brand: row.brand,
    headless: row.headless === 1,
    browser_status: row.browser_status,
    endpoint: row.endpoint,
    debug_port: row.debug_port,
    create_timestamp: row.create_timestamp,
    last_update_timestamp: row.last_update_timestamp,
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
    submit: row.submit === 1,
    status: row.status,
    url: row.url,
    error_message: row.error_message,
    queued_at: row.queued_at,
    create_timestamp: row.create_timestamp,
    last_update_timestamp: row.last_update_timestamp,
  };
}

function toListItem(row: TaskRow): PublishTaskListItem {
  const { original_content: _originalContent, ...item } = toInfo(row);
  return item;
}

export class TaskStore {
  private readonly db: DatabaseSync;

  constructor(filename: string) {
    mkdirSync(dirname(filename), { recursive: true });
    this.db = new DatabaseSync(filename);
    this.ensureSchema();
  }

  close() {
    this.db.close();
  }

  private ensureSchema() {
    const existing = this.db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'publish_task'`,
      )
      .get() as { name: string } | undefined;
    if (existing) {
      const columns = this.db.prepare(`PRAGMA table_info(publish_task)`).all() as {
        name: string;
      }[];
      if (!columns.some((column) => column.name === 'account_id')) {
        this.db.exec('DROP TABLE publish_task');
      }
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS publish_account (
        account_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        channel TEXT NOT NULL,
        brand TEXT NOT NULL,
        headless INTEGER NOT NULL,
        browser_status TEXT NOT NULL,
        endpoint TEXT,
        debug_port INTEGER,
        browser_pid INTEGER,
        create_timestamp TEXT NOT NULL,
        last_update_timestamp TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS publish_account_identity
        ON publish_account(channel, brand, name);
      CREATE TABLE IF NOT EXISTS publish_task (
        task_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        account_name TEXT NOT NULL,
        title TEXT NOT NULL,
        channel TEXT NOT NULL,
        brand TEXT NOT NULL,
        original_content TEXT NOT NULL,
        submit INTEGER NOT NULL,
        status TEXT NOT NULL,
        url TEXT,
        error_message TEXT,
        queued_at TEXT,
        create_timestamp TEXT NOT NULL,
        last_update_timestamp TEXT NOT NULL
      );
    `);
  }

  createAccount(input: CreateAccountInput) {
    const now = input.now.toISOString();
    this.db
      .prepare(
        `INSERT INTO publish_account (
          account_id, name, channel, brand, headless, browser_status,
          endpoint, debug_port, browser_pid, create_timestamp, last_update_timestamp
        ) VALUES (?, ?, ?, ?, ?, 'closed', NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        input.account_id,
        input.name,
        input.channel,
        input.brand,
        input.headless ? 1 : 0,
        now,
        now,
      );
  }

  getAccount(accountId: string): PublishAccount | undefined {
    const row = this.db
      .prepare(`SELECT * FROM publish_account WHERE account_id = ?`)
      .get(accountId) as AccountRow | undefined;
    return row ? toAccount(row) : undefined;
  }

  getAccountRuntime(accountId: string) {
    return this.db
      .prepare(
        `SELECT browser_pid, endpoint, debug_port, headless FROM publish_account WHERE account_id = ?`,
      )
      .get(accountId) as
      | {
          browser_pid: number | null;
          endpoint: string | null;
          debug_port: number | null;
          headless: number;
        }
      | undefined;
  }

  listAccounts(query: ListAccountQuery): { list: PublishAccount[]; count: number } {
    const where: string[] = [];
    const params: string[] = [];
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
      params.push(`%${query.name.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM publish_account ${clause}`)
      .get(...params) as { count: number };
    const rows = this.db
      .prepare(
        `SELECT * FROM publish_account ${clause}
         ORDER BY create_timestamp DESC, rowid DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, query.size, (query.current - 1) * query.size) as AccountRow[];
    return { list: rows.map(toAccount), count: Number(countRow.count) };
  }

  updateAccount(accountId: string, patch: { name?: string; headless?: boolean }) {
    const current = this.getAccount(accountId);
    if (!current) return false;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE publish_account
         SET name = ?, headless = ?, last_update_timestamp = ?
         WHERE account_id = ?`,
      )
      .run(
        patch.name ?? current.name,
        (patch.headless ?? current.headless) ? 1 : 0,
        now,
        accountId,
      );
    return true;
  }

  removeAccount(accountId: string) {
    const result = this.db
      .prepare(`DELETE FROM publish_account WHERE account_id = ?`)
      .run(accountId);
    return result.changes === 1;
  }

  markBrowserOpen(accountId: string, input: { endpoint: string; debugPort: number; pid: number }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE publish_account
         SET browser_status = 'open', endpoint = ?, debug_port = ?, browser_pid = ?, last_update_timestamp = ?
         WHERE account_id = ?`,
      )
      .run(input.endpoint, input.debugPort, input.pid, now, accountId);
  }

  markBrowserClosed(accountId: string) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE publish_account
         SET browser_status = 'closed', endpoint = NULL, browser_pid = NULL, last_update_timestamp = ?
         WHERE account_id = ?`,
      )
      .run(now, accountId);
  }

  usedDebugPorts(): number[] {
    const rows = this.db
      .prepare(`SELECT debug_port FROM publish_account WHERE debug_port IS NOT NULL`)
      .all() as { debug_port: number }[];
    return rows.map((row) => row.debug_port);
  }

  hasActiveTask(accountId: string) {
    const row = this.db
      .prepare(
        `SELECT task_id FROM publish_task
         WHERE account_id = ? AND status IN ('pending', 'running')
         LIMIT 1`,
      )
      .get(accountId) as { task_id: string } | undefined;
    return Boolean(row);
  }

  create(input: CreateTaskInput) {
    const now = input.now.toISOString();
    this.db
      .prepare(
        `INSERT INTO publish_task (
          task_id, account_id, account_name, title, channel, brand, original_content,
          submit, status, url, error_message, queued_at, create_timestamp, last_update_timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'draft', NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        input.task_id,
        input.account_id,
        input.account_name,
        input.title,
        input.channel,
        input.brand,
        input.original_content,
        now,
        now,
      );
  }

  enqueue(taskId: string, submit: boolean, now: Date) {
    const queuedAt = now.toISOString();
    const result = this.db
      .prepare(
        `UPDATE publish_task
         SET status = 'pending', submit = ?, url = NULL, error_message = NULL,
             queued_at = ?, last_update_timestamp = ?
         WHERE task_id = ? AND status IN ('draft', 'failed', 'cancelled')`,
      )
      .run(submit ? 1 : 0, queuedAt, queuedAt, taskId);
    return result.changes === 1;
  }

  get(taskId: string): PublishTaskInfo | undefined {
    const row = this.db
      .prepare(`SELECT * FROM publish_task WHERE task_id = ?`)
      .get(taskId) as TaskRow | undefined;
    return row ? toInfo(row) : undefined;
  }

  list(query: ListTaskQuery): { list: PublishTaskListItem[]; count: number } {
    const where: string[] = [];
    const params: string[] = [];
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
      params.push(`%${query.title.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS count FROM publish_task ${clause}`)
      .get(...params) as { count: number };
    const rows = this.db
      .prepare(
        `SELECT * FROM publish_task ${clause}
         ORDER BY create_timestamp DESC, rowid DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, query.size, (query.current - 1) * query.size) as TaskRow[];
    return { list: rows.map(toListItem), count: Number(countRow.count) };
  }

  queue(): { running: PublishTaskListItem[]; pending: PublishTaskListItem[] } {
    const running = this.db
      .prepare(
        `SELECT * FROM publish_task WHERE status = 'running'
         ORDER BY last_update_timestamp ASC, rowid ASC`,
      )
      .all() as TaskRow[];
    const pending = this.db
      .prepare(
        `SELECT * FROM publish_task WHERE status = 'pending'
         ORDER BY queued_at ASC, rowid ASC`,
      )
      .all() as TaskRow[];
    return {
      running: running.map(toListItem),
      pending: pending.map(toListItem),
    };
  }

  /** 取一条 pending。同一账号已有 running 时跳过，避免两个任务共用一个浏览器。 */
  claimNext(): PublishTaskInfo | undefined {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare(
          `SELECT * FROM publish_task
           WHERE status = 'pending'
             AND account_id NOT IN (
               SELECT account_id FROM publish_task WHERE status = 'running'
             )
           ORDER BY queued_at ASC, rowid ASC
           LIMIT 1`,
        )
        .get() as TaskRow | undefined;
      if (!row) {
        this.db.exec('COMMIT');
        return undefined;
      }
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE publish_task
           SET status = 'running', last_update_timestamp = ?
           WHERE task_id = ? AND status = 'pending'`,
        )
        .run(now, row.task_id);
      this.db.exec('COMMIT');
      return { ...toInfo(row), status: 'running', last_update_timestamp: now };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  cancel(taskId: string) {
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `UPDATE publish_task
         SET status = 'cancelled', last_update_timestamp = ?
         WHERE task_id = ? AND status IN ('draft', 'pending', 'failed')`,
      )
      .run(now, taskId);
    return result.changes === 1;
  }

  finish(taskId: string, result: TaskResult) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE publish_task
         SET status = ?, url = ?, error_message = ?, last_update_timestamp = ?
         WHERE task_id = ? AND status = 'running'`,
      )
      .run(result.status, result.url, result.error_message, now, taskId);
  }
}
