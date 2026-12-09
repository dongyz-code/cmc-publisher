import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLoginHarnessPrompt, parseResultText } from './run-task.js';

test('public submission receipt can return a reviewing task with its URL', () => {
  const result = parseResultText(
    JSON.stringify({
      url: 'https://example.test/article/1',
      status: 'reviewing',
      error_message: null,
      remaining_quota: null,
    }),
  );
  assert.equal(result.status, 'reviewing');
  assert.equal(result.url, 'https://example.test/article/1');
});

test('reviewing result allows an empty URL when the platform has not returned one', () => {
  const result = parseResultText(
    JSON.stringify({
      url: '',
      status: 'reviewing',
      error_message: null,
      remaining_quota: null,
    }),
  );
  assert.equal(result.status, 'reviewing');
  assert.equal(result.url, '');
});

test('QR-preferred channel does not inherit the generic password-first instruction', () => {
  const prompt = buildLoginHarnessPrompt({
    action: 'start',
    account_id: 'account-1',
    channel: '微信公众号',
    account_name: 'wechat',
    login_url: 'https://mp.weixin.qq.com/',
    auth_hosts: [],
    expected_identity: null,
    login_preference: 'qr',
    login_steps: '优先扫码登录。',
    login_check: '核验公众号身份。',
  });
  assert.match(prompt, /覆盖通用密码优先规则/u);
  assert.match(prompt, /不切换账号密码登录/u);
  assert.match(prompt, /scale="device"/u);
  assert.match(prompt, /type="png"/u);
  assert.match(prompt, /不传 element\/target/u);
  assert.match(prompt, /至多 6 次浏览器工具调用/u);
  assert.match(prompt, /不调用 read_image/u);
  assert.match(prompt, /不尝试 iframe\/canvas\/元素截图/u);
  assert.doesNotMatch(prompt, /当前登录策略[^\n]*密码优先，不是密码唯一/u);
});
