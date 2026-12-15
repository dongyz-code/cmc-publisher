import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { closeAccount } from '@/hooks/customer-content/account.js';
import { checkAccount, recordLoginIfBrowserOpen } from './check.js';

import type { PublishAccount } from '@repo/types';
import type { LoginCheckResult, TaskStore } from '@/store/tasks.js';

const account = {
  account_id: '377350b4-dddd-4bbb-8888-485509f1e2c6',
  name: '公众号',
  channel: '微信公众号',
  login_url: 'https://mp.weixin.qq.com/',
  login_identity: null,
  login_status: 'login_required',
} as PublishAccount;

const ready: LoginCheckResult = {
  login_status: 'ready',
  login_block: null,
  error_message: null,
  account_identity: '脉智爱健康',
};

test('closing an open browser stores a manual scan', async () => {
  const checks: LoginCheckResult[] = [];
  const store = {
    getAccount: async () => account,
    hasRunningTask: async () => false,
    applyLoginCheck: async (_id: string, check: LoginCheckResult) => {
      checks.push(check);
    },
  } as unknown as TaskStore;
  await recordLoginIfBrowserOpen(store, account.account_id, {
    findBrowser: async () => ({
      endpoint: 'http://127.0.0.1:9222',
      pid: 1,
      debugPort: 9222,
    }),
    runCheck: async () => ready,
  });
  assert.deepEqual(checks, [ready]);
});

test('closing without an open browser does not change login status', async () => {
  let checked = false;
  const store = {
    getAccount: async () => account,
    hasRunningTask: async () => false,
    applyLoginCheck: async () => {
      checked = true;
    },
  } as unknown as TaskStore;
  await recordLoginIfBrowserOpen(store, account.account_id, {
    findBrowser: async () => undefined,
    runCheck: async () => ready,
  });
  assert.equal(checked, false);
});

test('a failed page read keeps the previous login status and still allows close', async () => {
  let checked = false;
  const store = {
    getAccount: async () => account,
    hasRunningTask: async () => false,
    applyLoginCheck: async () => {
      checked = true;
    },
  } as unknown as TaskStore;
  await recordLoginIfBrowserOpen(store, account.account_id, {
    findBrowser: async () => ({
      endpoint: 'http://127.0.0.1:9222',
      pid: 1,
      debugPort: 9222,
    }),
    runCheck: async () => {
      throw new Error('页面暂时读不到');
    },
  });
  assert.equal(checked, false);
});

test('owned-site login check signs in with the saved password and does not open a browser', async () => {
  const checks: LoginCheckResult[] = [];
  const bodies: unknown[] = [];
  const store = {
    getAccount: async () =>
      ({
        ...account,
        channel: '自有站',
        login_url: 'https://example.test/admin/login',
        login_identity: null,
      }) as PublishAccount,
    hasRunningTask: async () => false,
    hasActiveLoginSession: async () => false,
    getAccountCredentials: async () => ({
      login_url: 'https://example.test/admin/login',
      login_name: 'editor',
      password: 'secret',
    }),
    applyLoginCheck: async (_id: string, check: LoginCheckResult) => {
      checks.push(check);
    },
  } as unknown as TaskStore;
  const result = await checkAccount(
    store,
    { account_id: account.account_id },
    {
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({ data: { token: 'token-1' } });
      },
    },
  );
  assert.equal(result.login_status, 'ready');
  assert.equal(result.account_identity, 'editor');
  assert.equal(result.qr_image, null);
  assert.equal(checks[0]?.login_status, 'ready');
  assert.deepEqual(bodies, [
    {
      username: 'editor',
      password: createHash('sha256').update('editorsecret').digest('hex'),
    },
  ]);
});

test('account close reads login before it releases the browser', async () => {
  const events: string[] = [];
  const store = {
    getAccount: async () => account,
    hasRunningTask: async () => false,
    getLoginSession: async () => null,
    markBrowserClosed: async () => {
      events.push('close');
    },
  } as unknown as TaskStore;
  await closeAccount(store, { account_id: account.account_id }, async () => {
    events.push('record');
  });
  assert.deepEqual(events, ['record', 'close']);
});
