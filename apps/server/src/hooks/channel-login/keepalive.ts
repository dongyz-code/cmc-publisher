import { withLoginLock } from '@/hooks/channel-login/activity.js';
import { checkLoginRequest } from '@/hooks/channel-login/check.js';
import { interpretLoginHarnessResult } from '@/hooks/channel-login/flow.js';
import {
  ensureAccountBrowser,
  releaseAccountBrowser,
} from '@/hooks/customer-content/harness/browser-account.js';
import { runLoginHarness } from '@/hooks/customer-content/harness/run-task.js';
import { beijingDay, isOwnedSite } from '@/store/tasks.js';

import type { PublishAccount } from '@repo/types';
import type { LoginHarnessRequest } from '@/hooks/customer-content/harness/run-task.js';
import type { TaskStore } from '@/store/tasks.js';

/** 每分钟看一次；真正打开页面只在北京时间凌晨 1 点这一小时。 */
export const LOGIN_KEEPALIVE_CRON = '0 * * * * *';

const YIELD_MS = 4 * 60 * 60 * 1000;
const ROUND_DELAY_MS = 15_000;
const POLL_MS = 2_000;

export function dueLoginKeepalive(now: Date, lastDay: string) {
  const hour = new Date(now.getTime() + 8 * 3_600_000).getUTCHours();
  if (hour !== 1) return '';
  const day = beijingDay(now);
  if (lastDay === day) return '';
  return day;
}

type Outcome = 'done' | 'deferred';

export type KeepaliveDeps = {
  /** 忙着发稿时最多再等多久，过后今晚跳过。 */
  waitMs?: number;
  roundDelayMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  ensureBrowser?: typeof ensureAccountBrowser;
  releaseBrowser?: typeof releaseAccountBrowser;
  runCheck?: typeof runLoginHarness;
};

function delay(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function maintainLoginSessions(
  store: TaskStore,
  deps: KeepaliveDeps = {},
) {
  const accounts = await store.listReadyLoginAccounts();
  const waitMs = deps.waitMs ?? YIELD_MS;
  const deadline = Date.now() + waitMs;
  const sleep = deps.sleep ?? delay;
  let waiting = accounts.map((account) => account.account_id);
  console.log(`[login-keepalive] 开始，${waiting.length} 个已登录账号`);
  while (waiting.length) {
    const again: string[] = [];
    for (const accountId of waiting) {
      const outcome = await maintainAccount(store, accountId, deps);
      if (outcome === 'deferred') again.push(accountId);
    }
    waiting = again;
    if (!waiting.length) break;
    if (Date.now() >= deadline) {
      console.log(
        `[login-keepalive] 发稿仍占用，今晚跳过 ${waiting.length} 个账号`,
      );
      break;
    }
    await sleep(deps.roundDelayMs ?? ROUND_DELAY_MS);
  }
}

async function maintainAccount(
  store: TaskStore,
  accountId: string,
  deps: KeepaliveDeps,
): Promise<Outcome> {
  const account = await store.getAccount(accountId);
  if (!account || account.login_status !== 'ready') return 'done';
  if (isOwnedSite(account.channel)) return 'done';
  let request;
  try {
    request = checkLoginRequest(account);
  } catch (error) {
    console.error(
      'login keepalive skipped',
      accountId,
      error instanceof Error ? error.message : 'unknown error',
    );
    return 'done';
  }
  try {
    return await withLoginLock(accountId, async () => {
      const reserved = await store.reserveLoginKeepalive(accountId);
      if (!reserved) return 'deferred';
      return visitAccount(store, accountId, account, request, deps);
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    if (message.includes('正在检查')) return 'deferred';
    console.error('login keepalive failed', accountId, message);
    return 'done';
  }
}

async function visitAccount(
  store: TaskStore,
  accountId: string,
  account: PublishAccount,
  request: LoginHarnessRequest,
  deps: KeepaliveDeps,
): Promise<Outcome> {
  const ensureBrowser = deps.ensureBrowser ?? ensureAccountBrowser;
  const releaseBrowser = deps.releaseBrowser ?? releaseAccountBrowser;
  const runCheck = deps.runCheck ?? runLoginHarness;
  const pollMs = deps.pollMs ?? POLL_MS;
  const controller = new AbortController();
  let stopped = false;
  const watch = async () => {
    while (!stopped) {
      await delay(pollMs);
      if (stopped || controller.signal.aborted) return;
      try {
        const needed = await store.publishNeedsAccount(accountId);
        if (!stopped && needed) {
          controller.abort();
          return;
        }
      } catch (error) {
        console.error(
          'login keepalive watch failed',
          accountId,
          error instanceof Error ? error.message : 'unknown error',
        );
      }
    }
  };
  void watch();
  try {
    const opened = await ensureBrowser(store, accountId, request.login_url);
    if (controller.signal.aborted) return 'deferred';
    const response = await runCheck(
      opened.endpoint,
      request,
      controller.signal,
    );
    const check = interpretLoginHarnessResult(
      response,
      account.login_identity,
    );
    await store.applyLoginCheck(accountId, check);
    console.log(
      `[login-keepalive] ${accountId} ${account.channel} ${check.login_status}`,
    );
    return 'done';
  } catch (error) {
    if (controller.signal.aborted) return 'deferred';
    console.error(
      'login keepalive failed',
      accountId,
      error instanceof Error ? error.message : 'unknown error',
    );
    return 'done';
  } finally {
    stopped = true;
    try {
      await releaseBrowser(store, accountId);
    } catch (error) {
      console.error(
        'close account browser failed',
        accountId,
        error instanceof Error ? error.message : 'unknown error',
      );
    }
  }
}
