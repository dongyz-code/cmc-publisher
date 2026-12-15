import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseLoginHarnessResult,
  spawnHarness,
} from '../customer-content/harness/run-task.js';
import {
  cancelLoginSession,
  getLoginSessionStatus,
  respondLoginSession,
  startLoginSession,
} from './session.js';

import type {
  LoginSessionRecord,
  LoginSessionWrite,
  TaskStore,
} from '@/store/tasks.js';

function fixture() {
  let browserChecks = 0;
  const session = {
    account_id: 'sms-confirm-test',
    session_id: 'session-1',
    status: 'active',
    stage: 'confirm_sms',
    version: 3,
    pending_request_id: 'request-1',
    message: '请确认发送短信验证码',
    account_identity: null,
    scan_app: null,
    qr_version: 0,
    qr_created_at: null,
    expires_at: new Date(Date.now() + 60_000),
  } as LoginSessionRecord;
  const store = {
    getLoginSession: async () => session,
    getAccount: async () => {
      browserChecks++;
      return null;
    },
    getAccountRuntime: async () => null,
  } as unknown as TaskStore;
  const request = {
    account_id: session.account_id,
    session_id: session.session_id,
    pending_request_id: session.pending_request_id!,
    version: session.version,
  };
  return { store, request, browserChecks: () => browserChecks };
}

test('polling preserves the SMS confirmation step without accessing the browser', async () => {
  const f = fixture();
  const result = await getLoginSessionStatus(f.store, f.request);
  assert.equal(result.required_action, 'confirm_sms');
  assert.equal(result.pending_request_id, f.request.pending_request_id);
  assert.equal(f.browserChecks(), 0);
});

test('SMS confirmation requires explicit approval; a phone value is not approval', async () => {
  const f = fixture();
  for (const extra of [{}, { confirmed: false }, { value: '16600000885' }]) {
    await assert.rejects(
      respondLoginSession(f.store, { ...f.request, ...extra }),
      /请先确认发送短信验证码/,
    );
  }
  assert.equal(f.browserChecks(), 0);
});

test('SMS approval accepts no phone or value and proceeds to browser validation', async () => {
  const f = fixture();
  await assert.rejects(
    respondLoginSession(f.store, { ...f.request, confirmed: true }),
    /账号浏览器已关闭/,
  );
  assert.equal(f.browserChecks(), 1);
});

test('stale SMS approval cannot proceed to the browser', async () => {
  const f = fixture();
  await assert.rejects(
    respondLoginSession(f.store, { ...f.request, version: 2, confirmed: true }),
    /登录请求已过期/,
  );
  assert.equal(f.browserChecks(), 0);
});

test('cancelling during a locked login action closes the account browser', async () => {
  const session = {
    account_id: '377350b4-dddd-4bbb-8888-485509f1e2c6',
    session_id: 'session-cancel',
    status: 'active',
    stage: 'confirm_sms',
    version: 3,
    pending_request_id: 'request-cancel',
    message: '请确认发送短信验证码',
    account_identity: null,
    scan_app: null,
    qr_version: 0,
    qr_created_at: null,
    expires_at: new Date(Date.now() + 60_000),
  } as LoginSessionRecord;
  let stored = session;
  let browserClosed = 0;
  let signalLookup!: () => void;
  let unblockLookup!: () => void;
  const lookupStarted = new Promise<void>((resolve) => {
    signalLookup = resolve;
  });
  const lookupBlocked = new Promise<void>((resolve) => {
    unblockLookup = resolve;
  });
  const store = {
    getLoginSession: async () => stored,
    updateLoginSession: async (
      write: LoginSessionWrite,
      expectedVersion: number,
    ) => {
      if (stored.version !== expectedVersion) return false;
      stored = { ...stored, ...write };
      return true;
    },
    getAccount: async () => {
      signalLookup();
      await lookupBlocked;
      return null;
    },
    getAccountRuntime: async () => null,
    markBrowserClosed: async () => {
      browserClosed++;
    },
  } as unknown as TaskStore;

  const action = respondLoginSession(store, {
    account_id: session.account_id,
    session_id: session.session_id,
    pending_request_id: session.pending_request_id!,
    version: session.version,
    confirmed: true,
  });
  await lookupStarted;

  const cancelled = await cancelLoginSession(store, {
    account_id: session.account_id,
    session_id: session.session_id,
    version: session.version - 1,
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(browserClosed, 1);

  unblockLookup();
  await assert.rejects(action, /账号浏览器已关闭/);
  assert.equal(stored.status, 'cancelled');
});

test('owned-site login uses the saved password and finishes without a browser', async () => {
  let loginCalls = 0;
  let stored: LoginSessionRecord | null = null;
  const store = {
    getAccount: async () => ({
      account_id: 'owned-site',
      channel: '自有站',
      login_url: 'https://example.test/admin/login',
      login_identity: '百科编辑',
    }),
    hasRunningTask: async () => false,
    getAccountCredentials: async () => ({
      login_url: 'https://example.test/admin/login',
      login_name: 'editor',
      password: 'secret',
    }),
    applyLoginCheck: async () => undefined,
    getLoginSession: async () => stored,
    saveLoginSession: async (write: LoginSessionWrite) => {
      stored = {
        ...write,
        create_timestamp: new Date(),
        last_update_timestamp: new Date(),
      };
    },
  } as unknown as TaskStore;
  const result = await startLoginSession(
    store,
    { account_id: 'owned-site' },
    {
      fetch: async () => {
        loginCalls += 1;
        return Response.json({ data: { token: 'token-1' } });
      },
    },
  );
  assert.equal(loginCalls, 1);
  assert.equal(result.status, 'ready');
  assert.equal(result.stage, 'ready');
  assert.equal(result.required_action, 'none');
  assert.equal(result.account_identity, '百科编辑');
  assert.match(result.message, /已用保存的密码登录：百科编辑/);
});

test('Harness runner stops its child process when aborted', async () => {
  const controller = new AbortController();
  const running = spawnHarness('abort-test', 'http://127.0.0.1:9301', 'test', {
    signal: controller.signal,
    timeoutMs: 10_000,
  });
  controller.abort();
  const result = await running;
  assert.match(result.detail, /Harness 已因登录取消而停止/);
});

test('Harness can report waiting for SMS approval without performing a send', () => {
  const result = parseLoginHarnessResult(
    JSON.stringify({
      action_result: 'not_performed',
      login_status: 'login_required',
      login_block: 'sms',
      error_message: '请确认发送短信验证码',
      account_identity: null,
      account_options: [],
      qr_image_file: null,
      next_action: 'confirm_sms',
    }),
  );
  assert.equal(result.next_action, 'confirm_sms');
});
