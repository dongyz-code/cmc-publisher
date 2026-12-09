import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanPublicationTitle, removeTask, retryTask } from './task.js';

test('publication title removes delivery metadata and keeps the actual title', () => {
  assert.equal(
    cleanPublicationTitle('【自撰内测】2026-12-09 - 失眠的应对方法'),
    '失眠的应对方法',
  );
  assert.equal(
    cleanPublicationTitle('失眠的应对方法（客户交付）'),
    '失眠的应对方法',
  );
  assert.equal(cleanPublicationTitle('失眠的应对方法'), '失眠的应对方法');
});

function storeWithReviewingTask() {
  let mutations = 0;
  const store = {
    get: async () => ({ status: 'reviewing' }),
    retryTask: async () => {
      mutations += 1;
      return 'pending';
    },
    remove: async () => {
      mutations += 1;
      return true;
    },
  };
  return { store, mutations: () => mutations };
}

test('reviewing tasks cannot be retried or removed', async () => {
  const f = storeWithReviewingTask();
  await assert.rejects(
    retryTask(f.store as never, { task_id: 'task-1' }, new Date()),
    /任务审核中，不能重试/u,
  );
  await assert.rejects(
    removeTask(f.store as never, { task_id: 'task-1' }),
    /任务审核中，不能删除/u,
  );
  assert.equal(f.mutations(), 0);
});
