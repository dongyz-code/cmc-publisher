import assert from 'node:assert/strict';
import test from 'node:test';
import dayjs from 'dayjs';
import { beijingDay, beijingDayStart, beijingHour, TaskStore } from './tasks.js';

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
        if (sql.includes('RETURNING task_id')) return [{ task_id: 'task-1' }];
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
  assert.match(quotaQuery.sql, /FOR UPDATE OF a SKIP LOCKED/u);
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

test('beijing calendar and stale review claims use dayjs dates', async () => {
  const oneAm = new Date('2026-12-10T17:10:00.000Z');
  assert.equal(beijingDay(oneAm), '2026-12-11');
  assert.equal(beijingHour(oneAm), 1);
  assert.equal(beijingDayStart(oneAm).toISOString(), '2026-12-10T16:00:00.000Z');

  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    transactions: async (
      run: (
        query: (sql: string, params?: unknown[]) => Promise<unknown[]>,
      ) => Promise<unknown>,
    ) =>
      run(async (sql, params = []) => {
        calls.push({ sql, params });
        return [];
      }),
  };
  const store = new TaskStore(db as never, 'public');
  const now = new Date('2026-12-10T06:36:06.916Z');
  await store.claimReviewingTask(now);
  assert.doesNotMatch(calls[0]!.sql, /INTERVAL/u);
  assert.deepEqual(calls[0]!.params[1], dayjs(now).subtract(30, 'minute').toDate());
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

function keepaliveQuery(state: {
  loginStatus?: string;
  browserHold?: boolean;
  running?: boolean;
  session?: boolean;
  pending?: boolean;
  others?: Array<{ account_id: string; name: string }>;
  missing?: boolean;
}) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const answer = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes('SELECT account_id, channel')) {
      if (state.missing) return [];
      return [
        {
          account_id: 'account-1',
          channel: '搜狐',
          login_status: state.loginStatus ?? 'ready',
          browser_hold: state.browserHold ?? false,
        },
      ];
    }
    if (sql.includes('SELECT channel FROM')) {
      return [{ channel: '搜狐' }];
    }
    if (sql.includes('SELECT a.account_id, a.name')) {
      return state.others ?? [];
    }
    if (sql.includes("status = 'pending'")) {
      return state.pending ? [{ ok: 1 }] : [];
    }
    if (sql.includes("status = 'running'")) {
      return state.running ? [{ ok: 1 }] : [];
    }
    if (sql.includes('publish_login_session')) {
      return state.session ? [{ ok: 1 }] : [];
    }
    return [];
  };
  const db = {
    transactions: async (
      run: (
        query: (sql: string, params?: unknown[]) => Promise<unknown[]>,
      ) => Promise<unknown>,
    ) => run(answer),
    query: answer,
  };
  return { db, calls };
}

test('login keepalive does not hold an account the queue still needs', async () => {
  const busy = keepaliveQuery({ running: true });
  const busyStore = new TaskStore(busy.db as never, 'public');
  assert.equal(await busyStore.reserveLoginKeepalive('account-1'), false);
  assert.equal(
    busy.calls.some((call) => call.sql.includes('browser_hold = TRUE')),
    false,
  );

  const onlyAccount = keepaliveQuery({ pending: true, others: [] });
  const onlyStore = new TaskStore(onlyAccount.db as never, 'public');
  assert.equal(await onlyStore.reserveLoginKeepalive('account-1'), false);
  const spareCheck = onlyAccount.calls.find((call) =>
    call.sql.includes('SELECT a.account_id, a.name'),
  );
  assert.ok(spareCheck);
  assert.doesNotMatch(spareCheck.sql, /FOR UPDATE/u);
  assert.equal(
    onlyAccount.calls.some((call) => call.sql.includes('browser_hold = TRUE')),
    false,
  );

  const spare = keepaliveQuery({
    pending: true,
    others: [{ account_id: 'account-2', name: '备用' }],
  });
  const spareStore = new TaskStore(spare.db as never, 'public');
  assert.equal(await spareStore.reserveLoginKeepalive('account-1'), true);
  assert.equal(
    spare.calls.some((call) => call.sql.includes('browser_hold = TRUE')),
    true,
  );
});

test('publish asks for the account when no other login is free', async () => {
  const blocked = keepaliveQuery({ pending: true, others: [] });
  const blockedStore = new TaskStore(blocked.db as never, 'public');
  assert.equal(await blockedStore.publishNeedsAccount('account-1'), true);

  const open = keepaliveQuery({
    pending: true,
    others: [{ account_id: 'account-2', name: '备用' }],
  });
  const openStore = new TaskStore(open.db as never, 'public');
  assert.equal(await openStore.publishNeedsAccount('account-1'), false);
});
