# API

Everything the UI and CLI do goes through this HTTP API. Base URL: `https://<your-wharf>/api` through the web container, or `http://<host>:8080/api` directly. Send a token as `Authorization: Bearer <token>` (or `x-wharf-token`). Bodies are JSON. Errors are `{"error": "..."}` with a 4xx or 5xx status.

```bash
export WHARF=https://wharf.example.com/api TOKEN=wpat_...
curl -H "Authorization: Bearer $TOKEN" $WHARF/instances
```

## Databases

| Method and path | Body / query | |
|---|---|---|
| `GET /engines` | | engines, versions, flavors, TLS support |
| `GET /instances` | | databases you can see |
| `POST /instances` | `engine`, `name?`, `version?`, `flavor?`, `tls?`, `ttlMinutes?` | returns at once with `status: "creating"`; poll until `running` |
| `GET /instances/:id` | | includes `connection.connectionString` |
| `DELETE /instances/:id` | | deletes container, volume and backups |
| `POST /instances/:id/stop` | | keeps data and port |
| `POST /instances/:id/start` | | waits until queryable |
| `PATCH /instances/:id/resize` | `cpu` (string, cores), `memoryMb` | live, no restart |
| `PATCH /instances/:id/ttl` | `ttlMinutes` or `null` | |
| `POST /instances/:id/branches` | `name?`, `ttlMinutes?` | returns when the branch holds the data |
| `GET /instances/:id/metrics` | | CPU, memory, network, block I/O |
| `GET /instances/:id/logs` | `tail` | text |
| `GET /instances/:id/insights` | | slowest queries |
| `GET /instances/:id/audit-log` | | |

## Data

| Method and path | Body / query | |
|---|---|---|
| `GET /instances/:id/browse/objects` | | tables or collections, with approximate row counts |
| `GET /instances/:id/browse/objects/:name/rows` | `limit`, `offset`, `schema?`, `filters?` | `filters` is JSON: `[{"column","op","value"}]`, op `= != > < >= <= contains` |
| `POST /instances/:id/browse/query` | `query`, `readOnly?` | read-only credentials always get the engine-enforced read-only path |
| `POST /instances/:id/browse/import` | `format` (`csv` or `json`), `target`, `data` | |
| `POST /instances/:id/ask` | `question`, `model?` | needs `OPENROUTER_API_KEY`; always read-only |

### Table REST API (Postgres, MySQL, ClickHouse)

Every table gets CRUD endpoints with no code. The table name is checked against the database's real tables.

| Method and path | |
|---|---|
| `GET /instances/:id/api/:table?limit=&offset=` | list rows |
| `GET /instances/:id/api/:table/:rowId?idColumn=id` | one row |
| `POST /instances/:id/api/:table` | insert (body is the row) |
| `PATCH /instances/:id/api/:table/:rowId?idColumn=id` | update (Postgres, MySQL) |
| `DELETE /instances/:id/api/:table/:rowId?idColumn=id` | delete (Postgres, MySQL) |

ClickHouse supports reads and inserts only. Its updates and deletes are asynchronous mutations, and returning before they apply would misstate what happened.

## Backups

| Method and path | Body | |
|---|---|---|
| `GET /instances/:id/backups` | | `id`, `size_bytes`, `created_at`, `offsite` |
| `POST /instances/:id/backups` | | back up now |
| `GET /instances/:id/backups/:backupId/download` | | the dump file |
| `POST /instances/:id/restore` | `backupId` | |
| `PATCH /instances/:id/backup-schedule` | `intervalHours` (or `null`), `retentionCount` | |

## Tokens

| Method and path | Body | |
|---|---|---|
| `GET /auth/tokens` | | your personal tokens |
| `POST /auth/tokens` | `name?`, `readOnly?` | the token is in the response, once |
| `DELETE /auth/tokens/:id` | | |
| `GET /instances/:id/tokens` | | instance tokens |
| `POST /instances/:id/tokens` | `scope` (`read` or `write`), `name?` | |
| `DELETE /instances/:id/tokens/:tokenId` | | |

## Accounts and deployment

`POST /auth/signup`, `POST /auth/login`, `POST /auth/logout`, `GET/PATCH /auth/me`. Superadmin only: `GET /users`, `PATCH /users/:id` (`isSuperadmin`), `DELETE /users/:id`, `GET/PATCH /deployment-settings`. Public: `GET /config`, `GET /tls/ca-certificate`.

## Outside /api

| Path | |
|---|---|
| `POST /mcp` | the [MCP server](/docs/mcp/) |
| `GET /metrics` | Prometheus; `WHARF_METRICS_TOKEN` or a superadmin |
| `GET /healthz` | `{"ok": true}` |
