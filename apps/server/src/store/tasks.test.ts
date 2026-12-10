import assert from 'node:assert/strict';
import test from 'node:test';
import dayjs from 'dayjs';
import { TaskStore } from './tasks.js';

test('recordTaskAttempt writes an auditable attempt with a sequence number', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const task = { task_id: 'task-1', account_id: 'account-1' };
  const db = {
    transactions: async (
      run: (
        query: (sql: string, params?: unknown[]) => Promise<any[]>,
      ) => Promise<unknown>,
    ) =>
      run(async (sql, params = []) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT task_id, account_id')) return [task];
        if (sql.includes('MAX(attempt_number)')) return [{ attempt_number: 2 }];
        return [{ attempt_id: 'attempt-3' }];
      }),
  };
  const store = new TaskStore(db as never, 'public');
  const now = new Date('2026-12-09T04:00:00.000Z');

  await store.recordTaskAttempt('task-1', now);

  assert.equal(calls.length, 3);
  assert.match(calls[0]!.sql, /status = 'running' FOR UPDATE/u);
  assert.match(calls[1]!.sql, /MAX\(attempt_number\)/u);
  assert.match(calls[2]!.sql, /INSERT INTO .*publish_task_attempt/u);
  assert.match(calls[2]!.sql, /VALUES \(\?, \?, \?, \?, \?, 0\)/u);
  assert.match(String(calls[2]!.params[0]), /^[\da-f-]{36}$/iu);
  assert.deepEqual(calls[2]!.params.slice(1), ['task-1', 'account-1', 2, now]);
});

test('task assignment does not infer live platform quota from attempt counts', async () => {
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const task = {
    task_id: 'task-1',
    account_id: null,
    account_name: null,
    title: '测试稿',
    subtitle: null,
    channel: '搜狐',
    brand: '',
    content_html: '<p>正文</p>',
    content_text: null,
    tags: null,
    summary: null,
    cover: null,
    file_path: null,
    submit: true,
    status: 'pending',
    url: null,
    error_message: null,
    queued_at: new Date(),
    create_timestamp: new Date(),
    last_update_timestamp: new Date(),
  };
  const db = {
    transactions: async (
      run: (
        query: (sql: string, params?: unknown[]) => Promise<any[]>,
      ) => Promise<unknown>,
    ) =>
      run(async (sql, params = []) => {
        statements.push({ sql, params });
        if (
          sql.includes('SELECT * FROM') &&
          sql.includes('DISTINCT ON (channel)')
        )
          return [task];
        if (sql.includes('SELECT a.account_id, a.name'))
          return [{ account_id: 'account-1', name: 'publisher' }];
        return [];
      }),
  };
  const store = new TaskStore(db as never, 'public');

  const claimed = await store.claimNext();

  assert.equal(claimed?.account_id, 'account-1');
  const quotaQuery = statements.find((statement) =>
    statement.sql.includes('SELECT a.account_id, a.name'),
  )!;
  assert.doesNotMatch(quotaQuery.sql, /SELECT COUNT\(\*\) FROM \(/u);
  assert.doesNotMatch(quotaQuery.sql, /latest_attempt|publish_task_attempt/u);
  assert.match(
    quotaQuery.sql,
    /COALESCE\(a\.daily_quota, \?\) IS DISTINCT FROM 0/u,
  );
  assert.equal(
    quotaQuery.params.filter((value) => value instanceof Date).length,
    1,
  );
});

test('review schedule is calculated before it is stored', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return [];
    },
  };
  const store = new TaskStore(db as never, 'public');
  const now = new Date('2026-12-10T06:36:06.916Z');
  const result = {
    status: 'reviewing' as const,
    url: null,
    error_message: null,
    remaining_quota: null,
  };

  await store.finish('task-1', result, now);
  await store.finishReview('task-1', result, now);
  await store.releaseReviewClaim('task-1', now);

  for (const call of calls) {
    assert.doesNotMatch(call.sql, /INTERVAL/u);
  }
  assert.deepEqual(calls[0]!.params[3], dayjs(now).add(2, 'hour').toDate());
  assert.deepEqual(calls[1]!.params[3], dayjs(now).add(4, 'hour').toDate());
  assert.deepEqual(calls[2]!.params[0], dayjs(now).add(30, 'minute').toDate());
});

test('attempt refund preserves the audit row and marks it non-billable', async () => {
  let statement = '';
  const db = {
    query: async (sql: string) => {
      statement = sql;
      return [];
    },
  };
  const store = new TaskStore(db as never, 'public');
  await store.cancelTaskAttempt('attempt-1');
  assert.match(statement, /UPDATE .*publish_task_attempt SET refunded = 1/u);
});
