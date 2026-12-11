# Roadmap

What's next, roughly in order. Open an issue or a discussion to argue for something.

## Next

- **Point-in-time recovery for Postgres**: continuous WAL archiving to the offsite bucket and restore to any second.
- **Copy-on-write branches**: on ZFS or btrfs hosts, branch by snapshotting the volume instead of dump and restore, so large databases branch in seconds.
- **Single sign-on**: OpenID Connect sign-in with viewer, operator and admin roles.
- **Connection pooling**: an optional PgBouncer in front of Postgres.
- **TLS for Redis and ClickHouse**.

## Later

- **More engines**: Valkey, MariaDB, Elasticsearch or OpenSearch, Qdrant, Neo4j.
- **Adopt existing containers**: bring databases started by Compose, Coolify or Dokploy under Wharf's browser and backups without moving them.
- **Saved queries and charts** from the query editor.
- **Read replicas** for Postgres and MySQL.
- **Multiple hosts**: one control plane placing databases across several Docker hosts.

## Shipped in 0.2

- MCP server for AI agents, read-only by default
- Personal access tokens, with read-only tokens enforced by each engine
- Offsite backups to S3, R2, B2 and MinIO; backup download
- Throwaway databases with a TTL; TTL on branches
- Postgres 17 with pgvector, PostGIS and TimescaleDB flavors
- Query insights for Postgres, MySQL, ClickHouse and Redis
- Prometheus metrics
- Fixed ports that survive restarts; stop and start; private Docker network; bind address
- CLI 0.2 on npm (`wharfdb`) and a one-line installer
- arm64 images
