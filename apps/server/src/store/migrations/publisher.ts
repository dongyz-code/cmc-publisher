import { prefixMap } from '@/configs/utils.js';

import type { PostgreSql } from '@m170/sql';

const ACCOUNT = `${prefixMap.db}publish_account`;
const TASK = `${prefixMap.db}publish_task`;
const TASK_ATTEMPT = `${prefixMap.db}publish_task_attempt`;

/** Apply publisher-owned schema upgrades after the shared table initializer. */
export async function migratePublisherSchema(db: PostgreSql) {
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS login_identity VARCHAR(255)`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS login_name TEXT`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS password TEXT`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS login_url TEXT`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS login_block VARCHAR(255)`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS quota_blocked_at TIMESTAMPTZ`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS daily_quota INTEGER`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS quota_remaining INTEGER`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS quota_day TEXT`,
  );
  await db.query(
    `ALTER TABLE ${ACCOUNT} ADD COLUMN IF NOT EXISTS browser_hold BOOLEAN NOT NULL DEFAULT FALSE`,
  );
  await db.query(
    `ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS review_after TIMESTAMPTZ`,
  );
  await db.query(
    `ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS review_claimed_at TIMESTAMPTZ`,
  );
  await db.query(
    `UPDATE ${TASK} SET review_after = COALESCE(last_update_timestamp, NOW()) + INTERVAL '2 hours'
     WHERE status = 'reviewing' AND review_after IS NULL`,
  );

  await db
    .query(`ALTER TABLE ${TASK} ALTER COLUMN account_id DROP NOT NULL`)
    .catch(() => {});
  await db
    .query(`ALTER TABLE ${TASK} ALTER COLUMN account_name DROP NOT NULL`)
    .catch(() => {});

  await db.query(`DO $$ BEGIN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = '${prefixMap.db}publish_task'
        AND column_name = 'original_content'
    ) THEN
      ALTER TABLE ${TASK} ALTER COLUMN original_content DROP NOT NULL;
    END IF;
  END $$`);
  await db.query(
    `ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS content_html TEXT`,
  );
  await db
    .query(
      `UPDATE ${TASK} SET content_html = original_content WHERE content_html IS NULL AND original_content IS NOT NULL`,
    )
    .catch(() => {});
  await db
    .query(`ALTER TABLE ${TASK} ALTER COLUMN content_html DROP NOT NULL`)
    .catch(() => {});

  await db.query(
    `ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS content_text TEXT`,
  );
  await db.query(`ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS subtitle TEXT`);
  await db.query(`ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS tags TEXT`);
  await db.query(`ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS summary TEXT`);
  await db.query(`ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS cover TEXT`);
  await db.query(`ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS file_path TEXT`);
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
  await db.query(
    `ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS queue_order INTEGER`,
  );
  await db.query(
    `UPDATE ${TASK} t SET queue_order = s.position FROM (SELECT task_id, ROW_NUMBER() OVER (ORDER BY queued_at, create_timestamp, task_id) AS position FROM ${TASK}) s WHERE t.task_id = s.task_id AND t.queue_order IS NULL`,
  );
}
