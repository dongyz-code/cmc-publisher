import dayjs from 'dayjs';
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
  const pending = await db.query<{
    task_id: string;
    last_update_timestamp: Date | string | null;
  }>(
    `SELECT task_id, last_update_timestamp FROM ${TASK}
     WHERE status = 'reviewing' AND review_after IS NULL`,
  );
  for (const row of pending) {
    let from = new Date();
    if (row.last_update_timestamp) {
      from = new Date(row.last_update_timestamp);
    }
    await db.query(
      `UPDATE ${TASK} SET review_after = ?
       WHERE task_id = ? AND review_after IS NULL`,
      [dayjs(from).add(2, 'hour').toDate(), row.task_id],
    );
  }
}
