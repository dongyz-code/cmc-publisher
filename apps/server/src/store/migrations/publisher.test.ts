import assert from 'node:assert/strict';
import test from 'node:test';
import { migratePublisherSchema } from './publisher.js';

test('publisher migration keeps refunded compatible with its smallint model', async () => {
  const statements: string[] = [];
  const db = {
    query: async (sql: string) => {
      statements.push(sql);
      return [];
    },
  };

  await migratePublisherSchema(db as never);

  assert.ok(
    statements.some((sql) =>
      /ADD COLUMN IF NOT EXISTS refunded SMALLINT NOT NULL DEFAULT 0/u.test(
        sql,
      ),
    ),
  );
  assert.ok(
    statements.some(
      (sql) =>
        /ALTER COLUMN refunded DROP DEFAULT/u.test(sql) &&
        /ALTER COLUMN refunded TYPE SMALLINT/u.test(sql) &&
        /USING CASE WHEN refunded THEN 1 ELSE 0 END/u.test(sql) &&
        /ALTER COLUMN refunded SET DEFAULT 0/u.test(sql),
    ),
  );
  assert.ok(
    statements.some((sql) =>
      /SELECT gen_random_uuid\(\), t\.task_id, t\.account_id, 1, t\.last_update_timestamp, 0/u.test(
        sql,
      ),
    ),
  );
});
