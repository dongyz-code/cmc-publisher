import { migratePublisherLegacySchema } from './001-publisher-legacy-schema.js';
import { migratePublicationReviewSchedule } from './002-publication-review-schedule.js';
import { migratePublicationAttemptLedger } from './003-publication-attempt-ledger.js';

import type { PostgreSql } from '@m170/sql';

/** Run database migrations in numeric order after shared table initialization. */
export async function migrateDatabase(db: PostgreSql) {
  await migratePublisherLegacySchema(db);
  await migratePublicationReviewSchedule(db);
  await migratePublicationAttemptLedger(db);
}
