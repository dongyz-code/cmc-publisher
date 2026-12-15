import { randomUUID } from 'node:crypto';
import { PostgreSql, pgsqlHelper } from '@m170/sql';
import { models } from '@repo/tables';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import { prefixMap } from '@/configs/utils.js';
import { migrateDatabase } from '@/database/index.js';
import { pushPublishStatus } from '@/hooks/customer-content/status-push.js';

import type { PoolConfigCustom } from '@m170/sql';
import type {
  ExportAccount,
  ExportTask,
  LoginBlock,
  LoginStatus,
  PublishAccount,
  PublishResultStatus,
  PublishTaskInfo,
  PublishTaskListItem,
  PublishTaskStatus,
} from '@repo/types';

dayjs.extend(utc);

const BEIJING_OFFSET_MINUTES = 8 * 60;

const publishModels = {
  publish_account: models.publish_account,
  publish_task: models.publish_task,
  publish_task_attempt: models.publish_task_attempt,
  publish_login_session: models.publish_login_session,
};

const ACCOUNT = `${prefixMap.db}publish_account`;
const TASK = `${prefixMap.db}publish_task`;
const TASK_ATTEMPT = `${prefixMap.db}publish_task_attempt`;
const LOGIN_SESSION = `${prefixMap.db}publish_login_session`;

/** 各渠道配置参考上限；不用于推算实际剩余量。 */
export const CHANNEL_DAILY_LIMIT: Record<string, number | null> = {
  搜狐: 5,
  今日头条: 20,
  抖音: 10,
  自有站: null,
  微信公众号: null,
  百家号: 0,
};

/** 本服务接受入队的渠道白名单。 */
export const ALLOWED_CHANNELS = new Set(Object.keys(CHANNEL_DAILY_LIMIT));

/** 科普站是自有站的旧名称，账号、任务和额度都按自有站处理。 */
export function canonicalChannel(channel: string) {
  const name = channel.trim();
  return name === '科普站' ? '自有站' : name;
}

export function isOwnedSite(channel: string) {
  return canonicalChannel(channel) === '自有站';
}

export function channelGroup(channel: string) {
  return isOwnedSite(channel)
    ? ['自有站', '科普站']
    : [canonicalChannel(channel)];
}

function beijing(now: Date) {
  return dayjs(now).utcOffset(BEIJING_OFFSET_MINUTES);
}

/** 北京时间（UTC+8）当天零点。 */
export function beijingDayStart(now = new Date()): Date {
  return beijing(now).startOf('day').toDate();
}

function readyAccountQuery(
  channel: string,
  now: Date,
  excludeAccountId?: string,
  lock = true,
) {
  const channelName = canonicalChannel(channel);
  const channelDefault = CHANNEL_DAILY_LIMIT[channelName] ?? null;
  const accountChannels = channelGroup(channel);
  // 自有站保存了密码。还没探活的账号可以领任务，执行时再用密码登录。
  // 密码已被拒绝的账号保持 login_required，等凭证改过并回到 unknown 后再领。
  let loggedIn = `a.login_status = 'ready'`;
  if (isOwnedSite(channelName)) {
    loggedIn = `a.login_status IN ('ready', 'unknown')`;
  }
  const filters = [
    `a.channel IN (${accountChannels.map(() => '?').join(', ')})`,
    loggedIn,
    `a.browser_hold = FALSE`,
    `(a.quota_blocked_at IS NULL OR a.quota_blocked_at < ?)`,
    `NOT EXISTS (
               SELECT 1 FROM ${TASK} r
               WHERE r.account_id = a.account_id AND r.status = 'running'
             )`,
    `NOT EXISTS (
               SELECT 1 FROM ${LOGIN_SESSION} l
               WHERE l.account_id = a.account_id
                 AND l.status = 'active' AND l.expires_at > NOW()
             )`,
    `COALESCE(a.daily_quota, ?) IS DISTINCT FROM 0`,
  ];
  const params: unknown[] = [...accountChannels];
  if (excludeAccountId) {
    filters.splice(1, 0, 'a.account_id <> ?');
    params.push(excludeAccountId);
  }
  params.push(beijingDayStart(now), channelDefault);
  const locking = lock ? '\n           FOR UPDATE OF a SKIP LOCKED' : '';
  return {
    sql: `SELECT a.account_id, a.name
           FROM ${ACCOUNT} a
           WHERE ${filters.join('\n             AND ')}
           ORDER BY a.create_timestamp ASC
           LIMIT 1${locking}`,
    params,
  };
}

/** 北京时间（UTC+8）当天日期，格式 YYYY-MM-DD。 */
export function beijingDay(now = new Date()): string {
  return beijing(now).format('YYYY-MM-DD');
}

/** 北京时间（UTC+8）当前小时，0–23。 */
export function beijingHour(now = new Date()): number {
  return beijing(now).hour();
}

export type CreateAccountInput = {
  account_id: string;
  name: string;
  channel: string;
  brand?: string;
  login_name: string | null;
  password: string | null;
  login_url: string | null;
  daily_quota: number | null;
  now: Date;
};

export type EnqueueInput = {
  task_id: string;
  title: string;
  subtitle: string | null;
  channel: string;
  brand: string;
  content_html: string;
  content_text: string;
  tags: string[] | null;
  summary: string | null;
  cover: string | null;
  submit: boolean;
  file_path: string | null;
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
  name?: string;
  login_status?: LoginStatus;
  current: number;
  size: number;
};

export type TaskResult = {
  status: PublishResultStatus;
  url: string | null;
  error_message: string | null;
  /** Harness 从平台编辑器读到的发布后剩余篇数，null=未观测。 */
  remaining_quota: number | null;
};

export type LoginCheckResult = {
  login_status: 'ready' | 'login_required';
  login_block: LoginBlock | null;
  error_message: string | null;
  account_identity?: string | null;
};

export type LoginSessionRecord = {
  account_id: string;
  session_id: string;
  status: 'active' | 'ready' | 'failed' | 'cancelled' | 'expired';
  stage: string;
  version: number;
  pending_request_id: string | null;
  message: string;
  account_identity: string | null;
  scan_app: string | null;
  qr_version: number;
  qr_created_at: Date | string | null;
  expires_at: Date | string;
  create_timestamp: Date | string;
  last_update_timestamp: Date | string;
};

export type LoginSessionWrite = Pick<
  LoginSessionRecord,
  | 'account_id'
  | 'session_id'
  | 'status'
  | 'stage'
  | 'version'
  | 'pending_request_id'
  | 'message'
  | 'account_identity'
  | 'scan_app'
  | 'qr_version'
  | 'qr_created_at'
  | 'expires_at'
>;

type AccountRow = {
  account_id: string;
  name: string;
  channel: string;
  brand: string;
  login_url: string | null;
  login_identity: string | null;
  headless: boolean;
  browser_status: 'closed' | 'open';
  login_status: LoginStatus;
  login_block: LoginBlock | null;
  login_checked_at: Date | string | null;
  quota_blocked_at: Date | string | null;
  daily_quota: number | null;
  quota_remaining: number | null;
  quota_day: string | null;
  endpoint: string | null;
  debug_port: number | null;
  browser_pid: number | null;
  create_timestamp: Date | string;
  last_update_timestamp: Date | string;
};

type TaskRow = {
  task_id: string;
  account_id: string | null;
  account_name: string | null;
  title: string;
  subtitle: string | null;
  channel: string;
  brand: string;
  content_html: string;
  content_text: string | null;
  tags: string | null;
  summary: string | null;
  cover: string | null;
  file_path: string | null;
  submit: boolean;
  status: PublishTaskStatus;
  url: string | null;
  error_message: string | null;
  queued_at: Date | string | null;
  create_timestamp: Date | string;
  last_update_timestamp: Date | string;
};

function toIso(value: Date | string | null | undefined) {
  if (value == null) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function parseTags(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as string[]) : null;
  } catch {
    return null;
  }
}

function toAccount(row: AccountRow): PublishAccount {
  return {
    account_id: row.account_id,
    name: row.name,
    channel: canonicalChannel(row.channel),
    login_url: row.login_url,
    login_identity: row.login_identity ?? null,
    login_status: row.login_status ?? 'unknown',
    login_block: row.login_block ?? null,
    login_checked_at: toIso(row.login_checked_at),
    daily_quota: row.daily_quota ?? null,
    quota_remaining: row.quota_remaining ?? null,
    quota_day: row.quota_day ?? null,
    create_timestamp: toIso(row.create_timestamp) ?? '',
    last_update_timestamp: toIso(row.last_update_timestamp) ?? '',
  };
}

function toInfo(row: TaskRow): PublishTaskInfo {
  return {
    task_id: row.task_id,
    account_id: row.account_id ?? null,
    account_name: row.account_name ?? null,
    title: row.title,
    subtitle: row.subtitle ?? null,
    channel: canonicalChannel(row.channel),
    brand: row.brand,
    content_html: row.content_html,
    content_text: row.content_text ?? '',
    tags: parseTags(row.tags),
    summary: row.summary ?? null,
    cover: row.cover ?? null,
    file_path: row.file_path ?? null,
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
  const { content_html: _h, content_text: _t, ...item } = toInfo(row);
  return item;
}

function likePattern(value: string) {
  return `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function after(from: Date, amount: number, unit: 'hour' | 'minute') {
  return dayjs(from).add(amount, unit).toDate();
}

function before(from: Date, amount: number, unit: 'hour' | 'minute') {
  return dayjs(from).subtract(amount, unit).toDate();
}

type Query = <T = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<T[]>;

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
  await helper.tableInit({
    list: [
      'publish_account',
      'publish_task',
      'publish_task_attempt',
      'publish_login_session',
    ],
  });
  await migrateDatabase(db);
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

  /** 本地状态已经提交后再通知 CMC。推送失败不改变任务，也不挡住下一条。 */
  private notify(task: PublishTaskInfo | undefined) {
    if (!task) return;
    void pushPublishStatus(task).catch((error) => {
      console.error(
        'publish status push failed',
        task.task_id,
        error instanceof Error ? error.message : 'unknown error',
      );
    });
  }

  // ─── 账号 ───────────────────────────────────────────────────────────────

  async createAccount(input: CreateAccountInput) {
    await this.query(
      `INSERT INTO ${ACCOUNT} (
        account_id, name, channel, brand, login_name, password, login_url,
        headless, browser_status, login_status, login_block, daily_quota,
        endpoint, debug_port, browser_pid, create_timestamp, last_update_timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, TRUE, 'closed', 'unknown', NULL, ?,
                NULL, NULL, NULL, ?, ?)`,
      [
        input.account_id,
        input.name,
        input.channel,
        input.brand ?? '',
        input.login_name,
        input.password,
        input.login_url,
        input.daily_quota,
        input.now,
        input.now,
      ],
    );
  }

  async getAccount(accountId: string): Promise<PublishAccount | undefined> {
    const rows = await this.query<AccountRow>(
      `SELECT account_id, name, channel, login_url, login_identity, headless,
              browser_status, login_status, login_block, login_checked_at,
              quota_blocked_at, daily_quota, quota_remaining, quota_day,
              endpoint, debug_port, browser_pid,
              create_timestamp, last_update_timestamp
       FROM ${ACCOUNT} WHERE account_id = ?`,
      [accountId],
    );
    return rows[0] ? toAccount(rows[0]) : undefined;
  }

  /** 已登录账号，优先刷新最久没有打开过页面的。 */
  async listReadyLoginAccounts(): Promise<PublishAccount[]> {
    const rows = await this.query<AccountRow>(
      `SELECT account_id, name, channel, login_url, login_identity, headless,
              browser_status, login_status, login_block, login_checked_at,
              quota_blocked_at, daily_quota, quota_remaining, quota_day,
              endpoint, debug_port, browser_pid,
              create_timestamp, last_update_timestamp
       FROM ${ACCOUNT}
       WHERE login_status = 'ready'
       ORDER BY login_checked_at ASC NULLS FIRST, create_timestamp ASC, account_id ASC`,
    );
    return rows.map(toAccount);
  }

  /** 仅用于更新时保留旧字段，不向浏览器执行器提供凭证。 */
  async getAccountCredentials(accountId: string) {
    const rows = await this.query<{
      login_name: string | null;
      password: string | null;
      login_url: string | null;
    }>(
      `SELECT login_name, password, login_url FROM ${ACCOUNT} WHERE account_id = ?`,
      [accountId],
    );
    return rows[0] ?? null;
  }

  async getLoginSession(accountId: string): Promise<LoginSessionRecord | null> {
    const rows = await this.query<LoginSessionRecord>(
      `SELECT * FROM ${LOGIN_SESSION} WHERE account_id = ?`,
      [accountId],
    );
    return rows[0] ?? null;
  }

  async markLoginPending(accountId: string) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET login_status = 'login_required', login_block = NULL,
           login_checked_at = NULL, last_update_timestamp = ?
       WHERE account_id = ?`,
      [new Date(), accountId],
    );
  }

  async markLoginReady(accountId: string) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET login_status = 'ready', login_block = NULL,
           login_checked_at = ?, last_update_timestamp = ?
       WHERE account_id = ?`,
      [new Date(), new Date(), accountId],
    );
  }

  async saveAccountIdentity(accountId: string, identity: string) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET login_identity = ?, last_update_timestamp = ?
       WHERE account_id = ?`,
      [identity, new Date(), accountId],
    );
  }

  async failLoginSession(accountId: string) {
    await this.query(
      `UPDATE ${LOGIN_SESSION}
       SET status = 'failed', stage = 'failed', pending_request_id = NULL,
           message = '账号信息已变更，请重新开始登录', version = version + 1,
           last_update_timestamp = ?
       WHERE account_id = ? AND status = 'active'`,
      [new Date(), accountId],
    );
  }

  async hasActiveLoginSession(accountId: string) {
    const rows = await this.query<{ account_id: string }>(
      `SELECT account_id FROM ${LOGIN_SESSION}
       WHERE account_id = ? AND status = 'active' AND expires_at > NOW()
       LIMIT 1`,
      [accountId],
    );
    return rows.length > 0;
  }

  async listActiveLoginSessions() {
    return this.query<LoginSessionRecord>(
      `SELECT * FROM ${LOGIN_SESSION}
       WHERE status = 'active' AND expires_at > NOW()
       ORDER BY last_update_timestamp ASC`,
    );
  }

  async saveLoginSession(session: LoginSessionWrite) {
    const now = new Date();
    await this.query(
      `INSERT INTO ${LOGIN_SESSION} (
        account_id, session_id, status, stage, version, pending_request_id,
        message, account_identity, scan_app, qr_version, qr_created_at, expires_at,
        create_timestamp, last_update_timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (account_id) DO UPDATE SET
        session_id = EXCLUDED.session_id, status = EXCLUDED.status,
        stage = EXCLUDED.stage, version = EXCLUDED.version,
        pending_request_id = EXCLUDED.pending_request_id,
        message = EXCLUDED.message, account_identity = EXCLUDED.account_identity,
        scan_app = EXCLUDED.scan_app,
        qr_version = EXCLUDED.qr_version, qr_created_at = EXCLUDED.qr_created_at,
        expires_at = EXCLUDED.expires_at,
        last_update_timestamp = EXCLUDED.last_update_timestamp`,
      [
        session.account_id,
        session.session_id,
        session.status,
        session.stage,
        session.version,
        session.pending_request_id,
        session.message,
        session.account_identity,
        session.scan_app,
        session.qr_version,
        session.qr_created_at,
        session.expires_at,
        now,
        now,
      ],
    );
  }

  async updateLoginSession(
    session: LoginSessionWrite,
    expectedVersion: number,
  ) {
    const rows = await this.query<{ session_id: string }>(
      `UPDATE ${LOGIN_SESSION}
       SET status = ?, stage = ?, version = ?, pending_request_id = ?,
           message = ?, account_identity = ?, scan_app = ?, qr_version = ?, qr_created_at = ?,
           expires_at = ?, last_update_timestamp = ?
       WHERE account_id = ? AND session_id = ? AND version = ?
       RETURNING session_id`,
      [
        session.status,
        session.stage,
        session.version,
        session.pending_request_id,
        session.message,
        session.account_identity,
        session.scan_app,
        session.qr_version,
        session.qr_created_at,
        session.expires_at,
        new Date(),
        session.account_id,
        session.session_id,
        expectedVersion,
      ],
    );
    return rows.length === 1;
  }

  async getAccountRuntime(accountId: string) {
    const rows = await this.query<{
      browser_pid: number | null;
      endpoint: string | null;
      debug_port: number | null;
      headless: boolean;
      browser_hold: boolean;
    }>(
      `SELECT browser_pid, endpoint, debug_port, headless, browser_hold FROM ${ACCOUNT} WHERE account_id = ?`,
      [accountId],
    );
    return rows[0];
  }

  async listAccounts(
    query: ListAccountQuery,
  ): Promise<{ list: PublishAccount[]; count: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (query.channel) {
      const names = channelGroup(query.channel);
      where.push(`channel IN (${names.map(() => '?').join(', ')})`);
      params.push(...names);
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
      `SELECT account_id, name, channel, login_url, login_identity, headless,
              browser_status, login_status, login_block, login_checked_at,
              quota_blocked_at, daily_quota, quota_remaining, quota_day,
              endpoint, debug_port, browser_pid,
              create_timestamp, last_update_timestamp
       FROM ${ACCOUNT} ${clause}
       ORDER BY create_timestamp DESC, account_id DESC
       LIMIT ? OFFSET ?`,
      [...params, query.size, (query.current - 1) * query.size],
    );
    return {
      list: rows.map(toAccount),
      count: Number(countRows[0]?.count ?? 0),
    };
  }

  async updateAccount(
    accountId: string,
    patch: {
      name?: string;
      login_name?: string | null;
      password?: string | null;
      login_url?: string | null;
      daily_quota?: number | null;
    },
  ) {
    const current = await this.getAccount(accountId);
    if (!current) return false;
    const creds = await this.getAccountCredentials(accountId);
    await this.query(
      `UPDATE ${ACCOUNT}
       SET name = ?, login_name = ?, password = ?, login_url = ?,
           daily_quota = ?, last_update_timestamp = ?
       WHERE account_id = ?`,
      [
        patch.name ?? current.name,
        'login_name' in patch ? patch.login_name : (creds?.login_name ?? null),
        'password' in patch ? patch.password : (creds?.password ?? null),
        'login_url' in patch ? patch.login_url : (creds?.login_url ?? null),
        'daily_quota' in patch
          ? (patch.daily_quota ?? null)
          : current.daily_quota,
        new Date(),
        accountId,
      ],
    );
    if (
      patch.login_name !== undefined ||
      patch.password !== undefined ||
      patch.login_url !== undefined
    ) {
      await this.failLoginSession(accountId);
      await this.query(
        `UPDATE ${ACCOUNT} SET login_status = 'unknown', login_block = NULL, login_checked_at = NULL WHERE account_id = ?`,
        [accountId],
      );
    }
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
       SET browser_status = 'open', endpoint = ?, debug_port = ?,
           browser_pid = ?, last_update_timestamp = ?
       WHERE account_id = ?`,
      [input.endpoint, input.debugPort, input.pid, new Date(), accountId],
    );
  }

  async markBrowserClosed(accountId: string) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET browser_status = 'closed', endpoint = NULL, browser_pid = NULL,
           browser_hold = FALSE,
           last_update_timestamp = ?
       WHERE account_id = ?`,
      [new Date(), accountId],
    );
  }

  /** 保留发布现场，直到人工关闭浏览器前不再给该账号分配新任务。 */
  async holdAccountBrowser(accountId: string) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET browser_hold = TRUE, last_update_timestamp = ?
       WHERE account_id = ?`,
      [new Date(), accountId],
    );
  }

  async unholdAccountBrowser(accountId: string) {
    await this.query(
      `UPDATE ${ACCOUNT} SET browser_hold = FALSE, last_update_timestamp = ?
       WHERE account_id = ?`,
      [new Date(), accountId],
    );
  }

  /**
   * 维系登录前占住空闲账号。正在发布、正在登录，或这个账号是待发队列要用的那个时，不占。
   */
  async reserveLoginKeepalive(
    accountId: string,
    now = new Date(),
  ): Promise<boolean> {
    return this.db.transactions(async (query: Query) => {
      const rows = await query<{
        account_id: string;
        channel: string;
        login_status: string;
        browser_hold: boolean;
      }>(
        `SELECT account_id, channel, login_status, browser_hold
         FROM ${ACCOUNT} WHERE account_id = ? FOR UPDATE`,
        [accountId],
      );
      const account = rows[0];
      if (!account) return false;
      if (account.login_status !== 'ready') return false;
      if (account.browser_hold) return false;
      const running = await query(
        `SELECT 1 FROM ${TASK}
         WHERE account_id = ? AND status = 'running'
         LIMIT 1`,
        [accountId],
      );
      if (running.length) return false;
      const sessions = await query(
        `SELECT 1 FROM ${LOGIN_SESSION}
         WHERE account_id = ? AND status = 'active' AND expires_at > NOW()
         LIMIT 1`,
        [accountId],
      );
      if (sessions.length) return false;
      const needed = await this.channelNeedsAccount(
        query,
        account.channel,
        accountId,
        now,
      );
      if (needed) return false;
      await query(
        `UPDATE ${ACCOUNT}
         SET browser_hold = TRUE, last_update_timestamp = ?
         WHERE account_id = ? AND browser_hold = FALSE`,
        [now, accountId],
      );
      return true;
    });
  }

  /** 待发稿已经没有别的可登录账号时，当前这个账号要让给发布。 */
  async publishNeedsAccount(accountId: string, now = new Date()) {
    const rows = await this.query<{ channel: string }>(
      `SELECT channel FROM ${ACCOUNT} WHERE account_id = ?`,
      [accountId],
    );
    const channel = rows[0]?.channel;
    if (!channel) return false;
    return this.channelNeedsAccount(
      (sql, params = []) => this.query(sql, params),
      channel,
      accountId,
      now,
    );
  }

  private async channelNeedsAccount(
    query: Query,
    channel: string,
    accountId: string,
    now: Date,
  ) {
    const names = channelGroup(channel);
    const pending = await query(
      `SELECT 1 FROM ${TASK}
       WHERE status = 'pending' AND channel IN (${names.map(() => '?').join(', ')})
       LIMIT 1`,
      names,
    );
    if (!pending.length) return false;
    const ready = readyAccountQuery(channel, now, accountId, false);
    const others = await query<{ account_id: string }>(ready.sql, ready.params);
    return others.length === 0;
  }

  async applyLoginCheck(
    accountId: string,
    check: LoginCheckResult,
    now = new Date(),
  ) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET login_status = ?, login_block = ?, login_checked_at = ?,
           login_identity = CASE
             WHEN ? = 'ready' THEN COALESCE(?, login_identity)
             ELSE login_identity
           END,
           last_update_timestamp = ?
       WHERE account_id = ?`,
      [
        check.login_status,
        check.login_block ?? null,
        now,
        check.login_status,
        check.account_identity ?? null,
        now,
        accountId,
      ],
    );
  }

  async markAccountLoginRequired(accountId: string, now = new Date()) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET login_status = 'login_required', last_update_timestamp = ?
       WHERE account_id = ?`,
      [now, accountId],
    );
  }

  /** 编辑器额度用完，今天不再进入候选。 */
  async markQuotaBlocked(accountId: string, now = new Date()) {
    await this.query(
      `UPDATE ${ACCOUNT}
       SET quota_blocked_at = ?, last_update_timestamp = ?
       WHERE account_id = ?`,
      [now, now, accountId],
    );
  }

  /** 保存平台页面实际显示的剩余量；队列不按尝试次数估算额度。 */
  async syncQuotaRemaining(
    accountId: string,
    remaining: number,
    now = new Date(),
  ) {
    const day = beijingDay(now);
    await this.query(
      `UPDATE ${ACCOUNT}
       SET quota_remaining = ?,
           quota_day = ?,
           quota_blocked_at = CASE WHEN ? = 0 THEN ? ELSE quota_blocked_at END,
           last_update_timestamp = ?
       WHERE account_id = ?`,
      [remaining, day, remaining, now, now, accountId],
    );
  }

  /** Record one actual attempt atomically with a per-task sequence number. */
  async recordTaskAttempt(taskId: string, now = new Date()) {
    return this.db.transactions(async (query: Query) => {
      const tasks = await query<{ task_id: string; account_id: string | null }>(
        `SELECT task_id, account_id FROM ${TASK}
         WHERE task_id = ? AND status = 'running' FOR UPDATE`,
        [taskId],
      );
      const task = tasks[0];
      if (!task?.account_id) throw new Error('无法记录发布尝试次数');
      const next = await query<{ attempt_number: number }>(
        `SELECT COALESCE(MAX(attempt_number), 0) + 1 AS attempt_number
         FROM ${TASK_ATTEMPT} WHERE task_id = ?`,
        [taskId],
      );
      const attemptId = randomUUID();
      await query(
        `INSERT INTO ${TASK_ATTEMPT}
         (attempt_id, task_id, account_id, attempt_number, attempted_at, refunded)
         VALUES (?, ?, ?, ?, ?, 0)`,
        [attemptId, taskId, task.account_id, next[0]!.attempt_number, now],
      );
      return attemptId;
    });
  }

  /** Refund a definite pre-submit quota rejection without deleting its audit row. */
  async cancelTaskAttempt(attemptId: string) {
    await this.query(
      `UPDATE ${TASK_ATTEMPT} SET refunded = 1 WHERE attempt_id = ?`,
      [attemptId],
    );
  }

  async usedDebugPorts() {
    const rows = await this.query<{ debug_port: number }>(
      `SELECT debug_port FROM ${ACCOUNT} WHERE debug_port IS NOT NULL`,
    );
    return rows.map((row) => row.debug_port);
  }

  async hasRunningTask(accountId: string) {
    const rows = await this.query<{ task_id: string }>(
      `SELECT task_id FROM ${TASK}
       WHERE account_id = ? AND status = 'running'
       LIMIT 1`,
      [accountId],
    );
    return rows.length > 0;
  }

  // ─── 任务 ───────────────────────────────────────────────────────────────

  async enqueue(input: EnqueueInput) {
    const tagsJson = input.tags ? JSON.stringify(input.tags) : null;
    await this.db.transactions(async (query: Query) => {
      await query('SELECT pg_advisory_xact_lock(hashtext(?))', [
        `${TASK}:queue`,
      ]);
      await query(
        `INSERT INTO ${TASK} (
        task_id, account_id, account_name,
        title, subtitle, channel, brand,
        content_html, content_text, tags, summary, cover, file_path,
        submit, status, url, error_message,
        queued_at, create_timestamp, last_update_timestamp, queue_order
      ) VALUES (?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending',
                NULL, NULL, ?, ?, ?, (SELECT COALESCE(MAX(queue_order), 0) + 1 FROM ${TASK} WHERE status = 'pending'))
        ON CONFLICT (task_id) DO NOTHING`,
        [
          input.task_id,
          input.title,
          input.subtitle,
          input.channel,
          input.brand,
          input.content_html,
          input.content_text,
          tagsJson,
          input.summary,
          input.cover,
          input.file_path ?? null,
          input.submit,
          input.now,
          input.now,
          input.now,
        ],
      );
    });
  }

  async get(taskId: string): Promise<PublishTaskInfo | undefined> {
    const rows = await this.query<TaskRow>(
      `SELECT * FROM ${TASK} WHERE task_id = ?`,
      [taskId],
    );
    return rows[0] ? toInfo(rows[0]) : undefined;
  }

  async list(
    query: ListTaskQuery,
  ): Promise<{ list: PublishTaskListItem[]; count: number }> {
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
      const names = channelGroup(query.channel);
      where.push(`channel IN (${names.map(() => '?').join(', ')})`);
      params.push(...names);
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
    return {
      list: rows.map(toListItem),
      count: Number(countRows[0]?.count ?? 0),
    };
  }

  async queue(): Promise<{
    running: PublishTaskListItem[];
    pending: PublishTaskListItem[];
  }> {
    const running = await this.query<TaskRow>(
      `SELECT * FROM ${TASK} WHERE status = 'running'
       ORDER BY last_update_timestamp ASC, task_id ASC`,
    );
    const pending = await this.query<TaskRow>(
      `SELECT * FROM ${TASK} WHERE status = 'pending'
       ORDER BY queue_order ASC, queued_at ASC, task_id ASC`,
    );
    return {
      running: running.map(toListItem),
      pending: pending.map(toListItem),
    };
  }

  async remove(taskId: string) {
    const rows = await this.query<{ task_id: string }>(
      `DELETE FROM ${TASK}
       WHERE task_id = ? AND status IN ('pending', 'failed')
       RETURNING task_id`,
      [taskId],
    );
    return rows.length === 1;
  }

  async movePending(
    taskId: string,
    direction: 'up' | 'down' | 'top',
    neighborId?: string,
  ) {
    await this.db.transactions(async (query: Query) => {
      await query('SELECT pg_advisory_xact_lock(hashtext(?))', [
        `${TASK}:queue`,
      ]);
      const rows = await query<{ task_id: string }>(
        `SELECT task_id FROM ${TASK} WHERE status = 'pending'
         ORDER BY queue_order ASC, queued_at ASC, task_id ASC FOR UPDATE`,
      );
      const index = rows.findIndex((row) => row.task_id === taskId);
      if (index < 0) throw new Error('任务已开始或已结束，请刷新队列');
      const target =
        direction === 'top'
          ? 0
          : direction === 'up'
            ? Math.max(0, index - 1)
            : Math.min(rows.length - 1, index + 1);
      if (neighborId && rows[target]?.task_id !== neighborId)
        throw new Error('队列顺序已变化，请刷新后调整');
      const [row] = rows.splice(index, 1);
      rows.splice(target, 0, row!);
      for (const [position, item] of rows.entries()) {
        await query(
          `UPDATE ${TASK} SET queue_order = ? WHERE task_id = ? AND status = 'pending'`,
          [position + 1, item.task_id],
        );
      }
    });
    return this.queue();
  }

  /**
   * 从 pending 里取一条可以立刻执行的任务并锁定为 running。
   * 百家号任务直接 claim（无需账号），其余渠道需满足账号条件。
   * 返回 undefined 表示当前没有可发的任务。
   */
  async claimNext(): Promise<PublishTaskInfo | undefined> {
    const claimed = await this.db.transactions(async (query: Query) => {
      await query('SELECT pg_advisory_xact_lock(hashtext(?))', [
        `${TASK}:queue`,
      ]);
      // 每个渠道只需检查最靠前的一条：同渠道任务的账号候选条件相同。
      // 避免队头大量不可执行任务挡住其他渠道，也避免加载整个待发队列正文。
      const tasks = await query<TaskRow>(
        `SELECT * FROM ${TASK}
         WHERE task_id IN (
           SELECT DISTINCT ON (channel) task_id FROM ${TASK}
           WHERE status = 'pending'
           ORDER BY channel, queue_order ASC, queued_at ASC, task_id ASC
         ) AND status = 'pending'
         ORDER BY queue_order ASC, queued_at ASC, task_id ASC
         FOR UPDATE SKIP LOCKED`,
      );
      if (!tasks.length) return undefined;

      const now = new Date();

      for (const task of tasks) {
        // 百家号：直接 claim，worker 立即标 failed
        if (task.channel === '百家号') {
          const updated = await query<{ task_id: string }>(
            `UPDATE ${TASK}
             SET status = 'running', last_update_timestamp = ?
             WHERE task_id = ? AND status = 'pending'
             RETURNING task_id`,
            [now, task.task_id],
          );
          if (!updated.length) continue;
          return toInfo({
            ...task,
            status: 'running',
            last_update_timestamp: now,
          });
        }

        // 平台剩余量以执行前页面观测为准；本地只跳过被明确暂停的账号/渠道。
        // 账号级 0 或渠道暂停表示不分配。未登录的账号不进入候选。
        const readyAccount = readyAccountQuery(task.channel, now);
        const accts = await query<{ account_id: string; name: string }>(
          readyAccount.sql,
          readyAccount.params,
        );

        const acct = accts[0];
        if (!acct) continue;

        const updated = await query<{ task_id: string }>(
          `UPDATE ${TASK}
           SET status = 'running', account_id = ?, account_name = ?,
               last_update_timestamp = ?
           WHERE task_id = ? AND status = 'pending'
           RETURNING task_id`,
          [acct.account_id, acct.name, now, task.task_id],
        );
        if (!updated.length) continue;

        return toInfo({
          ...task,
          status: 'running',
          account_id: acct.account_id,
          account_name: acct.name,
          last_update_timestamp: now,
        });
      }

      return undefined;
    });
    this.notify(claimed);
    return claimed;
  }

  async finish(taskId: string, result: TaskResult, now = new Date()) {
    let reviewAfter: Date | null = null;
    if (result.status === 'reviewing') {
      reviewAfter = after(now, 2, 'hour');
    }
    const updated = await this.query<{ task_id: string }>(
      `UPDATE ${TASK}
       SET status = ?, url = ?, error_message = ?,
           review_after = ?,
           review_claimed_at = NULL, last_update_timestamp = ?
       WHERE task_id = ? AND status = 'running'
       RETURNING task_id`,
      [
        result.status,
        result.url,
        result.error_message,
        reviewAfter,
        now,
        taskId,
      ],
    );
    if (updated.length) this.notify(await this.get(taskId));
  }

  /** Claim one due review without making it eligible for the publish queue. */
  async claimReviewingTask(
    now = new Date(),
  ): Promise<PublishTaskInfo | undefined> {
    return this.db.transactions(async (query: Query) => {
      const rows = await query<TaskRow>(
        `SELECT * FROM ${TASK}
         WHERE status = 'reviewing' AND review_after <= ?
           AND (review_claimed_at IS NULL OR review_claimed_at < ?)
           AND NOT EXISTS (
             SELECT 1 FROM ${TASK} running
             WHERE running.account_id = ${TASK}.account_id AND running.status = 'running'
           )
           AND NOT EXISTS (
             SELECT 1 FROM ${LOGIN_SESSION} active_login
             WHERE active_login.account_id = ${TASK}.account_id
               AND active_login.status = 'active' AND active_login.expires_at > NOW()
           )
           AND NOT EXISTS (
             SELECT 1 FROM ${ACCOUNT} held
             WHERE held.account_id = ${TASK}.account_id AND held.browser_hold = TRUE
           )
         ORDER BY review_after ASC, task_id ASC
         LIMIT 1 FOR UPDATE SKIP LOCKED`,
        [now, before(now, 30, 'minute')],
      );
      const task = rows[0];
      if (!task) return undefined;
      if (task.account_id) {
        const accounts = await query<{ browser_hold: boolean }>(
          `SELECT browser_hold FROM ${ACCOUNT} WHERE account_id = ? FOR UPDATE`,
          [task.account_id],
        );
        if (!accounts[0] || accounts[0].browser_hold) return undefined;
        await query(
          `UPDATE ${ACCOUNT} SET browser_hold = TRUE, last_update_timestamp = ?
           WHERE account_id = ? AND browser_hold = FALSE`,
          [now, task.account_id],
        );
      }
      await query(
        `UPDATE ${TASK} SET review_claimed_at = ?, last_update_timestamp = ?
         WHERE task_id = ? AND status = 'reviewing'`,
        [now, now, task.task_id],
      );
      return toInfo(task);
    });
  }

  async finishReview(taskId: string, result: TaskResult, now = new Date()) {
    let reviewAfter: Date | null = null;
    if (result.status === 'reviewing') {
      reviewAfter = after(now, 4, 'hour');
    }
    const updated = await this.query<{ task_id: string }>(
      `UPDATE ${TASK}
       SET status = ?, url = COALESCE(NULLIF(?, ''), url), error_message = ?,
           review_after = ?,
           review_claimed_at = NULL, last_update_timestamp = ?
       WHERE task_id = ? AND status = 'reviewing'
       RETURNING task_id`,
      [
        result.status,
        result.url,
        result.error_message,
        reviewAfter,
        now,
        taskId,
      ],
    );
    if (updated.length) this.notify(await this.get(taskId));
  }

  async releaseReviewClaim(taskId: string, now = new Date()) {
    await this.query(
      `UPDATE ${TASK} SET review_claimed_at = NULL,
         review_after = ?, last_update_timestamp = ?
       WHERE task_id = ? AND status = 'reviewing'`,
      [after(now, 30, 'minute'), now, taskId],
    );
  }

  /** 失败任务重新排到队尾。只改 failed，避免把已完成或正在执行的再发一次。 */
  async retryTask(
    taskId: string,
    now = new Date(),
  ): Promise<PublishTaskStatus | undefined> {
    const status = await this.db.transactions(async (query: Query) => {
      await query('SELECT pg_advisory_xact_lock(hashtext(?))', [
        `${TASK}:queue`,
      ]);
      const rows = await query<{ status: PublishTaskStatus }>(
        `SELECT status FROM ${TASK} WHERE task_id = ? FOR UPDATE`,
        [taskId],
      );
      const current = rows[0]?.status;
      if (!current || current !== 'failed') return current;
      const updated = await query<{ task_id: string }>(
        `UPDATE ${TASK}
         SET status = 'pending', account_id = NULL, account_name = NULL,
             url = NULL, error_message = NULL, queued_at = ?,
             last_update_timestamp = ?,
             queue_order = (SELECT COALESCE(MAX(queue_order), 0) + 1 FROM ${TASK} WHERE status = 'pending')
         WHERE task_id = ? AND status = 'failed'
         RETURNING task_id`,
        [now, now, taskId],
      );
      return updated.length ? 'pending' : current;
    });
    if (status === 'pending') this.notify(await this.get(taskId));
    return status;
  }

  /**
   * 当前账号未登录：放开它，改派到另一个已登录账号。
   * 没有可换的账号时，任务回到 pending，不再占用通道。
   */
  async switchToNextAccount(
    taskId: string,
    channel: string,
    failedAccountId: string,
    now = new Date(),
  ): Promise<{ account_id: string; name: string } | undefined> {
    const outcome = await this.db.transactions(async (query: Query) => {
      await query(
        `UPDATE ${ACCOUNT}
         SET login_status = 'login_required', browser_hold = FALSE,
             last_update_timestamp = ?
         WHERE account_id = ?`,
        [now, failedAccountId],
      );
      const readyAccount = readyAccountQuery(channel, now, failedAccountId);
      const accts = await query<{ account_id: string; name: string }>(
        readyAccount.sql,
        readyAccount.params,
      );
      const acct = accts[0];
      if (!acct) {
        const updated = await query<{ task_id: string }>(
          `UPDATE ${TASK}
           SET status = 'pending', account_id = NULL, account_name = NULL,
               url = NULL, error_message = NULL, last_update_timestamp = ?
           WHERE task_id = ? AND status = 'running'
           RETURNING task_id`,
          [now, taskId],
        );
        return { account: undefined, updated: updated.length > 0 };
      }
      const updated = await query<{ task_id: string }>(
        `UPDATE ${TASK}
         SET account_id = ?, account_name = ?, last_update_timestamp = ?
         WHERE task_id = ? AND status = 'running'
         RETURNING task_id`,
        [acct.account_id, acct.name, now, taskId],
      );
      return { account: acct, updated: updated.length > 0 };
    });
    if (outcome.updated) this.notify(await this.get(taskId));
    return outcome.account;
  }

  /** 发布时登录失效或额度用完：任务回到 pending，清空账号字段。 */
  async requeueTask(taskId: string, now = new Date()) {
    const updated = await this.query<{ task_id: string }>(
      `UPDATE ${TASK}
       SET status = 'pending', account_id = NULL, account_name = NULL,
           url = NULL, error_message = NULL, last_update_timestamp = ?
       WHERE task_id = ? AND status = 'running'
       RETURNING task_id`,
      [now, taskId],
    );
    if (updated.length) this.notify(await this.get(taskId));
  }

  // ─── 导出 ───────────────────────────────────────────────────────────────

  async exportAccounts(): Promise<ExportAccount[]> {
    const rows = await this.query<AccountRow>(
      `SELECT account_id, name, channel, login_identity,
              login_status, login_block, login_checked_at
       FROM ${ACCOUNT}
       ORDER BY create_timestamp ASC, account_id ASC`,
    );
    return rows.map((row) => ({
      account_id: row.account_id,
      name: row.name,
      channel: canonicalChannel(row.channel),
      login_identity: row.login_identity ?? null,
      login_status: row.login_status ?? 'unknown',
      login_block: row.login_block ?? null,
      login_checked_at: toIso(row.login_checked_at),
      qr_image: null, // worker in export fills this
    }));
  }

  async exportTasks(): Promise<ExportTask[]> {
    const rows = await this.query<TaskRow>(
      `SELECT task_id, channel, brand, title, account_id, account_name,
              status, url, error_message, queued_at
       FROM ${TASK}
       ORDER BY queued_at ASC, task_id ASC`,
    );
    return rows.map((row) => ({
      task_id: row.task_id,
      channel: canonicalChannel(row.channel),
      brand: row.brand,
      title: row.title,
      account_id: row.account_id ?? null,
      account_name: row.account_name ?? null,
      status: row.status,
      url: row.url ?? '',
      error_message: row.error_message,
      queued_at: toIso(row.queued_at),
    }));
  }
}
