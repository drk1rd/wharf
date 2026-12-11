# Backups and restore

Every engine can be backed up and restored, on demand or on a schedule, to this server's disk and optionally to any S3-compatible bucket.

## On demand

**Advanced → Backups & branching → Create backup now**, or:

```bash
wharf backup orders
curl -X POST -H "Authorization: Bearer $TOKEN" https://wharf.example.com/api/instances/<id>/backups
```

| Engine | How |
|---|---|
| PostgreSQL | `pg_dump` inside the container, restored with `psql` |
| MySQL | `mysqldump --no-tablespaces`, restored with `mysql` |
| MongoDB | `mongodump --archive`, restored with `mongorestore` |
| Redis | every key's `DUMP` plus its TTL, restored with `RESTORE ... REPLACE` |
| ClickHouse | each table's `SHOW CREATE` plus its rows as `JSONEachRow`, over the HTTP interface |

Backups are logical dumps, so they're portable: a Postgres backup restores into any Postgres of the same or newer major version, inside Wharf or not. **Download** in the backups table, or `GET /api/instances/:id/backups/:backupId/download`, gives you the file. Downloads are recorded in the Activity log.

## On a schedule

Set an interval (6 hours, 24 hours or 7 days) and how many to keep. The oldest are deleted, from disk and from the bucket, once a new one lands. The scheduler runs every minute. A database that's stopped or unreachable is skipped and tried again on the next tick.

## Offsite: S3, R2, B2, MinIO

Set a bucket and keys, and every backup is uploaded right after it's taken:

```bash
# Cloudflare R2
WHARF_BACKUP_S3_BUCKET=wharf-backups
WHARF_BACKUP_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
WHARF_BACKUP_S3_REGION=auto
WHARF_BACKUP_S3_ACCESS_KEY_ID=...
WHARF_BACKUP_S3_SECRET_ACCESS_KEY=...
```

| Store | Endpoint | Region | Path style |
|---|---|---|---|
| AWS S3 | (leave unset) | your bucket's region | `false` |
| Cloudflare R2 | `https://<account>.r2.cloudflarestorage.com` | `auto` | `false` |
| Backblaze B2 | `https://s3.<region>.backblazeb2.com` | e.g. `us-west-004` | `false` |
| MinIO, RustFS, Garage | your server's URL | `us-east-1` | `true` |

Objects are stored at `<prefix>backups/<database-id>/<backup-id>.<ext>`. The backups table marks each backup **offsite** or **this server**, and Prometheus gets `wharf_backups{location="offsite"|"local_only"}`. If an upload fails, the backup still succeeds locally, the failure is logged, and the backup stays marked local-only.

`WHARF_BACKUP_KEEP_LOCAL=false` deletes the local copy after a successful upload, so backups live only in the bucket. Restores and downloads fetch from the bucket transparently whenever the local file isn't there. That's also how you recover after losing the server's disk: restore a fresh Wharf's metadata volume, or download the dump from the bucket and load it with the engine's own tools.

Wharf signs requests with AWS Signature V4 itself, with no SDK. The signer is tested against AWS's published example, and the full upload, local loss and restore path is tested against a real S3 server in CI.

## Restore

**Restore** on a backup replays it into the same database. Logical restores add to what's there: for a clean restore, drop the tables first or restore into a fresh [branch](/docs/branching/) and compare.

## What this isn't (yet)

Point-in-time recovery from continuous WAL or binlog archiving isn't built. The smallest gap between restore points is your schedule interval. It's on the [roadmap](/docs/roadmap/).
