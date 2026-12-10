import { randomUUID } from 'node:crypto';
import { ApiError } from '@/configs/error.js';
import { assertLoginIdle } from '@/hooks/channel-login/activity.js';
import { recordLoginIfBrowserOpen } from '@/hooks/channel-login/check.js';
import { cancelLoginSession } from '@/hooks/channel-login/session.js';
import { getChannelPrompt } from '@/hooks/customer-content/channels/index.js';
import {
  ensureAccountBrowser,
  releaseAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import {
  isUniqueViolation,
  optionalText,
  optionalTextOrNull,
  parseLimit,
  parseLoginStatus,
  requiredText,
} from '@/hooks/customer-content/params.js';
import { canonicalChannel } from '@/store/tasks.js';

import type { PublishAction } from '@repo/types';
import type { TaskStore } from '@/store/tasks.js';

type AccountCreate = PublishAction['account.create']['req'];
type AccountList = PublishAction['account.list']['req'];
type AccountId = { account_id?: string };
type AccountUpdate = PublishAction['account.update']['req'];

export async function createAccount(
  store: TaskStore,
  body: AccountCreate | undefined,
  now: Date,
) {
  const name = requiredText(body?.name);
  const channel = canonicalChannel(requiredText(body?.channel));
  const dailyQuota = parseDailyQuota(body?.daily_quota);
  const accountId = randomUUID();
  try {
    await store.createAccount({
      account_id: accountId,
      name,
      channel,
      login_name: optionalTextOrNull(body?.login_name),
      password: optionalTextOrNull(body?.password),
      login_url: optionalTextOrNull(body?.login_url),
      daily_quota: dailyQuota ?? null,
      now,
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError('账号已存在');
    throw error;
  }
  return { account_id: accountId };
}

/** daily_quota 校验：undefined=不设（用渠道默认），null=用渠道默认，0=暂停，正数=上限。 */
function parseDailyQuota(value: unknown): number | null | undefined {
  if (value == null) {
    // null 显式传了也算用渠道默认
    return value === null ? null : undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ApiError('daily_quota 必须是不小于 0 的整数');
  }
  return value;
}

export async function listAccounts(
  store: TaskStore,
  body: AccountList | undefined,
) {
  const limit = parseLimit(body?.limit);
  const form = body?.form;
  if (form != null && typeof form !== 'object') throw new ApiError('参数异常');
  return store.listAccounts({
    channel: optionalText(form?.channel),
    name: optionalText(form?.name),
    login_status: parseLoginStatus(form?.login_status),
    current: limit.current,
    size: limit.size,
  });
}

export async function accountDetail(
  store: TaskStore,
  body: AccountId | undefined,
) {
  const accountId = requiredText(body?.account_id);
  const info = await store.getAccount(accountId);
  if (!info) throw new ApiError('账号不存在');
  return { info };
}

export async function updateAccount(
  store: TaskStore,
  body: AccountUpdate | undefined,
) {
  const accountId = requiredText(body?.account_id);
  const name = optionalText(body?.name);
  const login_name =
    'login_name' in (body ?? {})
      ? optionalTextOrNull(body?.login_name)
      : undefined;
  const password =
    'password' in (body ?? {}) ? optionalTextOrNull(body?.password) : undefined;
  const login_url =
    'login_url' in (body ?? {})
      ? optionalTextOrNull(body?.login_url)
      : undefined;
  const hasChange =
    name ||
    login_name !== undefined ||
    password !== undefined ||
    login_url !== undefined ||
    body?.daily_quota !== undefined;
  if (!hasChange) throw new ApiError('参数异常');
  const dailyQuota = parseDailyQuota(body?.daily_quota);
  try {
    const updated = await store.updateAccount(accountId, {
      name,
      ...(login_name !== undefined ? { login_name } : {}),
      ...(password !== undefined ? { password } : {}),
      ...(login_url !== undefined ? { login_url } : {}),
      ...(dailyQuota !== undefined ? { daily_quota: dailyQuota ?? null } : {}),
    });
    if (!updated) throw new ApiError('账号不存在');
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError('账号已存在');
    throw error;
  }
  return 'ok' as const;
}

export async function removeAccount(
  store: TaskStore,
  body: AccountId | undefined,
) {
  const accountId = requiredText(body?.account_id);
  assertLoginIdle(accountId);
  const info = await store.getAccount(accountId);
  if (!info) throw new ApiError('账号不存在');
  if (await store.hasActiveLoginSession(accountId))
    throw new ApiError('账号登录会话进行中，请先取消登录');
  if (await store.hasRunningTask(accountId))
    throw new ApiError('账号仍有正在执行的任务');
  await releaseAccountBrowser(store, accountId);
  await store.removeAccount(accountId);
  return 'ok' as const;
}

export async function openAccount(
  store: TaskStore,
  body: AccountId | undefined,
) {
  const accountId = requiredText(body?.account_id);
  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');
  try {
    const opened = await ensureAccountBrowser(
      store,
      accountId,
      account.login_url || getChannelPrompt(account.channel).loginUrl,
    );
    return { endpoint: opened.endpoint };
  } catch (error) {
    throw new ApiError(
      error instanceof Error ? error.message : '浏览器没有启动',
    );
  }
}

export async function closeAccount(
  store: TaskStore,
  body: AccountId | undefined,
  recordLogin: typeof recordLoginIfBrowserOpen = recordLoginIfBrowserOpen,
) {
  const accountId = requiredText(body?.account_id);
  assertLoginIdle(accountId);
  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');
  if (await store.hasRunningTask(accountId)) throw new ApiError('任务正在执行');
  const loginSession = await store.getLoginSession(accountId);
  if (loginSession?.status === 'active') {
    await cancelLoginSession(store, {
      account_id: accountId,
      session_id: loginSession.session_id,
      version: loginSession.version,
    });
  } else {
    await recordLogin(store, accountId);
    await releaseAccountBrowser(store, accountId);
  }
  return 'ok' as const;
}
