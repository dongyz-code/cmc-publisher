import { runLoginCheck } from '@/hooks/channel-login/check.js';
import { needsLogin } from '@/hooks/channel-login/phrase.js';

import type { PublishAccount } from '@repo/types';
import type { LoginCheckResult, TaskResult, TaskStore } from '@/store/tasks.js';

type CheckLogin = (
  account: PublishAccount,
  endpoint: string,
) => Promise<LoginCheckResult>;

/**
 * 还没确认已登录就先看浏览器。未登录则标记账号并将任务回队，返回 true。
 * 已登录返回 false，调用方继续发布。
 */
export async function holdIfNotReady(
  store: TaskStore,
  task: { task_id: string },
  account: PublishAccount,
  endpoint: string,
  checkLogin: CheckLogin = runLoginCheck,
) {
  if (account.login_status === 'ready') return false;
  const check = await checkLogin(account, endpoint);
  await store.applyLoginCheck(account.account_id, check);
  if (check.login_status === 'ready') return false;
  // 账号未就绪：任务回队，等人重新登录后再试
  await store.requeueTask(task.task_id);
  await store.markAccountLoginRequired(account.account_id);
  return true;
}

/** 发布撞上登录页时，任务回队，账号标记需要重登。返回 true 表示已处理。 */
export async function holdAfterResult(
  store: TaskStore,
  task: { task_id: string },
  accountId: string,
  result: TaskResult,
) {
  if (!needsLogin(result)) return false;
  // 写入可能已经完成时，不能因错误详情同时含“需要重新登录”就自动回队再发。
  if (result.error_message?.includes('提交状态不确定')) return false;
  await store.applyLoginCheck(accountId, {
    login_status: 'login_required',
    login_block: null,
    error_message: result.error_message,
  });
  await store.requeueTask(task.task_id);
  await store.markAccountLoginRequired(accountId);
  return true;
}
