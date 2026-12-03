import { queueConcurrency } from './config.js';
import { runPublishTask } from './harness/run-task.js';
import type { TaskStore } from './store/tasks.js';

export function startWorker(store: TaskStore, concurrency = queueConcurrency) {
  let stopped = false;
  let ticking = false;
  let active = 0;

  const execute = async (taskId: string) => {
    const task = store.get(taskId);
    if (!task) return;
    const account = store.getAccount(task.account_id);
    try {
      if (!account?.endpoint) {
        store.finish(task.task_id, {
          status: 'failed',
          url: null,
          error_message: '账号浏览器未打开',
        });
        return;
      }
      const result = await runPublishTask(task, account.endpoint);
      store.finish(task.task_id, result);
    } catch (error) {
      store.finish(task.task_id, {
        status: 'failed',
        url: null,
        error_message: error instanceof Error ? error.message : '发布执行失败',
      });
    }
  };

  const tick = () => {
    if (stopped || ticking) return;
    ticking = true;
    try {
      while (!stopped && active < concurrency) {
        const task = store.claimNext();
        if (!task) break;
        active += 1;
        void execute(task.task_id).finally(() => {
          active -= 1;
          tick();
        });
      }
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
