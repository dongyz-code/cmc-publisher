import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateDatabase } from './index.js';

test('database migrations run in order and migrate refunded as smallint 0/1', async () => {
  const statements: string[] = [];
  const db = {
    query: async (sql: string) => {
      statements.push(sql);
      return [];
    },
  };

  await migrateDatabase(db as never);

  const legacyIndex = statements.findIndex((sql) =>
    sql.includes('ADD COLUMN IF NOT EXISTS login_identity'),
  );
  const reviewIndex = statements.findIndex((sql) =>
    sql.includes('ADD COLUMN IF NOT EXISTS review_after'),
  );
  const attemptIndex = statements.findIndex((sql) =>
    sql.includes('ADD COLUMN IF NOT EXISTS refunded SMALLINT'),
  );
  assert.ok(legacyIndex >= 0 && legacyIndex < reviewIndex);
  assert.ok(reviewIndex < attemptIndex);
  assert.ok(
    statements.some(
      (sql) =>
        sql.includes('ALTER COLUMN refunded DROP DEFAULT') &&
        sql.includes('ALTER COLUMN refunded TYPE SMALLINT') &&
        sql.includes('USING CASE WHEN refunded THEN 1 ELSE 0 END') &&
        sql.includes('ALTER COLUMN refunded SET DEFAULT 0'),
    ),
  );
  assert.ok(
    statements.some((sql) =>
      sql.includes(
        'SELECT gen_random_uuid(), t.task_id, t.account_id, 1, t.last_update_timestamp, 0',
      ),
    ),
  );
});
