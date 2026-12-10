import { needsLogin } from '@/hooks/channel-login/phrase.js';

import type { TaskResult, TaskStore } from '@/store/tasks.js';

/** 发布撞上登录页。返回 true 时调用方应换已登录账号，换不到则任务保持 pending。 */
export async function holdAfterResult(
  store: TaskStore,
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
  return true;
}
