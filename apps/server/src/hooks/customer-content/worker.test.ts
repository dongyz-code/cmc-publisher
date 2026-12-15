import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { queueConcurrency } from '@/configs/static.js';
import { runClaimedTask, runDueReview, startWorker } from './worker.js';

import type { PublishAccount, PublishTaskInfo } from '@repo/types';
import type { TaskResult, TaskStore } from '@/store/tasks.js';
import type { WorkerDeps } from './worker.js';

const success: TaskResult = {
  status: 'success',
  url: 'https://example.com/article',
  error_message: null,
  remaining_quota: null,
};
const failure: TaskResult = {
  status: 'failed',
  url: null,
  error_message: '编辑器异常',
  remaining_quota: null,
};

function fixture() {
  const events: string[] = [];
  const results: TaskResult[] = [];
  let held = false;
  const task = {
    task_id: 'task-1',
    account_id: 'account-1',
    title: '测试文章',
    channel: '搜狐',
  } as PublishTaskInfo;
  const account = {
    account_id: 'account-1',
    login_status: 'ready',
    quota_remaining: null,
  } as PublishAccount;
  const store = {
    get: async () => task,
    getAccount: async () => account,
    getAccountCredentials: async () => null,
    recordTaskAttempt: async () => {
      events.push('attempt');
      return 'attempt-1';
    },
    cancelTaskAttempt: async () => {
      events.push('refund-attempt');
    },
    holdAccountBrowser: async () => {
      held = true;
      events.push('hold');
    },
    markBrowserClosed: async () => {
      held = false;
      events.push('close');
    },
    finish: async (_id: string, result: TaskResult) => {
      events.push('finish');
      results.push(result);
    },
    markQuotaBlocked: async () => {
      events.push('quota');
    },
    requeueTask: async () => {
      events.push('requeue');
    },
    applyLoginCheck: async () => {
      events.push('login-required');
    },
    markAccountLoginRequired: async () => {
      events.push('login-hold');
    },
    switchToNextAccount: async () => {
      events.push('login-hold');
      events.push('requeue');
      return undefined;
    },
  } as unknown as TaskStore;
  const deps: WorkerDeps = {
    ensureBrowser: async () => {
      events.push('open');
      return { endpoint: 'http://127.0.0.1:9300', pid: 1, debugPort: 9300 };
    },
    releaseBrowser: async () => {
      await store.markBrowserClosed(account.account_id);
    },
    runTask: async () => success,
  };
  return { store, task, account, events, results, deps, isHeld: () => held };
}

test('successful publication closes the browser before releasing the task', async () => {
  const f = fixture();
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['hold', 'open', 'attempt', 'close', 'finish']);
  assert.equal(f.isHeld(), false);
  assert.equal(f.results[0]?.status, 'success');
});

test('reviewing publication closes the browser and stores the returned URL', async () => {
  const f = fixture();
  const reviewing: TaskResult = {
    status: 'reviewing',
    url: 'https://example.com/pending-review',
    error_message: null,
    remaining_quota: null,
  };
  f.deps.runTask = async () => reviewing;
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['hold', 'open', 'attempt', 'close', 'finish']);
  assert.equal(f.results[0]?.status, 'reviewing');
  assert.equal(f.results[0]?.url, reviewing.url);
});

test('reviewing follow-up is read-only and never republishes', async () => {
  const f = fixture();
  let published = 0;
  f.store.claimReviewingTask = async () => ({
    ...f.task,
    status: 'reviewing',
  });
  f.store.finishReview = async (_id, result) => {
    f.results.push(result);
  };
  f.store.releaseReviewClaim = async () => {};
  f.store.unholdAccountBrowser = async () => {};
  f.deps.reviewTask = async (task) => {
    assert.equal(task.review_only, true);
    return {
      status: 'success',
      url: 'https://example.com/article/1',
      error_message: null,
      remaining_quota: null,
    };
  };
  f.deps.runTask = async () => {
    published += 1;
    return success;
  };
  await runDueReview(f.store, f.deps);
  assert.equal(published, 0);
  assert.equal(f.results[0]?.status, 'success');
});

test('failed publication closes the browser and records the original error', async () => {
  const f = fixture();
  f.deps.runTask = async () => failure;
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['hold', 'open', 'attempt', 'close', 'finish']);
  assert.equal(f.isHeld(), false);
  assert.deepEqual(f.results, [failure]);
});

test('execution exceptions close the browser and finish the task as failed', async () => {
  const f = fixture();
  f.deps.runTask = async () => {
    throw new Error('Harness 超时');
  };
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['hold', 'open', 'attempt', 'close', 'finish']);
  assert.equal(f.isHeld(), false);
  assert.equal(f.results[0]?.status, 'failed');
  assert.equal(f.results[0]?.error_message, 'Harness 超时');
});

test('browser attachment errors close the browser and release the account', async () => {
  const f = fixture();
  f.deps.ensureBrowser = async () => {
    throw new Error('调试端口无法连接');
  };
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['hold', 'close', 'finish']);
  assert.equal(f.isHeld(), false);
  assert.equal(f.results[0]?.error_message, '调试端口无法连接');
});

test('quota exhaustion closes the browser while preserving quota and requeue handling', async () => {
  const f = fixture();
  f.deps.runTask = async () => ({
    ...failure,
    error_message: '今日额度已用完',
  });
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, [
    'hold',
    'open',
    'attempt',
    'quota',
    'refund-attempt',
    'close',
    'requeue',
  ]);
  assert.equal(f.isHeld(), false);
});

test('uncertain quota failure remains charged', async () => {
  const f = fixture();
  f.deps.runTask = async () => ({
    ...failure,
    error_message: '额度检查异常；提交状态不确定，需人工核对；不要重试',
  });
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.ok(f.events.includes('attempt'));
  assert.ok(!f.events.includes('refund-attempt'));
});

test('login expiry releases the browser and leaves the task pending when no other account is ready', async () => {
  const f = fixture();
  f.deps.runTask = async () => ({ ...failure, error_message: '需要重新登录' });
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, [
    'hold',
    'open',
    'attempt',
    'login-required',
    'close',
    'login-hold',
    'requeue',
  ]);
  assert.equal(f.isHeld(), false);
  assert.equal(f.results.length, 0);
});

test('logged-out account switches to another ready account and continues', async () => {
  const f = fixture();
  const second = {
    ...f.account,
    account_id: 'account-2',
    name: '二号',
    login_status: 'ready',
  } as PublishAccount;
  f.store.getAccount = async (accountId: string) => {
    if (accountId === 'account-2') return second;
    return f.account;
  };
  f.store.switchToNextAccount = async () => {
    f.events.push('switch');
    return { account_id: 'account-2', name: '二号' };
  };
  let runs = 0;
  f.deps.runTask = async () => {
    runs += 1;
    if (runs === 1) return { ...failure, error_message: '需要重新登录' };
    return success;
  };
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.equal(runs, 2);
  assert.equal(f.results[0]?.status, 'success');
  assert.ok(f.events.includes('switch'));
  assert.ok(!f.events.includes('requeue'));
  assert.equal(f.isHeld(), false);
});

test('account that is not logged in does not open a browser and stays pending', async () => {
  const f = fixture();
  f.store.getAccount = async () =>
    ({ ...f.account, login_status: 'unknown' }) as PublishAccount;
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['login-hold', 'requeue']);
  assert.equal(f.isHeld(), false);
  assert.equal(f.results.length, 0);
});

test('successful-looking quota error mentioning uncertain submission is charged', async () => {
  const f = fixture();
  f.deps.runTask = async () => ({
    ...failure,
    error_message: '额度状态异常；提交状态不确定，需人工核对；不要重试',
  });
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.ok(f.events.includes('attempt'));
  assert.ok(!f.events.includes('refund-attempt'));
});

test('generic quota diagnostic is not refunded as definite exhaustion', async () => {
  const f = fixture();
  f.deps.runTask = async () => ({
    ...failure,
    error_message: '额度检查失败，请人工核对',
  });
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.ok(f.events.includes('attempt'));
  assert.ok(!f.events.includes('refund-attempt'));
  assert.ok(!f.events.includes('requeue'));
});

test('owned site that has not been checked still publishes with the saved password', async () => {
  const f = fixture();
  f.task.channel = '自有站';
  f.account.channel = '自有站';
  f.account.login_status = 'unknown';
  let published = 0;
  f.deps.publishSite = async () => {
    published += 1;
    return {
      status: 'reviewing',
      url: 'https://www.aihealthily.com/article/1',
      error_message: null,
      remaining_quota: null,
    };
  };
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.equal(published, 1);
  assert.deepEqual(f.events, ['finish']);
  assert.equal(f.isHeld(), false);
});

test('owned-site failures record an error without opening or closing a browser', async () => {
  const f = fixture();
  f.task.channel = '自有站';
  f.deps.publishSite = async () => failure;
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['finish']);
  assert.equal(f.isHeld(), false);
  assert.equal(f.results[0]?.status, 'failed');
});

test('owned-site authentication failure holds login status and requeues without a browser', async () => {
  const f = fixture();
  f.task.channel = '自有站';
  f.deps.publishSite = async () => ({
    ...failure,
    error_message: '需要重新登录',
  });
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['login-required', 'login-hold', 'requeue']);
});

test('uncertain submission with an authentication error must not requeue automatically', async () => {
  const f = fixture();
  f.task.channel = '自有站';
  f.deps.publishSite = async () => ({
    ...failure,
    error_message: '需要重新登录；提交状态不确定，需人工核对；不要重试',
  });
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['finish']);
  assert.equal(f.results[0]?.status, 'failed');
});

test('uncertain submission mentioning quota must not requeue automatically', async () => {
  const f = fixture();
  f.deps.runTask = async () => ({
    ...failure,
    error_message: '额度检查失败；提交状态不确定，需人工核对；不要重试',
  });
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.deepEqual(f.events, ['hold', 'open', 'attempt', 'close', 'finish']);
  assert.equal(f.isHeld(), false);
});

test('cleanup failure cannot overwrite a confirmed successful publication', async () => {
  const f = fixture();
  f.deps.releaseBrowser = async () => {
    throw new Error('浏览器关闭失败');
  };
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.equal(f.results[0]?.status, 'success');
  assert.equal(f.isHeld(), true);
});

test('quota synchronization failure cannot overwrite a confirmed successful publication', async () => {
  const f = fixture();
  f.deps.runTask = async () => ({ ...success, remaining_quota: 2 });
  f.store.syncQuotaRemaining = async () => {
    throw new Error('配额写回失败');
  };
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.equal(f.results[0]?.status, 'success');
});

test('result persistence failure retries the same confirmed result without rerunning publication', async () => {
  const f = fixture();
  const finish = f.store.finish.bind(f.store);
  let calls = 0;
  let publishes = 0;
  f.store.finish = async (id, result) => {
    if (++calls === 1) throw new Error('结果写回失败');
    await finish(id, result);
  };
  f.deps.runTask = async () => {
    publishes += 1;
    return success;
  };
  await runClaimedTask(f.store, f.task.task_id, f.deps);
  assert.equal(publishes, 1);
  assert.deepEqual(f.results, [success]);
});

test(
  'default worker runs three tasks and a failed task frees a slot for another account',
  { timeout: 5000 },
  async () => {
    assert.equal(queueConcurrency, 3);
    const f = fixture();
    let claimed = 0;
    let running = 0;
    let peak = 0;
    const pending: Array<(result: TaskResult) => void> = [];
    f.store.claimNext = async () =>
      claimed < 4
        ? {
            ...f.task,
            task_id: `task-${++claimed}`,
            account_id: `account-${claimed}`,
          }
        : undefined;
    f.store.get = async (id) => ({
      ...f.task,
      task_id: id,
      account_id: id.replace('task-', 'account-'),
    });
    f.store.getAccount = async (id) =>
      ({
        account_id: id,
        login_status: 'ready',
        quota_remaining: null,
      }) as PublishAccount;
    f.deps.runTask = async () => {
      running += 1;
      peak = Math.max(peak, running);
      return new Promise<TaskResult>((resolve) => {
        pending.push((result) => {
          running -= 1;
          resolve(result);
        });
      });
    };
    const stop = startWorker(f.store, f.deps);
    try {
      await setImmediate();
      assert.equal(claimed, 3);
      assert.equal(running, 3);
      pending.shift()!(failure);
      await setImmediate();
      assert.equal(claimed, 4);
      assert.equal(running, 3);
      assert.equal(peak, 3);
      assert.equal(f.results[0]?.status, 'failed');
    } finally {
      stop();
      for (const resolve of pending) resolve(success);
      await setImmediate();
    }
  },
);
