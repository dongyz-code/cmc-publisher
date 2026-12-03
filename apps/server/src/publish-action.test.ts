import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { buildApp } from './app.js';
import { parseResultText, writeAttachPatch } from './harness/run-task.js';
import { TaskStore } from './store/tasks.js';

function createFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'cmc-publisher-'));
  const store = new TaskStore(join(dir, 'publisher.sqlite'));
  const app = buildApp({ store, runner: false });
  return { store, app };
}

async function createAccount(
  app: ReturnType<typeof buildApp>,
  body: { name: string; channel: string; brand: string },
) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { 'account.create': body },
  });
  return response.json().data['account.create'].account_id as string;
}

test('创建任务只保存草稿，渠道和品牌来自账号', async () => {
  const { app } = createFixture();
  const accountId = await createAccount(app, {
    name: '知乎主号',
    channel: '知乎',
    brand: '示例品牌',
  });
  const created = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: {
      create: {
        account_id: accountId,
        title: '春季用药说明',
        original_content: '正文',
      },
    },
  });
  const taskId = created.json().data.create.task_id as string;
  const detail = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { detail: { task_id: taskId } },
  });
  const info = detail.json().data.detail.info;
  assert.equal(info.status, 'draft');
  assert.equal(info.account_id, accountId);
  assert.equal(info.channel, '知乎');
  assert.equal(info.brand, '示例品牌');
  assert.equal(info.submit, false);

  const published = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { publish: { task_id: taskId, submit: true } },
  });
  assert.deepEqual(published.json().data.publish, { task_id: taskId, status: 'pending' });
  const queue = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { queue: {} },
  });
  assert.equal(queue.json().data.queue.pending.length, 1);
  assert.equal(queue.json().data.queue.pending[0].submit, true);
  await app.close();
});

test('同一个账号串行，不同账号可以同时被取走', async () => {
  const { store, app } = createFixture();
  const zhihu = await createAccount(app, { name: '知乎主号', channel: '知乎', brand: '示例品牌' });
  const wechat = await createAccount(app, { name: '公众号', channel: '公众号', brand: '示例品牌' });

  async function draft(accountId: string, title: string) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/publish-action',
      payload: { create: { account_id: accountId, title, original_content: '正文' } },
    });
    const taskId = response.json().data.create.task_id as string;
    await app.inject({
      method: 'POST',
      url: '/api/publish-action',
      payload: { publish: { task_id: taskId } },
    });
    return taskId;
  }

  const first = await draft(zhihu, '第一篇');
  const second = await draft(zhihu, '第二篇');
  const other = await draft(wechat, '另一篇');

  const claimedFirst = store.claimNext();
  const claimedOther = store.claimNext();
  const blocked = store.claimNext();
  assert.equal(claimedFirst?.task_id, first);
  assert.equal(claimedOther?.task_id, other);
  assert.equal(blocked, undefined);

  store.finish(first, { status: 'success', url: 'https://example.com/a', error_message: null });
  assert.equal(store.claimNext()?.task_id, second);
  await app.close();
});

test('参数错误、重复账号和排队中的发布返回 error', async () => {
  const { app } = createFixture();
  const missing = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { create: { title: '只有标题' } },
  });
  assert.equal(missing.json().error.msg, '参数异常');

  const account = { name: '知乎主号', channel: '知乎', brand: '示例品牌' };
  const accountId = await createAccount(app, account);
  const duplicated = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { 'account.create': account },
  });
  assert.equal(duplicated.json().error.msg, '账号已存在');

  const created = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: {
      create: { account_id: accountId, title: '标题', original_content: '正文' },
    },
  });
  const taskId = created.json().data.create.task_id as string;
  await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { publish: { task_id: taskId, submit: true } },
  });
  const again = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { publish: { task_id: taskId, submit: true } },
  });
  assert.equal(again.json().error.msg, '任务已在队列中');

  const removed = await app.inject({
    method: 'POST',
    url: '/api/publish-action',
    payload: { 'account.remove': { account_id: accountId } },
  });
  assert.equal(removed.json().error.msg, '账号仍有排队任务');
  await app.close();
});

test('解析写回结果，并拒绝不合法的浏览器地址', () => {
  assert.deepEqual(
    parseResultText(
      JSON.stringify({ url: 'https://example.com/a', status: 'success', error_message: '' }),
    ),
    { status: 'success', url: 'https://example.com/a', error_message: null },
  );
  assert.throws(() => writeAttachPatch('task-1', 'http://evil.example'), /账号浏览器地址无效/);
});
