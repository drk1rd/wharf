---
title: Offsite database backups to Cloudflare R2
h1: Offsite backups to Cloudflare R2
description: Send every Wharf backup of Postgres, MySQL, MongoDB, Redis and ClickHouse to a Cloudflare R2 bucket, with no egress fees, and restore from the bucket after losing the server.
order: 3
---

A backup on the same disk as the database doesn't survive the disk. R2 is a good offsite target: S3-compatible, cheap per GB, and free to download from, which matters when you need a restore quickly.

## 1. Create the bucket and a token

In the Cloudflare dashboard: **R2 → Create bucket** (e.g. `wharf-backups`), then **Manage R2 API tokens → Create API token** with **Object Read & Write** on that bucket only. Note the access key ID, the secret, and your account's S3 endpoint, `https://<account-id>.r2.cloudflarestorage.com`.

## 2. Point Wharf at it

In `~/wharf/.env`:

```bash
WHARF_BACKUP_S3_BUCKET=wharf-backups
WHARF_BACKUP_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
WHARF_BACKUP_S3_REGION=auto
WHARF_BACKUP_S3_ACCESS_KEY_ID=...
WHARF_BACKUP_S3_SECRET_ACCESS_KEY=...
```

```bash
cd ~/wharf && docker compose up -d
```

## 3. Check it

Take a backup of any database (**Create backup now**, or `wharf backup <db>`). The backups table should show it as **offsite**, and the object appears in the bucket under `wharf/backups/<database-id>/`. If it says **this server**, the upload failed: `docker compose logs control-plane` shows why (usually the endpoint or a key).

Then schedule it: **Every 24 hours, keep last 14**. Pruning deletes old backups from the bucket as well as from disk.

## 4. Optional: offsite only

`WHARF_BACKUP_KEEP_LOCAL=false` removes the local copy after each upload. Restores and downloads then come from R2 automatically.

## 5. Restoring after losing the server

Every object is a plain logical dump (`.sql` for Postgres and MySQL, a `mongodump` archive, or JSON for Redis and ClickHouse). Download it from R2 and load it with the engine's tools, into Wharf or anywhere else:

```bash
psql "$DATABASE_URL" < 3f1c....sql
```

Add an R2 lifecycle rule to expire objects after, say, 90 days as a backstop to Wharf's own retention, and a Prometheus alert on `wharf_backups{location="local_only"} > 0` to catch failed uploads.
