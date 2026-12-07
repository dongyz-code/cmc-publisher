import { queueConcurrency } from '@/configs/static.js';
import { isOwnedSite } from '@/store/tasks.js';
import { holdAfterResult, holdIfNotReady } from '@/hooks/channel-login/hold.js';
import {
  ensureAccountBrowser,
  releaseAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import { getChannelPrompt } from '@/hooks/customer-content/channels/index.js';
import { publishOwnedSite } from '@/hooks/customer-content/channels/site-api.js';
import { runPublishTask } from '@/hooks/customer-content/harness/run-task.js';

import type { PublishAccount, PublishTaskInfo } from '@repo/types';
import type { LoginCheckResult, TaskResult, TaskStore } from '@/store/tasks.js';

export type WorkerDeps = {
  concurrency?: number;
  checkLogin?: (
    account: PublishAccount,
    endpoint: string,
  ) => Promise<LoginCheckResult>;
  runTask?: (task: PublishTaskInfo, endpoint: string, expectedIdentity?: string | null) => Promise<TaskResult>;
};

export async function runClaimedTask(
  store: TaskStore,
  taskId: string,
  deps: WorkerDeps = {},
) {
  const runTask = deps.runTask ?? runPublishTask;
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

  let browserOpened = false;
  try {
    if (isOwnedSite(task.channel)) {
      browserOpened = true;
      const { endpoint } = await ensureAccountBrowser(
        store, account.account_id, account.login_url || channelRules.loginUrl,
      );
      const started = Date.now();
      console.log(`[publish] ${task.task_id} start ${task.channel} ${task.title}`);
      const result = await publishOwnedSite(store, task, account, endpoint);
      console.log(
        `[publish] ${task.task_id} ${result.status} ${((Date.now() - started) / 1000).toFixed(1)}s ${result.error_message ?? ''}`,
      );
      await store.finish(task.task_id, result);
      return;
    }

    browserOpened = true;
    const { endpoint } = await ensureAccountBrowser(
      store, account.account_id, account.login_url || channelRules.loginUrl,
    );
    if (
      await holdIfNotReady(
        store,
        task,
        account,
        endpoint,
        deps.checkLogin,
      )
    )
      return;

    // 发布前扣减预估配额
    if (account.quota_remaining !== null) {
      const newRemaining = Math.max(0, account.quota_remaining - 1);
      await store.syncQuotaRemaining(account.account_id, newRemaining);
    }

    const started = Date.now();
    console.log(`[publish] ${task.task_id} start ${task.channel} ${task.title}`);
    const result = await runTask(task, endpoint, account.login_identity);
    console.log(
      `[publish] ${task.task_id} ${result.status} ${((Date.now() - started) / 1000).toFixed(1)}s ${result.error_message ?? ''}`,
    );

    // 用 Harness 观测值矫正预估配额
    if (result.remaining_quota !== null) {
      await store.syncQuotaRemaining(
        account.account_id,
        result.remaining_quota,
      );
    }

    // 编辑器报额度用完时标记当天不再分配该账号
    if (result.status === 'failed' && result.error_message?.includes('额度')) {
      await store.markQuotaBlocked(account.account_id);
      await store.requeueTask(task.task_id);
      return;
    }

    if (await holdAfterResult(store, task, account.account_id, result)) return;
    await store.finish(task.task_id, result);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : '发布执行失败';
    console.error('publish failed', task.task_id, errorMessage);
    await store.finish(task.task_id, {
      status: 'failed',
      url: null,
      error_message: errorMessage,
      remaining_quota: null,
    });
  } finally {
    if (!browserOpened) return;
    try {
      await releaseAccountBrowser(store, account.account_id);
    } catch (error) {
      console.error(
        'close account browser failed',
        error instanceof Error ? error.message : 'unknown error',
      );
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
        void runClaimedTask(store, task.task_id, deps).finally(() => {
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
