import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLoginHarnessResult } from '../customer-content/harness/run-task.js';
import { getLoginSessionStatus, respondLoginSession } from './session.js';

import type { LoginSessionRecord, TaskStore } from '@/store/tasks.js';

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
