import { queueConcurrency } from '@/configs/static.js';
import { holdAfterResult } from '@/hooks/channel-login/hold.js';
import { getChannelPrompt } from '@/hooks/customer-content/channels/index.js';
import {
  publishOwnedSite,
  reviewOwnedSite,
} from '@/hooks/customer-content/channels/site-api.js';
import {
  ensureAccountBrowser,
  releaseAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import { runPublishTask } from '@/hooks/customer-content/harness/run-task.js';
import { isOwnedSite } from '@/store/tasks.js';

import type { PublishAccount, PublishTaskInfo } from '@repo/types';
import type { TaskResult, TaskStore } from '@/store/tasks.js';

export type WorkerDeps = {
  concurrency?: number;
  runTask?: (
    task: PublishTaskInfo,
    endpoint: string,
    expectedIdentity?: string | null,
  ) => Promise<TaskResult>;
  ensureBrowser?: typeof ensureAccountBrowser;
  releaseBrowser?: typeof releaseAccountBrowser;
  publishSite?: typeof publishOwnedSite;
  reviewTask?: WorkerDeps['runTask'];
  reviewSite?: typeof reviewOwnedSite;
};

function canPublishAccount(account: PublishAccount) {
  if (account.login_status === 'ready') return true;
  if (!account.channel || !isOwnedSite(account.channel)) return false;
  return account.login_status === 'unknown';
}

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

  let account = await store.getAccount(task.account_id);
  if (!account) {
    await store.finish(task.task_id, {
      status: 'failed',
      url: null,
      error_message: '发布账号不存在',
      remaining_quota: null,
    });
    return;
  }

  const releaseBrowserFor = async (accountId: string) => {
    try {
      await releaseBrowser(store, accountId);
    } catch (error) {
      console.error(
        'close account browser failed',
        accountId,
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  };
  const nextLoggedInAccount = async (failed: PublishAccount) => {
    const next = await store.switchToNextAccount(
      task.task_id,
      task.channel,
      failed.account_id,
    );
    if (!next) return undefined;
    const loaded = await store.getAccount(next.account_id);
    if (!loaded || !canPublishAccount(loaded)) {
      if (loaded) return nextLoggedInAccount(loaded);
      await store.requeueTask(task.task_id);
      return undefined;
    }
    task.account_id = loaded.account_id;
    task.account_name = loaded.name ?? null;
    return loaded;
  };
  let completedResult: TaskResult | undefined;
  let taskAttemptId: string | undefined;
  let heldAccountId: string | null = null;
  const releaseHeldBrowser = async () => {
    if (!heldAccountId) return;
    const accountId = heldAccountId;
    heldAccountId = null;
    await releaseBrowserFor(accountId);
  };
  try {
    while (account) {
      if (!canPublishAccount(account)) {
        account = await nextLoggedInAccount(account);
        continue;
      }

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
        if (await holdAfterResult(store, account.account_id, result)) {
          account = await nextLoggedInAccount(account);
          continue;
        }
        await store.finish(task.task_id, result);
        return;
      }

      // 执行前占用账号。打开失败、执行失败和正常结束都关闭浏览器并解除占用。
      await store.holdAccountBrowser(account.account_id);
      heldAccountId = account.account_id;
      const { endpoint } = await ensureBrowser(
        store,
        account.account_id,
        account.login_url || channelRules.loginUrl,
      );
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
        await releaseHeldBrowser();
        await store.requeueTask(task.task_id);
        return;
      }

      if (await holdAfterResult(store, account.account_id, result)) {
        await releaseHeldBrowser();
        account = await nextLoggedInAccount(account);
        continue;
      }
      // 先关浏览器再结束任务，避免队列选中同账号时关掉下一篇的窗口。
      await releaseHeldBrowser();
      await store.finish(task.task_id, result);
      return;
    }
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : '发布执行失败';
    console.error('publish failed', task.task_id, errorMessage);
    await releaseHeldBrowser();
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

export async function runDueReview(store: TaskStore, deps: WorkerDeps = {}) {
  if (!store.claimReviewingTask) return;
  const task = await store.claimReviewingTask();
  if (!task?.account_id) return;
  const account = await store.getAccount(task.account_id);
  if (!account) {
    await store.releaseReviewClaim?.(task.task_id);
    return;
  }
  if (isOwnedSite(task.channel)) {
    try {
      const result = await (deps.reviewSite ?? reviewOwnedSite)(
        store,
        task,
        account,
      );
      await store.finishReview?.(task.task_id, result);
    } catch (error) {
      console.error(
        'review owned-site publication failed',
        task.task_id,
        error,
      );
      await store.releaseReviewClaim?.(task.task_id);
    } finally {
      await store.unholdAccountBrowser?.(account.account_id);
    }
    return;
  }
  let browserOpened = false;
  try {
    await store.holdAccountBrowser(account.account_id);
    const rules = getChannelPrompt(task.channel);
    const { endpoint } = await (deps.ensureBrowser ?? ensureAccountBrowser)(
      store,
      account.account_id,
      account.login_url || rules.loginUrl,
    );
    browserOpened = true;
    const result = await (deps.reviewTask ?? deps.runTask ?? runPublishTask)(
      { ...task, review_only: true },
      endpoint,
      account.login_identity,
    );
    const safeResult =
      result.status === 'failed' &&
      (result.error_message?.includes('需要重新登录') ||
        result.error_message?.includes('状态不确定'))
        ? {
            ...result,
            status: 'reviewing' as const,
            url: task.url,
          }
        : result;
    await store.finishReview?.(task.task_id, safeResult);
    try {
      await (deps.releaseBrowser ?? releaseAccountBrowser)(
        store,
        account.account_id,
      );
    } catch (error) {
      console.error('close review browser failed', account.account_id, error);
    }
  } catch (error) {
    console.error('review publication failed', task.task_id, error);
    await store.releaseReviewClaim?.(task.task_id);
    if (browserOpened) {
      try {
        await (deps.releaseBrowser ?? releaseAccountBrowser)(
          store,
          account.account_id,
        );
      } catch (closeError) {
        console.error(
          'close failed review browser failed',
          account.account_id,
          closeError,
        );
      }
    } else {
      await store.unholdAccountBrowser?.(account.account_id);
    }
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
      // Public task queue has priority. Review accepted posts only in an idle slot.
      if (!stopped && active < concurrency) {
        active += 1;
        void runDueReview(store, deps)
          .catch((error) => console.error('review worker failed', error))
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
