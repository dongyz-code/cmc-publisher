import { randomUUID } from 'node:crypto';

import { ApiError } from '@/configs/error.js';
import {
  allocateDebugPort,
  browserAlive,
  closeAccountBrowser,
  openAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import { runLoginCheck } from '@/hooks/customer-content/harness/run-task.js';
import {
  isUniqueViolation,
  optionalText,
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
  const accountId = randomUUID();
  try {
    await store.createAccount({
      account_id: accountId,
      name,
      channel,
      brand,
      headless: body?.headless !== false,
      now,
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError('账号已存在');
    throw error;
  }
  return { account_id: accountId };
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
  if (body?.headless != null && typeof body.headless !== 'boolean') {
    throw new ApiError('参数异常');
  }
  if (!name && body?.headless == null) throw new ApiError('参数异常');
  try {
    const updated = await store.updateAccount(accountId, {
      name,
      headless: body?.headless,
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
  if (await store.hasActiveTask(accountId)) throw new ApiError('账号仍有排队任务');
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
  if (await store.hasActiveTask(accountId)) throw new ApiError('任务正在执行');
  const runtime = await store.getAccountRuntime(accountId);
  closeAccountBrowser(runtime?.browser_pid ?? null);
  await store.markBrowserClosed(accountId);
  return 'ok' as const;
}

export async function checkAccount(store: TaskStore, body: AccountId | undefined) {
  const accountId = requiredText(body?.account_id);
  const account = await store.getAccount(accountId);
  if (!account) throw new ApiError('账号不存在');
  const runtime = await store.getAccountRuntime(accountId);
  if (!runtime?.endpoint || !browserAlive(runtime.browser_pid)) {
    throw new ApiError('账号浏览器未打开');
  }
  const check = await runLoginCheck(account, runtime.endpoint);
  await store.applyLoginCheck(accountId, check);
  return {
    login_status: check.login_status,
    error_message: check.error_message,
  };
}
