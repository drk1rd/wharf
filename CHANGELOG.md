# Changelog

## 0.2.0

### Added
- **MCP server** at `/mcp`: list, describe, query, insights, metrics, logs, backups, create, branch and delete databases from Claude Code, Cursor or any MCP client. Read-only by default.
- **Personal access tokens** (`wpat_`), optionally read-only, accepted as `Authorization: Bearer` or `x-wharf-token`.
- **Offsite backups** to any S3-compatible store (S3, Cloudflare R2, Backblaze B2, MinIO), restore from the bucket, and backup download.
- **Throwaway databases**: a TTL on create or on branches, extend or clear it later; expired databases are deleted automatically.
- **Postgres 17**, and **pgvector, PostGIS and TimescaleDB** flavors. `pg_stat_statements` preloaded.
- **Insights**: slowest queries for Postgres, MySQL, ClickHouse and Redis.
- **Prometheus metrics** at `/metrics`.
- **Stop and start** databases.
- **CLI 0.2**, published as `wharfdb`: names or ids everywhere, `--ttl`, `--flavor`, `--env`, `branch`, `query`, `env`, `open`, `insights`, `token`, `mcp`, `--json`.
- **One-line installer**, `curl -fsSL https://wharf.drk1rd.com/install.sh | sh`.
- `linux/arm64` images.
- Documentation, guides and comparisons at wharf.drk1rd.com.

### Changed
- **Redesigned console**: top bar and side navigation, a databases table with endpoints, a create dialog, and one tab bar per database.
- Every database keeps a **fixed host port** (`WHARF_PORT_RANGE`) instead of a Docker-assigned one that could change on restart. Wharf reconciles stored state with Docker at startup and every minute.
- `WHARF_BIND_ADDRESS` and a private `wharf` Docker network, so databases can stay off the public interface.
- Defaults: MySQL 8.4 LTS, MongoDB 8, ClickHouse 26.3 LTS (pinned instead of `latest`).
- Read-scoped instance tokens can run queries, read-only.
- Webhook alerts include a Slack-compatible `text` field.

### Fixed
- **Security:** Ask your data only checked that generated SQL started with `SELECT`, so `SELECT 1; DROP TABLE ...` would run. Every engine now enforces read-only execution itself.
- The backups API no longer exposes server file paths.
- The control plane could abort on Node 24 (better-sqlite3 12).
- nginx cut off branch, restore and MCP create requests after 60 seconds.

## 0.1.2

First published images on GHCR.
