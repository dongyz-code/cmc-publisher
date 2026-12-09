import { queueConcurrency } from '@/configs/static.js';
import { holdAfterResult, holdIfNotReady } from '@/hooks/channel-login/hold.js';
import { getChannelPrompt } from '@/hooks/customer-content/channels/index.js';
import { publishOwnedSite } from '@/hooks/customer-content/channels/site-api.js';
import {
  ensureAccountBrowser,
  releaseAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import { runPublishTask } from '@/hooks/customer-content/harness/run-task.js';
import { isOwnedSite } from '@/store/tasks.js';

import type { PublishAccount, PublishTaskInfo } from '@repo/types';
import type { LoginCheckResult, TaskResult, TaskStore } from '@/store/tasks.js';

export type WorkerDeps = {
  concurrency?: number;
  checkLogin?: (
    account: PublishAccount,
    endpoint: string,
  ) => Promise<LoginCheckResult>;
  runTask?: (
    task: PublishTaskInfo,
    endpoint: string,
    expectedIdentity?: string | null,
  ) => Promise<TaskResult>;
  ensureBrowser?: typeof ensureAccountBrowser;
  releaseBrowser?: typeof releaseAccountBrowser;
  publishSite?: typeof publishOwnedSite;
};

function isDefiniteQuotaExhaustion(message: string | null) {
  if (!message) return false;
  return /(?:今日)?额度已用完|剩余(?:可发布)?篇数?\s*(?:为\s*)?0(?:篇)?|剩余\s*0\s*篇|今日发布次数已达上限/u.test(
    message,
  );
}

export async function runClaimedTask(
  store: TaskStore,
  taskId: string,
  deps: WorkerDeps = {},
) {
  const runTask = deps.runTask ?? runPublishTask;
  const ensureBrowser = deps.ensureBrowser ?? ensureAccountBrowser;
  const releaseBrowser = deps.releaseBrowser ?? releaseAccountBrowser;
  const task = await store.get(taskId);
  if (!task) return;

  // Disabled channels stop before account or browser work.
  const channelRules = getChannelPrompt(task.channel);
  if (channelRules.publishMode === 'disabled') {
    await store.finish(task.task_id, {
      status: 'failed',
      url: null,
      error_message: channelRules.disabledReason ?? '渠道发布已停用',
      remaining_quota: null,
    });
    return;
  }

  if (!task.account_id) {
    await store.finish(task.task_id, {
      status: 'failed',
      url: null,
      error_message: '没有可用账号',
      remaining_quota: null,
    });
    return;
  }

  const account = await store.getAccount(task.account_id);
  if (!account) {
    await store.finish(task.task_id, {
      status: 'failed',
      url: null,
      error_message: '发布账号不存在',
      remaining_quota: null,
    });
    return;
  }

  const closeAfterSuccess = async () => {
    try {
      await releaseBrowser(store, account.account_id);
    } catch (error) {
      // 发布结果已经确定，清理失败不能改写成发布失败；保留账号暂停供人工处理。
      console.error(
        'close account browser failed',
        account.account_id,
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  };
  let completedResult: TaskResult | undefined;
  let taskAttemptId: string | undefined;
  try {
    if (isOwnedSite(task.channel)) {
      const started = Date.now();
      console.log(
        `[publish] ${task.task_id} start ${task.channel} ${task.title}`,
      );
      const result = await (deps.publishSite ?? publishOwnedSite)(
        store,
        task,
        account,
      );
      completedResult = result;
      console.log(
        `[publish] ${task.task_id} ${result.status} ${((Date.now() - started) / 1000).toFixed(1)}s ${result.error_message ?? ''}`,
      );
      if (await holdAfterResult(store, task, account.account_id, result))
        return;
      await store.finish(task.task_id, result);
      return;
    }

    // 执行期间先保留现场；只有成功关闭浏览器才解除，失败不阻塞其他账号。
    await store.holdAccountBrowser(account.account_id);
    const { endpoint } = await ensureBrowser(
      store,
      account.account_id,
      account.login_url || channelRules.loginUrl,
    );
    if (await holdIfNotReady(store, task, account, endpoint, deps.checkLogin))
      return;

    // 发布前扣减预估配额
    if (account.quota_remaining !== null) {
      const newRemaining = Math.max(0, account.quota_remaining - 1);
      await store.syncQuotaRemaining(account.account_id, newRemaining);
    }

    taskAttemptId = await store.recordTaskAttempt(task.task_id);

    const started = Date.now();
    console.log(
      `[publish] ${task.task_id} start ${task.channel} ${task.title}`,
    );
    const result = await runTask(task, endpoint, account.login_identity);
    completedResult = result;
    console.log(
      `[publish] ${task.task_id} ${result.status} ${((Date.now() - started) / 1000).toFixed(1)}s ${result.error_message ?? ''}`,
    );

    // 用 Harness 观测值矫正预估配额
    if (result.remaining_quota !== null) {
      try {
        await store.syncQuotaRemaining(
          account.account_id,
          result.remaining_quota,
        );
      } catch (error) {
        console.error(
          'sync publish quota failed',
          account.account_id,
          error instanceof Error ? error.message : 'unknown error',
        );
      }
    }

    // 编辑器报额度用完时标记当天不再分配该账号
    if (
      result.status === 'failed' &&
      isDefiniteQuotaExhaustion(result.error_message) &&
      !result.error_message?.includes('提交状态不确定')
    ) {
      await store.markQuotaBlocked(account.account_id);
      if (taskAttemptId) await store.cancelTaskAttempt(taskAttemptId);
      await store.requeueTask(task.task_id);
      return;
    }

    if (await holdAfterResult(store, task, account.account_id, result)) return;
    if (result.status === 'success' || result.status === 'reviewing') {
      // 先释放浏览器再结束任务，避免队列提前选中同账号而关闭下一篇的窗口。
      await closeAfterSuccess();
    }
    await store.finish(task.task_id, result);
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : '发布执行失败';
    console.error('publish failed', task.task_id, errorMessage);
    await store.finish(
      task.task_id,
      completedResult ?? {
        status: 'failed',
        url: null,
        error_message: errorMessage,
        remaining_quota: null,
      },
    );
  }
}

export function startWorker(store: TaskStore, deps: WorkerDeps = {}) {
  const concurrency = deps.concurrency ?? queueConcurrency;
  let stopped = false;
  let ticking = false;
  let active = 0;

  const tick = async () => {
    if (stopped || ticking) return;
    ticking = true;
    try {
      while (!stopped && active < concurrency) {
        const task = await store.claimNext();
        if (!task) break;
        active += 1;
        void runClaimedTask(store, task.task_id, deps)
          .catch((error) => {
            console.error(
              'publish worker failed',
              task.task_id,
              error instanceof Error ? error.message : 'unknown error',
            );
          })
          .finally(() => {
            active -= 1;
            void tick();
          });
      }
    } catch (error) {
      console.error(error);
    } finally {
      ticking = false;
    }
  };

  const timer = setInterval(tick, 2000);
  tick();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
