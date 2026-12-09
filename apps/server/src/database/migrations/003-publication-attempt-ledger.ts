import { prefixMap } from '@/configs/utils.js';

import type { PostgreSql } from '@m170/sql';

const TASK = `${prefixMap.db}publish_task`;
const TASK_ATTEMPT = `${prefixMap.db}publish_task_attempt`;

/** Add the publisher attempt ledger and normalize its refunded 0/1 column. */
export async function migratePublicationAttemptLedger(db: PostgreSql) {
  await db.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS ${prefixMap.db}publish_task_attempt_number_idx
     ON ${TASK_ATTEMPT} (task_id, attempt_number)`,
  );
  await db.query(
    `ALTER TABLE ${TASK_ATTEMPT}
     ADD COLUMN IF NOT EXISTS refunded SMALLINT NOT NULL DEFAULT 0`,
  );
  await db.query(`DO $$ BEGIN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = '${prefixMap.db}publish_task_attempt'
        AND column_name = 'refunded'
        AND data_type = 'boolean'
    ) THEN
      ALTER TABLE ${TASK_ATTEMPT} ALTER COLUMN refunded DROP DEFAULT;
      ALTER TABLE ${TASK_ATTEMPT}
        ALTER COLUMN refunded TYPE SMALLINT
        USING CASE WHEN refunded THEN 1 ELSE 0 END;
      ALTER TABLE ${TASK_ATTEMPT} ALTER COLUMN refunded SET DEFAULT 0;
    END IF;
  END $$`);
  await db.query(
    `CREATE INDEX IF NOT EXISTS ${prefixMap.db}publish_task_attempt_account_idx
     ON ${TASK_ATTEMPT} (account_id, attempted_at)`,
  );
  await db.query(
    `INSERT INTO ${TASK_ATTEMPT}
       (attempt_id, task_id, account_id, attempt_number, attempted_at, refunded)
     SELECT gen_random_uuid(), t.task_id, t.account_id, 1, t.last_update_timestamp, 0
     FROM ${TASK} t
     WHERE t.account_id IS NOT NULL
       AND t.status IN ('success', 'reviewing', 'failed')
       AND NOT EXISTS (
         SELECT 1 FROM ${TASK_ATTEMPT} a WHERE a.task_id = t.task_id
       )`,
  );
}
