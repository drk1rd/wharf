# Configuration

Wharf is configured with environment variables on the control-plane container. In the Compose deployment, put them in the `.env` file next to `docker-compose.yml`. Every variable is optional.

The public host and the default TLS setting can also be changed at runtime from **Settings → Deployment**. An environment variable, when set, always wins.

## Access

| Variable | Default | |
|---|---|---|
| `WHARF_TOKEN` | unset | An admin credential for automation, sent as `x-wharf-token` or `Authorization: Bearer`. Sees and manages everything. The installer generates one. |
| `WHARF_COOKIE_SECURE` | `false` | Set `true` once the UI is served over HTTPS. |

People sign in with accounts. The first account becomes superadmin. Scripts and AI agents use [personal access tokens](/docs/security/#tokens).

## Network

| Variable | Default | |
|---|---|---|
| `WHARF_PUBLIC_HOST` | `localhost` | Host put in connection URLs. Also settable in Settings. |
| `WHARF_BIND_ADDRESS` | `0.0.0.0` | Where database ports are published. `127.0.0.1` keeps them on this machine only. |
| `WHARF_PORT_RANGE` | `20000-29999` | Host ports allocated to databases. Each database keeps one port for its lifetime. |
| `WHARF_DOCKER_NETWORK` | unset (`wharf` in Compose) | Docker network shared by the control plane and databases. When set, Wharf talks to databases by container name. |
| `WHARF_PROBE_HOST` | the public host | How the control plane reaches a database's published port when no shared network is set. |
| `PORT` | `8080` | Control-plane listen port. |

## Capacity

| Variable | Default | |
|---|---|---|
| `WHARF_MAX_INSTANCES` | `0` (no cap) | Total databases this Wharf will create. |
| `WHARF_MAX_TOTAL_CPU` | `0` | Combined CPU cores reserved across all databases, checked on create and on resize. |
| `WHARF_MAX_TOTAL_MEMORY_MB` | `0` | Combined memory reserved across all databases. |

## Backups

| Variable | Default | |
|---|---|---|
| `WHARF_DATA_DIR` | `/data` in the image | SQLite metadata and local backup files. |
| `WHARF_BACKUP_S3_BUCKET` | unset | Turns on offsite backups, together with the two keys below. |
| `WHARF_BACKUP_S3_ACCESS_KEY_ID` | unset | |
| `WHARF_BACKUP_S3_SECRET_ACCESS_KEY` | unset | |
| `WHARF_BACKUP_S3_ENDPOINT` | AWS for the region | e.g. `https://<account>.r2.cloudflarestorage.com` |
| `WHARF_BACKUP_S3_REGION` | `us-east-1` | `auto` for Cloudflare R2. |
| `WHARF_BACKUP_S3_PREFIX` | `wharf/` | Key prefix inside the bucket. |
| `WHARF_BACKUP_S3_FORCE_PATH_STYLE` | `false` | `true` for MinIO, RustFS and most self-hosted stores. |
| `WHARF_BACKUP_KEEP_LOCAL` | `true` | `false` keeps backups only in the bucket. |

See [Backups](/docs/backups/).

## AI

| Variable | Default | |
|---|---|---|
| `WHARF_MCP_ALLOW_WRITES` | `true` | `false` refuses `run_query` with `allow_writes` over MCP, even for full-access tokens. |
| `OPENROUTER_API_KEY` | unset | Turns on **Ask your data** in the UI. Each user picks a model. |

## Monitoring and alerts

| Variable | Default | |
|---|---|---|
| `WHARF_METRICS_TOKEN` | unset | Bearer token Prometheus sends to `GET /metrics`. Superadmins can always read it. |
| `WHARF_ALERT_WEBHOOK_URL` | unset | JSON POST on resource or slow-query alerts. |
| `WHARF_ALERT_CPU_THRESHOLD_PERCENT` | `90` | |
| `WHARF_ALERT_MEMORY_THRESHOLD_PERCENT` | `90` | |
| `WHARF_ALERT_SLOW_QUERY_MS` | `5000` | |
| `WHARF_ALERT_COOLDOWN_MINUTES` | `30` | Per database, per alert type. |

## Other

| Variable | Default | |
|---|---|---|
| `WHARF_SEED_SAMPLE_DATA` | `true` | A few sample rows in each new database, so the browser isn't empty. |
| `WHARF_SCHEDULER_INTERVAL_MS` | `60000` | How often backups, TTL expiry, alerts and reconciliation run. |
| `DOCKER_SOCKET` | `/var/run/docker.sock` | |
