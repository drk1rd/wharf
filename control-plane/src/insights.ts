import type { InstanceRow } from "./db.js";
import { getManifest } from "./manifests/registry.js";
import { getBrowserAdapter } from "./browser/registry.js";
import { internalConnectionString } from "./instances.js";

export interface QueryInsight {
  query: string;
  calls: number;
  totalMs: number;
  meanMs: number;
  rows: number | null;
}

export interface InsightsResult {
  supported: boolean;
  source: string;
  /** Why insights aren't available, when supported is false. */
  reason?: string;
  queries: QueryInsight[];
}

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

/**
 * The most expensive queries an instance has run, from whatever the engine
 * itself already tracks — pg_stat_statements, MySQL's performance_schema,
 * ClickHouse's query_log, Redis's SLOWLOG. Nothing extra is installed or
 * proxied: if the engine doesn't record it, Wharf says so rather than guessing.
 */
export async function getQueryInsights(row: InstanceRow): Promise<InsightsResult> {
  const manifest = getManifest(row.engine);
  const connectionString = internalConnectionString(row);
  if (!manifest || !connectionString) return { supported: false, source: "", reason: "instance has no connection info yet", queries: [] };
  const adapter = getBrowserAdapter(manifest.browserAdapter);

  try {
    switch (manifest.browserAdapter) {
      case "postgres": {
        const res = await adapter.runQuery(
          connectionString,
          `SELECT query, calls, round(total_exec_time::numeric, 2) AS total_ms, round(mean_exec_time::numeric, 2) AS mean_ms, rows
             FROM pg_stat_statements
            WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
              AND query NOT ILIKE '%pg_stat_statements%'
              -- Catalog reads come from the data browser and schema tools,
              -- not the app; they'd only crowd out the queries that matter.
              AND query !~* '\\m(pg_catalog|information_schema|pg_class|pg_namespace|pg_proc|pg_attribute|pg_attrdef|pg_type|pg_description|pg_depend|pg_extension|pg_constraint|pg_index|pg_settings|pg_database|pg_roles|pg_init_privs)\\M'
            ORDER BY total_exec_time DESC LIMIT 25`
        );
        return {
          supported: true,
          source: "pg_stat_statements",
          queries: (res.rows as Record<string, unknown>[]).map((r) => ({
            query: String(r.query),
            calls: num(r.calls),
            totalMs: num(r.total_ms),
            meanMs: num(r.mean_ms),
            rows: num(r.rows),
          })),
        };
      }
      case "mysql": {
        // performance_schema isn't readable by the app user. Wharf's MySQL
        // manifest gives root the same password and only uses it internally
        // (backups already run as root), never handing it to users.
        const asRoot = connectionString.replace(/^mysql:\/\/[^:@/]+:/, "mysql://root:");
        const res = await adapter.runQuery(
          asRoot,
          `SELECT DIGEST_TEXT AS query, COUNT_STAR AS calls, ROUND(SUM_TIMER_WAIT / 1e9, 2) AS total_ms,
                  ROUND(AVG_TIMER_WAIT / 1e9, 2) AS mean_ms, SUM_ROWS_SENT AS rows_sent
             FROM performance_schema.events_statements_summary_by_digest
            WHERE SCHEMA_NAME = DATABASE() AND DIGEST_TEXT IS NOT NULL
            ORDER BY SUM_TIMER_WAIT DESC LIMIT 25`
        );
        return {
          supported: true,
          source: "performance_schema",
          queries: (res.rows as Record<string, unknown>[]).map((r) => ({
            query: String(r.query),
            calls: num(r.calls),
            totalMs: num(r.total_ms),
            meanMs: num(r.mean_ms),
            rows: num(r.rows_sent),
          })),
        };
      }
      case "clickhouse": {
        const res = await adapter.runQuery(
          connectionString,
          `SELECT normalizeQuery(query) AS q, count() AS calls, round(sum(query_duration_ms), 2) AS total_ms,
                  round(avg(query_duration_ms), 2) AS mean_ms, sum(result_rows) AS result_rows
             FROM system.query_log
            WHERE type = 'QueryFinish' AND current_database = currentDatabase() AND event_time > now() - INTERVAL 1 DAY
            GROUP BY q ORDER BY total_ms DESC LIMIT 25`
        );
        return {
          supported: true,
          source: "system.query_log (last 24h)",
          queries: (res.rows as Record<string, unknown>[]).map((r) => ({
            query: String(r.q),
            calls: num(r.calls),
            totalMs: num(r.total_ms),
            meanMs: num(r.mean_ms),
            rows: num(r.result_rows),
          })),
        };
      }
      case "redis": {
        const res = await adapter.runQuery(connectionString, "SLOWLOG GET 25");
        return {
          supported: true,
          source: "SLOWLOG",
          queries: (res.rows as unknown[]).map((entry) => {
            const e = entry as unknown[];
            const micros = num(e[2]);
            const args = Array.isArray(e[3]) ? (e[3] as unknown[]).map(String).join(" ") : "";
            return { query: args, calls: 1, totalMs: micros / 1000, meanMs: micros / 1000, rows: null };
          }),
        };
      }
      default:
        return { supported: false, source: "", reason: `query insights aren't available for ${manifest.displayName} yet`, queries: [] };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const reason = /pg_stat_statements/.test(message)
      ? "pg_stat_statements isn't enabled on this instance (instances created before Wharf 0.2 don't preload it)"
      : message;
    return { supported: false, source: "", reason, queries: [] };
  }
}
