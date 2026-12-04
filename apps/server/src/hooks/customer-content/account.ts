import { randomUUID } from 'node:crypto';

import { ApiError } from '@/configs/error.js';
import {
  allocateDebugPort,
  browserAlive,
  closeAccountBrowser,
  openAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import {
  isUniqueViolation,
  optionalText,
  optionalTextOrNull,
  parseLimit,
  parseLoginStatus,
  requiredText,
} from '@/hooks/customer-content/params.js';

import type { TaskStore } from '@/store/tasks.js';
import type { PublishAction } from '@repo/types';

type AccountCreate = PublishAction['account.create']['req'];
type AccountList = PublishAction['account.list']['req'];
type AccountId = { account_id?: string };
type AccountUpdate = PublishAction['account.update']['req'];

export async function createAccount(store: TaskStore, body: AccountCreate | undefined, now: Date) {
  const name = requiredText(body?.name);
  const channel = requiredText(body?.channel);
  const brand = requiredText(body?.brand);
  if (body?.headless != null && typeof body.headless !== 'boolean') {
    throw new ApiError('参数异常');
  }
  const dailyQuota = parseDailyQuota(body?.daily_quota);
  const accountId = randomUUID();
  try {
    await store.createAccount({
      account_id: accountId,
      name,
      channel,
      brand,
      login_name: optionalTextOrNull(body?.login_name),
      password: optionalTextOrNull(body?.password),
      login_url: optionalTextOrNull(body?.login_url),
      headless: body?.headless !== false,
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

export async function listAccounts(store: TaskStore, body: AccountList | undefined) {
  const limit = parseLimit(body?.limit);
  const form = body?.form;
  if (form != null && typeof form !== 'object') throw new ApiError('参数异常');
  return store.listAccounts({
    channel: optionalText(form?.channel),
    brand: optionalText(form?.brand),
    name: optionalText(form?.name),
    login_status: parseLoginStatus(form?.login_status),
    current: limit.current,
    size: limit.size,
  });
}

export async function accountDetail(store: TaskStore, body: AccountId | undefined) {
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
  const login_name = 'login_name' in (body ?? {}) ? optionalTextOrNull(body?.login_name) : undefined;
  const password = 'password' in (body ?? {}) ? optionalTextOrNull(body?.password) : undefined;
  const login_url = 'login_url' in (body ?? {}) ? optionalTextOrNull(body?.login_url) : undefined;
  if (body?.headless != null && typeof body.headless !== 'boolean') {
    throw new ApiError('参数异常');
  }
  const hasChange = name || login_name !== undefined || password !== undefined
    || login_url !== undefined || body?.headless != null
    || body?.daily_quota !== undefined;
  if (!hasChange) throw new ApiError('参数异常');
  const dailyQuota = parseDailyQuota(body?.daily_quota);
  try {
    const updated = await store.updateAccount(accountId, {
      name,
      ...(login_name !== undefined ? { login_name } : {}),
      ...(password !== undefined ? { password } : {}),
      ...(login_url !== undefined ? { login_url } : {}),
      headless: body?.headless,
      ...(dailyQuota !== undefined ? { daily_quota: dailyQuota ?? null } : {}),
    });
    if (!updated) throw new ApiError('账号不存在');
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError('账号已存在');
    throw error;
  }
  return 'ok' as const;
}

export async function removeAccount(store: TaskStore, body: AccountId | undefined) {
  const accountId = requiredText(body?.account_id);
  const info = await store.getAccount(accountId);
  if (!info) throw new ApiError('账号不存在');
  if (await store.hasRunningTask(accountId)) throw new ApiError('账号仍有正在执行的任务');
  const runtime = await store.getAccountRuntime(accountId);
  closeAccountBrowser(runtime?.browser_pid ?? null);
  await store.removeAccount(accountId);
  return 'ok' as const;
}

export async function openAccount(store: TaskStore, body: AccountId | undefined) {
  const accountId = requiredText(body?.account_id);
  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');
  const runtime = await store.getAccountRuntime(accountId);
  if (runtime?.endpoint && browserAlive(runtime.browser_pid)) {
    return { endpoint: runtime.endpoint };
  }
  const debugPort =
    runtime?.debug_port ?? (await allocateDebugPort(await store.usedDebugPorts()));
  try {
    const opened = await openAccountBrowser({
      accountId,
      headless: account.headless,
      debugPort,
    });
    await store.markBrowserOpen(accountId, opened);
    return { endpoint: opened.endpoint };
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : '浏览器没有启动');
  }
}

export async function closeAccount(store: TaskStore, body: AccountId | undefined) {
  const accountId = requiredText(body?.account_id);
  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');
  if (await store.hasRunningTask(accountId)) throw new ApiError('任务正在执行');
  const runtime = await store.getAccountRuntime(accountId);
  closeAccountBrowser(runtime?.browser_pid ?? null);
  await store.markBrowserClosed(accountId);
  return 'ok' as const;
}
