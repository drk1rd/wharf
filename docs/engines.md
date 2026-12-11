# Engines

Each engine is the official upstream image, orchestrated, never forked. A database is one container, one named volume (`wharf-<id>`) and one fixed host port.

| Engine | Versions | Flavors | TLS | Backup method | Insights from |
|---|---|---|---|---|---|
| PostgreSQL | 17 (default), 16, 15, 14 | Standard, pgvector, PostGIS, TimescaleDB | yes | `pg_dump` / `psql` | `pg_stat_statements` |
| MySQL | 8.4 (default), 8.0 | | yes | `mysqldump` / `mysql` | `performance_schema` |
| MongoDB | 7 (default), 6 | | yes | `mongodump` / `mongorestore` | |
| Redis | 7 (default), 6 | | | per-key `DUMP` / `RESTORE` | `SLOWLOG` |
| ClickHouse | 26.3 LTS (default), 25.8 LTS | | | schema + `JSONEachRow` over HTTP | `system.query_log` |

## Postgres flavors

A flavor is a different upstream image of the same Postgres major version, with extensions already installed and created in the `app` database.

| Flavor | Image | Created for you |
|---|---|---|
| Standard | `postgres:<v>-alpine` | `pg_stat_statements` |
| pgvector | `pgvector/pgvector:pg<v>` | `vector`, `pg_stat_statements` |
| PostGIS | `postgis/postgis:<v>-3.5-alpine` | `postgis`, `pg_stat_statements` |
| TimescaleDB | `timescale/timescaledb:latest-pg<v>` | `timescaledb`, `pg_stat_statements` |

```bash
wharf create postgres --flavor pgvector
```

`pg_stat_statements` is preloaded on every flavor. It powers **Insights** and costs next to nothing. Databases created before Wharf 0.2 don't preload it, and their Insights tab says so.

Branches keep their source's flavor.

## Connection URLs

| Engine | Format |
|---|---|
| PostgreSQL | `postgres://wharf:<password>@<host>:<port>/app` |
| MySQL | `mysql://wharf:<password>@<host>:<port>/app` |
| MongoDB | `mongodb://wharf:<password>@<host>:<port>/app?authSource=admin` |
| Redis | `redis://:<password>@<host>:<port>/0` |
| ClickHouse | `http://wharf:<password>@<host>:<port>/?database=app` (HTTP interface) |

With TLS on, Postgres URLs get `?sslmode=require`, and MySQL and MongoDB get their equivalents. The certificate is signed by a CA that this Wharf deployment creates for itself. Download the CA from Settings to verify fully (`sslmode=verify-full`).

The Connect panel also gives ready-to-paste snippets for each engine's common clients: Node.js, Python, Prisma or Mongoose where they apply.

## Ports

Each database gets one host port from `WHARF_PORT_RANGE` (default `20000-29999`) when it's created. The port is recorded and requested explicitly on every start, so a connection URL never changes: not on stop and start, not on a Docker or host restart. If something outside Wharf already holds a port, Wharf picks another before the database first starts.

## Resources

New databases start at 1 CPU and 512 MB (Redis: 0.5 CPU and 256 MB; ClickHouse: 1 GB). Change both live from **Advanced → Overview** or `PATCH /api/instances/:id/resize`. The change applies to the running container's cgroup with no restart. Totals across the host can be capped with `WHARF_MAX_TOTAL_CPU` and `WHARF_MAX_TOTAL_MEMORY_MB`.

Disk is the Docker volume, which grows as needed on the host's filesystem.

## Adding an engine

An engine is a manifest (`control-plane/src/manifests/<engine>.ts`: image, port, credentials, connection template, backup commands, TLS) plus a data-browser adapter (`control-plane/src/browser/<engine>.ts`). Adding one is a pull request that touches nothing else. See [CONTRIBUTING.md](https://github.com/drk1rd/wharf/blob/main/CONTRIBUTING.md).
