# Operations

## Prometheus

`GET /metrics` serves the Prometheus text format. Give Prometheus a bearer token:

```bash
WHARF_METRICS_TOKEN=$(openssl rand -hex 32)
```

```yaml
scrape_configs:
  - job_name: wharf
    scheme: https
    authorization: { credentials: "<WHARF_METRICS_TOKEN>" }
    static_configs: [{ targets: ["wharf.example.com"] }]
```

| Metric | Labels |
|---|---|
| `wharf_build_info` | `version` |
| `wharf_instances` | `engine`, `status` |
| `wharf_instance_up` | `id`, `name`, `engine` |
| `wharf_instance_cpu_percent` | as above |
| `wharf_instance_memory_bytes`, `wharf_instance_memory_limit_bytes` | |
| `wharf_instance_network_receive_bytes_total`, `..._transmit_bytes_total` | |
| `wharf_instance_expires_timestamp_seconds` | databases with a TTL |
| `wharf_backup_last_success_timestamp_seconds` | |
| `wharf_backups` | `location` = `offsite` or `local_only` |
| `wharf_offsite_backups_enabled` | |

Two alerts worth having:

```yaml
- alert: WharfDatabaseDown
  expr: wharf_instance_up == 0
  for: 5m
- alert: WharfBackupStale
  expr: time() - wharf_backup_last_success_timestamp_seconds > 2 * 86400
```

## Webhook alerts

Without Prometheus, set `WHARF_ALERT_WEBHOOK_URL` and Wharf POSTs JSON when a database crosses the CPU or memory threshold (default 90%), or a query from the editor runs longer than `WHARF_ALERT_SLOW_QUERY_MS`. Each database and alert type has a cooldown (default 30 minutes). Slack-compatible incoming webhooks work as-is.

## Insights

**Advanced → Insights** (or `wharf insights <db>`, or the `query_insights` MCP tool) ranks the queries a database has spent the most time on, from what the engine already tracks:

| Engine | Source |
|---|---|
| PostgreSQL | `pg_stat_statements`, this database only |
| MySQL | `performance_schema.events_statements_summary_by_digest` |
| ClickHouse | `system.query_log`, last 24 hours |
| Redis | `SLOWLOG` |

Nothing extra is installed or proxied.

## Logs and metrics per database

**Advanced → Overview** shows live CPU, memory, network and disk I/O, and **Logs** shows the last 300 lines from the engine. Both come straight from Docker.

## Reconciliation

On start and every scheduler tick, Wharf compares its records with Docker. A container stopped outside Wharf is marked stopped. A missing container is marked as an error, so its URL isn't shown as working. Ports are corrected if they ever differ from what Docker reports.

## Capacity planning

Each database reserves its CPU and memory limit. `WHARF_MAX_INSTANCES`, `WHARF_MAX_TOTAL_CPU` and `WHARF_MAX_TOTAL_MEMORY_MB` stop a shared host from being overcommitted on create and on resize. The limits are cgroup ceilings, not reservations: idle databases use little.

## Backing up Wharf itself

Wharf's own state is one SQLite file in the `wharf-control-plane-data` volume, plus local backups beside it. Copy the volume, or enable offsite backups so the data that matters is off the machine.
