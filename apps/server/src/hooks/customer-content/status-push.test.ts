import assert from 'node:assert/strict';
import test from 'node:test';
import {
  pushPublishStatus,
  statusCallbackUrl,
  statusPushBody,
  statusPushConfig,
} from './status-push.js';

import type { PublishTaskInfo } from '@repo/types';

function task(overrides: Partial<PublishTaskInfo> = {}): PublishTaskInfo {
  return {
    task_id: 'task-1',
    account_id: 'account-1',
    account_name: '搜狐号',
    title: ' 失眠的应对方法 ',
    subtitle: '不要带上',
    channel: '自有站',
    brand: '品牌',
    content_html: '<p>正文</p>',
    content_text: '正文',
    tags: ['睡眠'],
    summary: '摘要',
    cover: 'cover.png',
    file_path: null,
    submit: true,
    status: 'reviewing',
    url: ' https://example.test/a ',
    error_message: ' 审核中 ',
    queued_at: '2026-12-14T03:00:00.000Z',
    create_timestamp: '2026-12-14T03:00:00.000Z',
    last_update_timestamp: '2026-12-14T03:10:00.000Z',
    ...overrides,
  };
}

const config = {
  baseUrl: 'http://cmc.test',
  appId: 'publisher',
  appSecret: 'secret',
};

test('status push body keeps the callback fields and drops the article', () => {
  const body = statusPushBody(task());
  assert.equal(body.submit, true);
  assert.equal(body.channel, '自有站');
  assert.equal(body.url, 'https://example.test/a');
  assert.equal(body.error_message, '审核中');
  assert.equal('content_html' in body, false);
  assert.equal('content_text' in body, false);
  assert.equal('subtitle' in body, false);
  assert.equal('tags' in body, false);
  assert.equal('summary' in body, false);
  assert.equal('cover' in body, false);
});

test('axios joins the callback url with or without a trailing slash', () => {
  const path = '/api/interface/publish-status-callback';
  assert.equal(statusCallbackUrl('http://cmc.test'), `http://cmc.test${path}`);
  assert.equal(statusCallbackUrl('http://cmc.test/'), `http://cmc.test${path}`);
  assert.equal(statusCallbackUrl('http://cmc.test///'), `http://cmc.test${path}`);
});

test('missing callback config skips the request', async () => {
  assert.equal(statusPushConfig({}), null);
  let called = 0;
  await pushPublishStatus(task(), {
    config: null,
    post: async () => {
      called += 1;
      return { status: 200, data: {} };
    },
    log: () => undefined,
  });
  assert.equal(called, 0);
});

test('accepted false and parameter errors are not retried', async () => {
  const responses = [
    { data: { accepted: false } },
    { error: { code: 500, msg: '参数异常' } },
    { error: { code: 500, msg: '发布任务关联不一致' } },
  ];
  for (const data of responses) {
    let called = 0;
    await pushPublishStatus(task(), {
      config,
      post: async (url, payload) => {
        called += 1;
        assert.equal(url, '/api/interface/publish-status-callback');
        assert.equal(payload.submit, true);
        assert.equal('content_html' in payload, false);
        return { status: 200, data };
      },
      log: () => undefined,
    });
    assert.equal(called, 1);
  }
});

test('auth and network failures retry up to the limit', async () => {
  let authCalls = 0;
  await pushPublishStatus(task(), {
    config,
    post: async () => {
      authCalls += 1;
      return {
        status: 401,
        data: { error: { code: 401, msg: '身份认证失败' } },
      };
    },
    log: () => undefined,
  });
  assert.equal(authCalls, 3);

  let networkCalls = 0;
  await pushPublishStatus(task(), {
    config,
    post: async () => {
      networkCalls += 1;
      throw new Error('connect ECONNREFUSED');
    },
    log: () => undefined,
  });
  assert.equal(networkCalls, 3);
});

test('an accepted push is sent once with basic auth', async () => {
  let called = 0;
  await pushPublishStatus(task({ status: 'success', submit: false }), {
    config,
    post: async (url, payload, init) => {
      called += 1;
      assert.equal(url, '/api/interface/publish-status-callback');
      assert.equal(init.baseURL, 'http://cmc.test');
      assert.equal(
        init.headers.Authorization,
        `Basic ${Buffer.from('publisher:secret').toString('base64')}`,
      );
      assert.equal(payload.status, 'success');
      assert.equal(payload.submit, false);
      return { status: 200, data: { data: { accepted: true } } };
    },
    log: () => undefined,
  });
  assert.equal(called, 1);
});
