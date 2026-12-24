# External coach proposal migration recovery

This runbook covers the two additive schema changes for owner-reviewed external-coach proposals. It documents recovery only; it does not authorize or perform production changes.

## Schema changes

- `20261222090000_external_coach_proposals` adds `external_coach_proposals`, owner and plan foreign keys, a per-owner idempotency constraint, and a pending-proposal lookup index.
- `20261223100000_external_coach_audit_actor` replaces the amendment actor check so it accepts both `user` and `external-coach`.

Neither migration deletes rows, tables, or columns. The second migration does drop and recreate one check constraint. There is no down migration. Removing the proposal table would delete review and audit history, and restoring the old check would reject any amendment written by the external-coach flow.

## Before a production release

1. Confirm the current production deployment is `READY` and record its commit as the application rollback target.
2. Confirm the application's database migration status against the production database using the existing Vercel deployment configuration. Keep connection strings out of logs and command transcripts.
3. Confirm the project's existing database backup or recovery point is available and within the required retention window. Do not create a new paid resource for this release.
4. Review the two migration files and confirm no unrelated pending migration is included.

Production builds run `prisma migrate deploy` from `vercel-build` before `next build`. Do not run a second manual migration command against production as part of the same release.

## Deployment verification

After the production build, check the Vercel build log for successful completion of both migrations and verify the deployment reaches `READY`. Use read-only checks to confirm:

- both migration names have a successful row in Prisma's `_prisma_migrations` table;
- `calendar_session_amendments_actor_kind_check` exists and allows `user` and `external-coach`;
- the proposal table and its expected indexes exist.

Do not inspect proposal contents for routine migration verification. Aggregate counts are sufficient when data checks are required.

## Application rollback

If the application build fails after migration succeeds, or the new application must be rolled back, keep the schema at its forward-migrated state and restore the previously `READY` Vercel deployment using the existing rollback procedure. The old application can ignore the additional proposal table; keeping the expanded actor constraint preserves amendment history. Confirm the previous deployment's read paths remain healthy before ending the incident.

Do not drop `external_coach_proposals`, delete its rows, or restore the narrower actor check as part of an application rollback.

## Migration failure or database recovery

If either migration reports failure, keep the current production deployment in service and do not blindly retry, edit `_prisma_migrations`, or mark a migration applied/rolled back. First compare the migration record with the actual table, indexes, and constraint state. If the schema is partial, use a reviewed forward-fix migration to reach the intended additive schema. Use Prisma's migration resolution commands only after a database operator verifies that the physical schema exactly matches the state being recorded.

Use point-in-time restore only for broader database corruption or data loss, after assessing the recovery point and writes that would be lost. Restore into the existing approved recovery path; do not create a new paid database. Preserve proposal and amendment audit records whenever possible. Any destructive data rollback requires a separate owner decision and a verified backup.
