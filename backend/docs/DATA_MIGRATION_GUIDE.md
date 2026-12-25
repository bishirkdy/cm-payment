# Legacy MongoDB copy — source remains unchanged

The configured `test` database contains **real records**. Its 41 collections include one email-based user (`users`), one legacy scrypt account (`cm_v252_users`), and a versioned `cm_v252_vanilla_snapshots` document. The current browser-state snapshot has 50 top-level keys; its arrays include 31 profiles, 2 people, 251 books, 101 boxes, 13 bills, and 9 payments. These items are predominantly **inside the snapshot**, not the correspondingly named MongoDB collections. Both existing account types can authenticate in read-only source mode. The legacy scrypt account is preserved in the raw archive but **not yet activated in the migrated database**; the approved email account is mapped to the new `admin` role with its existing bcrypt hash.

While connected to the legacy `test` database, the backend allows **read-only email or legacy-username login and profile viewing**; authentication sessions are ephemeral and kept only in backend memory, never written to the source. Profile/payment writes are blocked with HTTP 409. Admin bootstrap remains prohibited. Do not set `backend/.env` to the new database until a verified copy exists.

## Commands and safety gates

From `backend/`, with the existing `MONGODB_URI` in `.env` pointing to the source:

```powershell
npm run migration:dry-run
```

This command reads collection documents and the latest snapshot, calculates SHA-256 fingerprints, validates users and profiles, and writes **counts and hashes only** to `docs/MIGRATION_DRY_RUN.json`. It does not create database records. Test fixtures and integration tests must use a separately started local MongoDB instance, never this source database.

`npm run migration:test:local` starts and stops its **own isolated native MongoDB process** on a random loopback port with synthetic records. It checks BSON archives, both email and scrypt-username login (including a real browser login), selected Parts 01–06 operations and production-mode index creation. It verifies no session or profile document was written to its synthetic legacy database, and never reads `.env` or contacts the real server. This is not real-data reconciliation or acceptance evidence.

Before the **explicit** `migration:execute` command:

1. Official MongoDB Database Tools 100.13.0 are installed at `C:\Program Files\MongoDB\Tools\100\bin\` (not currently on `PATH`). **Wait until all old-app writes have actually stopped**; then use `mongodump.exe` to back up the entire source database, including collection metadata and indexes, to a securely stored archive.
2. Restore the archive to an **isolated MongoDB instance**, check the restored counts and financial source snapshot, and retain the backup outside the project. Never restore it into `test` or `cm_centre_migrated` as a test.
3. Keep writes to the old application paused for the entire backup, copy, reconciliation and cutover. The owner has confirmed a pause is possible but **has not paused writes yet**; do not start the final backup or copy before that explicit confirmation.
4. Confirm the target database `cm_centre_migrated` on the same MongoDB server has no collections. The script refuses to overwrite a nonempty target.
5. Set `MIGRATION_BACKUP_FILE` to the **absolute** path of that verified archive, `MIGRATION_BACKUP_SHA256` to its real SHA-256 digest, `MIGRATION_RESTORE_VERIFIED=YES`, `MIGRATION_WRITES_PAUSED=YES`, and `MIGRATION_CONFIRM=COPY_test_TO_cm_centre_migrated` in the executing shell. Do not set these flags unless the steps actually happened.
6. Run `npm run migration:execute`, then `npm run migration:verify`. Both commands leave `test` unchanged. A failed partial target is retained for investigation; neither command deletes or retries it automatically.

The copy stores every original MongoDB document and the original JSON snapshot byte-for-byte in namespaced archival collections. It also creates a record per snapshot-array item and normalizes the approved email account, Profiles and selected Parts 02–06 records. The script compares every archived collection's count and document hash against the source and checks that the source did not change during copy. **Some financial records are retained but not yet available through migrated reports/screens**; full financial reconciliation and UI parity remain required before real use.

After verification, manually change only the **database name** in the application's `MONGODB_URI` from `test` to `cm_centre_migrated`, then restart the backend. Log in using the existing email and password. The old database remains available for recovery; no automatic deletion is provided.
