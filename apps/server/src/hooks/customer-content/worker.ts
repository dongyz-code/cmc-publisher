import { queueConcurrency } from '@/configs/static.js';
import { runLoginCheck, runPublishTask } from '@/hooks/customer-content/harness/run-task.js';

import type { LoginCheck, TaskResult, TaskStore } from '@/store/tasks.js';
import type { PublishAccount, PublishTaskInfo } from '@repo/types';

const LOGIN_REQUIRED = '需要重新登录';

export type WorkerDeps = {
  concurrency?: number;
  checkLogin?: (account: PublishAccount, endpoint: string) => Promise<LoginCheck>;
  runTask?: (task: PublishTaskInfo, endpoint: string) => Promise<TaskResult>;
};

function needsLogin(result: TaskResult) {
  return result.status === 'failed' && Boolean(result.error_message?.includes(LOGIN_REQUIRED));
}

export async function runClaimedTask(store: TaskStore, taskId: string, deps: WorkerDeps = {}) {
  const checkLogin = deps.checkLogin ?? runLoginCheck;
  const runTask = deps.runTask ?? runPublishTask;
  const task = await store.get(taskId);
  if (!task) return;
  const account = await store.getAccount(task.account_id);
  try {
    if (!account?.endpoint) {
      await store.finish(task.task_id, {
        status: 'failed',
        url: null,
        error_message: '账号浏览器未打开',
      });
      return;
    }
    if (account.login_status !== 'ready') {
      const check = await checkLogin(account, account.endpoint);
      await store.applyLoginCheck(account.account_id, check);
      if (check.login_status !== 'ready') {
        await store.blockForLogin(account.account_id, check.error_message ?? LOGIN_REQUIRED);
        return;
      }
    }
    const result = await runTask(task, account.endpoint);
    if (needsLogin(result)) {
      await store.applyLoginCheck(account.account_id, {
        login_status: 'login_required',
        error_message: result.error_message,
      });
      await store.blockForLogin(account.account_id, result.error_message ?? LOGIN_REQUIRED);
      return;
    }
    await store.finish(task.task_id, result);
  } catch (error) {
    await store.finish(task.task_id, {
      status: 'failed',
      url: null,
      error_message: error instanceof Error ? error.message : '发布执行失败',
    });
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
