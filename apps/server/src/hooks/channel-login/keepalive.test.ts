import assert from 'node:assert/strict';
import test from 'node:test';
import { dueLoginKeepalive, maintainLoginSessions } from './keepalive.js';

import type { PublishAccount } from '@repo/types';
import type { LoginHarnessResponse } from '@/hooks/customer-content/harness/run-task.js';
import type { LoginCheckResult, TaskStore } from '@/store/tasks.js';
import type { KeepaliveDeps } from './keepalive.js';

const readyResult: LoginHarnessResponse = {
  action_result: 'not_applicable',
  login_status: 'ready',
  login_block: null,
  error_message: null,
  account_identity: '搜狐号',
  account_options: [],
  qr_image_file: null,
  qr_image: null,
  next_action: 'none',
};

function account(patch: Partial<PublishAccount> = {}): PublishAccount {
  return {
    account_id: 'account-1',
    name: '搜狐号',
    channel: '搜狐',
    login_url: 'https://mp.sohu.com/',
    login_identity: '搜狐号',
    login_status: 'ready',
    ...patch,
  } as PublishAccount;
}

function harness(options: {
  accounts: PublishAccount[];
  reserve?: (accountId: string) => Promise<boolean>;
  needed?: (accountId: string) => Promise<boolean>;
}) {
  const events: string[] = [];
  const checks: LoginCheckResult[] = [];
  const accounts = new Map(
    options.accounts.map((item) => [item.account_id, item]),
  );
  let active = 0;
  let maxActive = 0;
  const store = {
    listReadyLoginAccounts: async () => options.accounts,
    getAccount: async (accountId: string) => accounts.get(accountId),
    reserveLoginKeepalive: async (accountId: string) => {
      events.push(`reserve:${accountId}`);
      if (options.reserve) return options.reserve(accountId);
      return true;
    },
    publishNeedsAccount: async (accountId: string) => {
      if (options.needed) return options.needed(accountId);
      return false;
    },
    applyLoginCheck: async (accountId: string, check: LoginCheckResult) => {
      events.push(`apply:${accountId}:${check.login_status}`);
      checks.push(check);
    },
  } as unknown as TaskStore;
  const deps: KeepaliveDeps = {
    waitMs: 0,
    pollMs: 20,
    ensureBrowser: async (_store, accountId) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      events.push(`open:${accountId}`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      active -= 1;
      return {
        endpoint: 'http://127.0.0.1:9222',
        pid: 1,
        debugPort: 9222,
      };
    },
    releaseBrowser: async (_store, accountId) => {
      events.push(`close:${accountId}`);
    },
    runCheck: async () => readyResult,
  };
  return { store, deps, events, checks, maxActive: () => maxActive };
}

test('beijing 1am starts the login visit once that morning', () => {
  const oneAm = new Date('2026-12-10T17:10:00.000Z');
  assert.equal(dueLoginKeepalive(oneAm, ''), '2026-12-11');
  assert.equal(dueLoginKeepalive(oneAm, '2026-12-11'), '');
  assert.equal(
    dueLoginKeepalive(new Date('2026-12-10T16:59:00.000Z'), ''),
    '',
  );
  assert.equal(
    dueLoginKeepalive(new Date('2026-12-10T18:00:00.000Z'), ''),
    '',
  );
});

test('idle account is opened and the login result is stored', async () => {
  const fx = harness({ accounts: [account()] });
  await maintainLoginSessions(fx.store, fx.deps);
  assert.deepEqual(fx.events, [
    'reserve:account-1',
    'open:account-1',
    'apply:account-1:ready',
    'close:account-1',
  ]);
  assert.equal(fx.checks[0]?.account_identity, '搜狐号');
});

test('accounts are visited one at a time', async () => {
  const fx = harness({
    accounts: [
      account(),
      account({ account_id: 'account-2', name: '另一个' }),
    ],
  });
  await maintainLoginSessions(fx.store, fx.deps);
  assert.equal(fx.maxActive(), 1);
  assert.deepEqual(
    fx.events.filter((event) => event.startsWith('open')),
    ['open:account-1', 'open:account-2'],
  );
});

test('owned site and logged-out accounts are not opened', async () => {
  const fx = harness({
    accounts: [
      account({ account_id: 'site', channel: '自有站' }),
      account({ account_id: 'out', login_status: 'login_required' }),
    ],
  });
  await maintainLoginSessions(fx.store, fx.deps);
  assert.deepEqual(fx.events, []);
});

test('a busy account is left for publishing', async () => {
  const fx = harness({
    accounts: [account()],
    reserve: async () => false,
  });
  await maintainLoginSessions(fx.store, fx.deps);
  assert.deepEqual(fx.events, ['reserve:account-1']);
});

test('an account still needed by the queue is visited after publish releases it', async () => {
  let holds = 0;
  const fx = harness({
    accounts: [account()],
    reserve: async () => {
      holds += 1;
      return holds > 1;
    },
  });
  fx.deps.waitMs = 60_000;
  fx.deps.roundDelayMs = 1;
  fx.deps.sleep = async () => undefined;
  await maintainLoginSessions(fx.store, fx.deps);
  assert.equal(holds, 2);
  assert.equal(
    fx.events.includes('apply:account-1:ready'),
    true,
  );
});

test('a publish that starts mid-visit stops the visit and keeps the old login', async () => {
  const fx = harness({
    accounts: [account()],
    needed: async () => true,
  });
  fx.deps.runCheck = async (_endpoint, _request, signal) => {
    await new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => {
        reject(new Error('aborted'));
      });
    });
    return readyResult;
  };
  await maintainLoginSessions(fx.store, fx.deps);
  assert.equal(
    fx.events.includes('apply:account-1:ready'),
    false,
  );
  assert.equal(fx.events.includes('close:account-1'), true);
});

test('a failed visit does not mark the account logged out', async () => {
  const fx = harness({ accounts: [account()] });
  fx.deps.runCheck = async () => {
    throw new Error('页面暂时打不开');
  };
  await maintainLoginSessions(fx.store, fx.deps);
  assert.deepEqual(fx.events, [
    'reserve:account-1',
    'open:account-1',
    'close:account-1',
  ]);
});
