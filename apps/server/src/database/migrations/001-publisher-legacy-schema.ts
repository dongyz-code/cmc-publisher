import { prefixMap } from '@/configs/utils.js';

import type { PostgreSql } from '@m170/sql';

const ACCOUNT = `${prefixMap.db}publish_account`;
const TASK = `${prefixMap.db}publish_task`;

/** Compatibility changes for publisher tables created before the current schema. */
export async function migratePublisherLegacySchema(db: PostgreSql) {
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
    `ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS queue_order INTEGER`,
  );
  await db.query(
    `UPDATE ${TASK} t SET queue_order = s.position FROM (SELECT task_id, ROW_NUMBER() OVER (ORDER BY queued_at, create_timestamp, task_id) AS position FROM ${TASK}) s WHERE t.task_id = s.task_id AND t.queue_order IS NULL`,
  );
}
