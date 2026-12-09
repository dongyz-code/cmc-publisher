import { prefixMap } from '@/configs/utils.js';

import type { PostgreSql } from '@m170/sql';

const TASK = `${prefixMap.db}publish_task`;

/** Add due-time and claim fields for deferred read-only publication reviews. */
export async function migratePublicationReviewSchedule(db: PostgreSql) {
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
}
