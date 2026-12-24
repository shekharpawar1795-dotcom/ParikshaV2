# Database and operations

## Day-to-day controls

**Admin → Reports** is available to the designated administrator.

- **Exams** shows active, overdue and completed attempts. The grading button handles up to 25 expired attempts per click. This also happens on student access. The table compares scores within the same paper and release. **Analyse** shows how many students got each question right, partially right, wrong or skipped it. This breakdown uses the latest 25 completed attempts including retakes. The aggregate table covers all completions in the latest 100 paper groups.
- **Payments** shows order history in pages of 25, the most recent provider events and refund records, and sales by series. The value of revoked orders is their full face value. Use Razorpay for net settlements, fees, precise refund amounts and taxes.
- **Database** shows database allocation, query traffic, write batches, slow calls and paper cache use. The activity counters reset on server restart and are per instance. Returned rows and direct changes differ from Turso billable reads and writes, which can include scanned rows, indexes and triggers. Use the Turso dashboard for billing limits. Fetching a report runs aggregate queries, so avoid continuous polling while a test is live.
- **Activity** shows the latest 30 publication, draft, migration, template and reconciliation actions. Payment events have their own ledger.

## How the data fits together

| Records | Purpose |
| --- | --- |
| accounts, sessions | Verified identity, password keys and expiring hashed sessions |
| test_series, series_revisions, tests, releases | Current release, historical settings, stable test identities and links to immutable papers |
| questions, question_versions, question_media, media | Reusable bilingual content, revisions and deduplicated images |
| test_questions, published_tests | Ordered references, local scoring overrides and frozen public content plus separate solution data |
| exam_attempts, attempt_answers, results | Server deadline, one active attempt per student and paper, revision-checked answers and one result |
| checkout_orders, payments, purchases, refunds, payment_events | Reservation, captured payment, current entitlement, refund evidence and replay handling |
| templates, audit_logs, schema_migrations | Excel mappings, administrator history and migration state |

The admin list loads summaries. Opening an editor loads one paper and selecting another loads it on demand. The search API returns 25 revision labels per page. Searching a substring can scan the bank. Sharing a question reuses its content, with marks resolved from the destination paper. Editing creates a new revision and keeps existing references valid. The version hash covers its ordered assignments and scoring settings. A new release links unchanged paper snapshots. Changing default scoring can require rebuilding several snapshots.

The editor validates and stages each paper before the final, atomic release. A conflicting editor receives a refresh error. Abandoned uploads, staged content and old versions can take space. Keep them until a reference audit across historical attempts, releases and drafts. The system does not automatically delete these items.

Active responses exclude answer keys, explanations and marking tolerances. A short queue combines up to 32 exam requests or approximately 600 KB of statements, normally waiting up to 5 ms to collect work. Every write is checked against the student's own attempt. Confirmation follows the database commit. Retrying an identical save can recover a lost acknowledgement. Conflicting revisions require refreshing the attempt. The browser clock never writes to the database. Expiry is enforced server-side. Answers that have not reached the server by expiry may be lost.

## Payment incidents

The database reserves one open checkout per student and series before contacting Razorpay. Retries reuse the pending order. The checkout confirms changed price or validity if the saved terms differ. No database transaction is held during a provider call. Verified captures grant access once. The checkout amount uses integer paise. A verified refund including a partial one revokes the associated grant for future starts. It does not erase prior results or invalidate an existing attempt. Refund events can precede capture so the refund ledger accepts unmatched provider payment IDs.

1. If the student reports a payment without access, find the receipt in **Payments** and use **Reconcile**. This checks the provider without charging again. If an order creation response was lost, the lookup requires a unique matching receipt, amount and currency. Check results directly in the payment dashboard if reconciliation fails.
2. Release only an unlinked reservation older than 15 minutes after confirming that no matching provider order or payment exists. Never advise a second payment until the original is accounted for.
3. A capture flagged as duplicate requires manual review in Razorpay. This application records refunds and does not initiate transfers or issue refunds. Verify live webhook delivery separately, including retries and out-of-order notifications.
4. Test mode and live mode must have separate databases, API keys, callback URLs and webhook secrets. Use a verified sender and a protected administrator email.

## Backup, restore and upgrades

Run the commands from a private workstation with the project dependencies installed. Keep backups off the ephemeral application container. Use encrypted storage, restrictive permissions and independent retention. Store the checksum separately for independent verification. The files include user, payment and session data. Never attach them to public links. A practical starting schedule is daily backups plus a backup before each migration and a periodic restore drill. No external scheduler is configured.

For a new empty database, startup prepares the schema. For an existing v1 installation, stop writes, drain traffic, and pause the old deployment before migrating. Record pending payments for reconciliation. Ensure no second migration runs concurrently. Configure the database URL and token in the private environment. The hosted backup path uses a libSQL embedded replica sync and requires a compatible endpoint and token. Confirm the replica contains current data before proceeding. If sync is unavailable, use the provider's supported database export and recovery process before upgrading.

```sh
npm run backup -- backups/manual.db
npm run restore -- backups/manual.db backups/drill.db
npm run migrate -- backups/pre-upgrade.db
```

For the local demo use `npm run backup -- --local backups/local.db` and `npm run migrate -- --local backups/pre-upgrade-local.db`. Set DEMO_FILE to target an alternate file. Use a new output filename each time. The local demo can auto-upgrade its own demo file on startup. Production refuses to auto-upgrade the old schema.

The migration command first saves and verifies its own backup. Restore checks the SHA-256 sidecar, refuses to overwrite a destination, and checks integrity and relationships in the resulting local file. For a hosted recovery, import the verified file into a separate compatible database using the provider's import process, verify records, rotate credentials, invalidate restored sessions and outstanding reset links, and switch the deployment only after validation. Reconcile provider events after the backup point. Restoring a pre-upgrade copy with the old application is safe only when no newer writes would be lost. Otherwise reconcile first. A local restore does not replace the production database.

Existing v1 series revisions are processed in sequence. Old tables remain for comparison. Historical results use the original deadline as their submission timestamp when the old application recorded no submission time. Imported paid access is lifetime, with unknown dates displayed as a dash. Legacy orders without payment IDs are preserved as cancelled because the old record alone cannot establish whether they were paid. Check them against the payment provider. Restart an interrupted migration only while the old app stays offline. Verify student and order counts, several saved and completed attempts, media, templates and purchase rights before reopening.

Useful integrity checks after the upgrade include the following.

```sql
PRAGMA integrity_check;
PRAGMA foreign_key_check;
SELECT count(*) FROM exam_attempts;
SELECT count(*) FROM results;
SELECT count(*) FROM purchases;
SELECT status, count(*) FROM checkout_orders GROUP BY status;
SELECT count(*) FROM exam_attempts a LEFT JOIN attempt_answers b ON b.id=a.id WHERE b.id IS NULL;
```

The last query should return zero. Compare counts with the pre-upgrade export, allowing for one entitlement per student and series, and keep the backup until those checks pass.
