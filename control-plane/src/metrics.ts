import { Router } from "express";
import { backupsRepo, instancesRepo } from "./db.js";
import { getContainerStats, type ContainerStats } from "./docker.js";
import { WHARF_VERSION } from "./version.js";
import { offsiteEnabled } from "./s3.js";

/**
 * Prometheus exposition at GET /metrics. Auth: the WHARF_METRICS_TOKEN
 * bearer token if set (what a Prometheus scrape config would send), or any
 * superadmin/admin credential. Off for everyone else — per-instance names
 * and resource numbers are operational data, not public.
 */
const metricsToken = process.env.WHARF_METRICS_TOKEN;

function esc(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function labels(obj: Record<string, string>): string {
  return `{${Object.entries(obj)
    .map(([k, v]) => `${k}="${esc(v)}"`)
    .join(",")}}`;
}

export async function renderMetrics(): Promise<string> {
  const lines: string[] = [];
  const metric = (name: string, type: "gauge" | "counter", help: string) => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
  };

  metric("wharf_build_info", "gauge", "Wharf control plane version.");
  lines.push(`wharf_build_info${labels({ version: WHARF_VERSION })} 1`);

  const instances = instancesRepo.list();
  const byState = new Map<string, number>();
  for (const row of instances) {
    const key = `${row.engine}|${row.status}`;
    byState.set(key, (byState.get(key) ?? 0) + 1);
  }
  metric("wharf_instances", "gauge", "Database instances by engine and status.");
  for (const [key, count] of byState) {
    const [engine, status] = key.split("|");
    lines.push(`wharf_instances${labels({ engine, status })} ${count}`);
  }

  const running = instances.filter((r) => r.status === "running" && r.container_id);
  const stats = await Promise.all(
    running.map((r) => getContainerStats(r.container_id as string).catch((): ContainerStats | null => null))
  );

  metric("wharf_instance_up", "gauge", "1 when the instance's container is running and reporting stats.");
  metric("wharf_instance_cpu_percent", "gauge", "Container CPU usage, percent of one core.");
  metric("wharf_instance_memory_bytes", "gauge", "Container memory usage.");
  metric("wharf_instance_memory_limit_bytes", "gauge", "Container memory limit.");
  metric("wharf_instance_network_receive_bytes_total", "counter", "Bytes received.");
  metric("wharf_instance_network_transmit_bytes_total", "counter", "Bytes sent.");
  metric("wharf_instance_expires_timestamp_seconds", "gauge", "When an ephemeral instance will be deleted.");
  for (const row of instances) {
    const l = labels({ id: row.id, name: row.name, engine: row.engine });
    const idx = running.indexOf(row);
    const s = idx >= 0 ? stats[idx] : null;
    lines.push(`wharf_instance_up${l} ${s ? 1 : 0}`);
    if (s) {
      lines.push(`wharf_instance_cpu_percent${l} ${s.cpuPercent.toFixed(3)}`);
      lines.push(`wharf_instance_memory_bytes${l} ${s.memUsageBytes}`);
      lines.push(`wharf_instance_memory_limit_bytes${l} ${s.memLimitBytes}`);
      lines.push(`wharf_instance_network_receive_bytes_total${l} ${s.netRxBytes}`);
      lines.push(`wharf_instance_network_transmit_bytes_total${l} ${s.netTxBytes}`);
    }
    if (row.expires_at) lines.push(`wharf_instance_expires_timestamp_seconds${l} ${Math.floor(new Date(row.expires_at).getTime() / 1000)}`);
  }

  metric("wharf_backup_last_success_timestamp_seconds", "gauge", "Time of the newest backup per instance.");
  metric("wharf_backups", "gauge", "Backups kept per instance, by location.");
  for (const row of instances) {
    const backups = backupsRepo.listForInstance(row.id);
    if (backups.length === 0) continue;
    const l = { id: row.id, name: row.name, engine: row.engine };
    lines.push(`wharf_backup_last_success_timestamp_seconds${labels(l)} ${Math.floor(new Date(backups[0].created_at).getTime() / 1000)}`);
    const offsite = backups.filter((b) => b.remote_key).length;
    lines.push(`wharf_backups${labels({ ...l, location: "offsite" })} ${offsite}`);
    lines.push(`wharf_backups${labels({ ...l, location: "local_only" })} ${backups.length - offsite}`);
  }

  metric("wharf_offsite_backups_enabled", "gauge", "1 when S3-compatible offsite backups are configured.");
  lines.push(`wharf_offsite_backups_enabled ${offsiteEnabled() ? 1 : 0}`);

  return lines.join("\n") + "\n";
}

export const metricsRouter = Router();

metricsRouter.get("/metrics", async (req, res) => {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.header("authorization") ?? "")?.[1]?.trim();
  const allowed =
    (metricsToken && bearer === metricsToken) ||
    req.auth?.kind === "admin" ||
    (req.auth?.kind === "user" && req.auth.isSuperadmin);
  if (!allowed) {
    res.status(401).json({ error: "metrics need WHARF_METRICS_TOKEN (as a Bearer token) or a superadmin credential" });
    return;
  }
  res.type("text/plain; version=0.0.4").send(await renderMetrics());
});
