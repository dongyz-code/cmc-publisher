import { prefixMap } from '@/configs/utils.js';

import type { PostgreSql } from '@m170/sql';

const TASK = `${prefixMap.db}publish_task`;

/** 只补复核时间列。不回填已有任务。 */
export async function migratePublicationReviewSchedule(db: PostgreSql) {
  await db.query(
    `ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS review_after TIMESTAMPTZ`,
  );
  await db.query(
    `ALTER TABLE ${TASK} ADD COLUMN IF NOT EXISTS review_claimed_at TIMESTAMPTZ`,
  );
}
