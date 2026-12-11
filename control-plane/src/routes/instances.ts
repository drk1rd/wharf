import { Router, type Response } from "express";
import { instancesRepo, type InstanceRow } from "../db.js";
import { listManifests } from "../manifests/registry.js";
import {
  connectionInfo,
  createBranch,
  createInstance,
  deleteInstance,
  requireOwnedInstance,
  requireRunningInstance,
  resizeInstance,
  setInstanceTtl,
  startInstance,
  stopInstance,
} from "../instances.js";
import { caCertificatePem } from "../tls.js";
import { getContainerLogs, getContainerStats } from "../docker.js";
import { backupSupported, createBackup, getBackupSchedule, listBackups, readBackup, restoreBackup, setBackupSchedule } from "../backups.js";
import { listApiTokens, mintApiToken, ownerIdFor, requireWriteAccess, revokeApiToken } from "../auth.js";
import { listAuditLog, recordAudit } from "../audit.js";
import { getQueryInsights } from "../insights.js";

export const instancesRouter = Router();

/** Every route below catches its own errors locally rather than falling through to app.ts's global handler — so this is the only place an unexpected (5xx) failure gets logged server-side. Without it, a bug here is invisible outside of the JSON body the client happens to print. */
function respondError(res: Response, err: unknown): void {
  const status = (err as Error & { status?: number }).status ?? 500;
  if (status >= 500) {
    // eslint-disable-next-line no-console
    console.error(err);
  }
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

export function publicInstance(row: ReturnType<typeof instancesRepo.get>) {
  if (!row) return null;
  const conn = connectionInfo(row);
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    engine: row.engine,
    version: row.version,
    status: row.status,
    createdAt: row.created_at,
    error: row.error,
    resources: { cpu: row.cpu, memoryMb: row.memory_mb, diskGb: row.disk_gb },
    connection: conn,
    tlsEnabled: Boolean(row.tls_enabled),
    flavor: row.flavor ?? null,
    expiresAt: row.expires_at ?? null,
    parentId: row.parent_id ?? null,
    backupSupported: backupSupported(row.engine),
    backupSchedule: toPublicSchedule(getBackupSchedule(row.id)),
  };
}

/** Never exposes the server-side file path — only what a client needs. */
function publicBackup(b: { id: string; instance_id: string; size_bytes: number; created_at: string; remote_key?: string | null }) {
  return { id: b.id, instance_id: b.instance_id, size_bytes: b.size_bytes, created_at: b.created_at, offsite: Boolean(b.remote_key) };
}

function toPublicSchedule(schedule: ReturnType<typeof getBackupSchedule>) {
  if (!schedule) return null;
  return { intervalHours: schedule.interval_hours, retentionCount: schedule.retention_count, lastRunAt: schedule.last_run_at };
}

instancesRouter.get("/engines", (_req, res) => {
  res.json(
    listManifests().map((m) => ({
      id: m.id,
      displayName: m.displayName,
      versions: m.versions,
      defaultVersion: m.defaultVersion,
      tlsSupported: Boolean(m.tls),
      flavors: (m.flavors ?? []).map((f) => ({ id: f.id, label: f.label, description: f.description })),
    }))
  );
});

// The CA's public certificate — safe to expose unauthenticated (it's not a
// secret; it's what a deployer or client imports to trust self-signed
// instance certs). The CA's private key never leaves tls.ts.
instancesRouter.get("/tls/ca-certificate", (_req, res) => {
  res.type("text/plain").send(caCertificatePem());
});

instancesRouter.get("/instances", (req, res) => {
  const auth = req.auth!;
  // A scoped token only ever sees the one instance it's bound to — never
  // the full list a "list all" call would otherwise return. A superadmin
  // sees every instance, same as the WHARF_TOKEN admin credential.
  const rows: InstanceRow[] =
    auth.kind === "user"
      ? auth.isSuperadmin
        ? instancesRepo.list()
        : instancesRepo.listForOwner(auth.userId)
      : auth.kind === "scoped"
        ? [instancesRepo.get(auth.instanceId)].filter((r): r is InstanceRow => Boolean(r))
        : instancesRepo.list();
  res.json(rows.map(publicInstance));
});

instancesRouter.post("/instances", async (req, res) => {
  if (req.auth!.kind === "scoped") {
    res.status(403).json({ error: "a scoped token can't create new instances — it's bound to the one it was minted for" });
    return;
  }
  const { name, engine, version, tls, flavor, ttlMinutes } = req.body ?? {};
  if (typeof engine !== "string") {
    res.status(400).json({ error: "engine is required" });
    return;
  }
  if (tls !== undefined && typeof tls !== "boolean") {
    res.status(400).json({ error: "tls must be a boolean" });
    return;
  }
  if (flavor !== undefined && typeof flavor !== "string") {
    res.status(400).json({ error: "flavor must be a string" });
    return;
  }
  if (ttlMinutes !== undefined && ttlMinutes !== null && typeof ttlMinutes !== "number") {
    res.status(400).json({ error: "ttlMinutes must be a number" });
    return;
  }
  try {
    const row = await createInstance(
      typeof name === "string" && name.trim() ? name.trim() : `${engine}-${Date.now()}`,
      engine,
      ownerIdFor(req.auth!),
      version,
      { tls, flavor, ttlMinutes: ttlMinutes ?? undefined }
    );
    recordAudit(row.id, req.auth!, "create", `${row.engine} ${row.version}${row.flavor ? ` ${row.flavor}` : ""}${row.expires_at ? ` ttl=${ttlMinutes}m` : ""}`);
    res.status(201).json(publicInstance(row));
  } catch (err) {
    const status = (err as Error & { status?: number }).status ?? 400;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

instancesRouter.get("/instances/:id", (req, res) => {
  try {
    const row = requireOwnedInstance(req.params.id, req.auth!);
    res.json(publicInstance(row));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.delete("/instances/:id", async (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    await deleteInstance(req.params.id, req.auth!);
    // Recorded after, not before: deleteInstance() itself still validates
    // ownership and does the real work, so a request that never actually
    // deletes anything (bad id, no access) must never leave a "delete"
    // entry behind. audit_log has no FK on instance_id specifically so this
    // still works once the instance row is already gone.
    recordAudit(req.params.id, req.auth!, "delete");
    res.status(204).end();
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.patch("/instances/:id/resize", async (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    const { cpu, memoryMb } = req.body ?? {};
    if (cpu !== undefined && typeof cpu !== "string") {
      res.status(400).json({ error: "cpu must be a string like \"1\" or \"0.5\"" });
      return;
    }
    if (memoryMb !== undefined && typeof memoryMb !== "number") {
      res.status(400).json({ error: "memoryMb must be a number" });
      return;
    }
    const row = await resizeInstance(req.params.id, req.auth!, { cpu, memoryMb });
    recordAudit(req.params.id, req.auth!, "resize", `cpu=${cpu ?? "-"} memoryMb=${memoryMb ?? "-"}`);
    res.json(publicInstance(row));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.post("/instances/:id/branches", async (req, res) => {
  try {
    if (req.auth!.kind === "scoped") {
      res.status(403).json({ error: "a scoped token can't create branches — it's bound to a single existing instance" });
      return;
    }
    const { name, ttlMinutes } = req.body ?? {};
    const branch = await createBranch(req.params.id, req.auth!, typeof name === "string" ? name : undefined, {
      ttlMinutes: typeof ttlMinutes === "number" ? ttlMinutes : undefined,
    });
    recordAudit(req.params.id, req.auth!, "branch.create", `${branch.id} (${branch.name})`);
    res.status(201).json(publicInstance(branch));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.post("/instances/:id/stop", async (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    const row = await stopInstance(req.params.id, req.auth!);
    recordAudit(req.params.id, req.auth!, "stop");
    res.json(publicInstance(row));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.post("/instances/:id/start", async (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    const row = await startInstance(req.params.id, req.auth!);
    recordAudit(req.params.id, req.auth!, "start");
    res.json(publicInstance(row));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.patch("/instances/:id/ttl", (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    const { ttlMinutes } = req.body ?? {};
    if (ttlMinutes !== null && typeof ttlMinutes !== "number") {
      res.status(400).json({ error: "ttlMinutes must be a number, or null to keep the instance forever" });
      return;
    }
    const row = setInstanceTtl(req.params.id, req.auth!, ttlMinutes);
    recordAudit(req.params.id, req.auth!, "ttl.set", ttlMinutes === null ? "forever" : `${ttlMinutes}m`);
    res.json(publicInstance(row));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.get("/instances/:id/metrics", async (req, res) => {
  try {
    const row = requireRunningInstance(req.params.id, req.auth!);
    const stats = await getContainerStats(row.container_id as string);
    res.json(stats);
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.get("/instances/:id/insights", async (req, res) => {
  try {
    const row = requireRunningInstance(req.params.id, req.auth!);
    res.json(await getQueryInsights(row));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.get("/instances/:id/logs", async (req, res) => {
  try {
    const row = requireRunningInstance(req.params.id, req.auth!);
    const tail = Number(req.query.tail ?? 300);
    const text = await getContainerLogs(row.container_id as string, Number.isFinite(tail) ? tail : 300);
    res.type("text/plain").send(text);
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.post("/instances/:id/backups", async (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    const row = requireRunningInstance(req.params.id, req.auth!);
    const backup = await createBackup(row);
    recordAudit(req.params.id, req.auth!, "backup.create", `${backup.size_bytes} bytes`);
    res.status(201).json(publicBackup(backup));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.get("/instances/:id/backups", (req, res) => {
  try {
    requireOwnedInstance(req.params.id, req.auth!);
    res.json(listBackups(req.params.id).map(publicBackup));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.get("/instances/:id/backups/:backupId/download", async (req, res) => {
  try {
    requireWriteAccess(req.auth!); // a backup is the whole dataset, credentials-level sensitive
    requireOwnedInstance(req.params.id, req.auth!);
    const { data, filename } = await readBackup(req.params.id, req.params.backupId);
    recordAudit(req.params.id, req.auth!, "backup.download", req.params.backupId);
    res.setHeader("content-type", "application/octet-stream");
    res.setHeader("content-disposition", `attachment; filename="${filename}"`);
    res.send(data);
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.get("/instances/:id/audit-log", (req, res) => {
  try {
    requireOwnedInstance(req.params.id, req.auth!);
    if (req.auth!.kind === "scoped") {
      res.status(403).json({ error: "a scoped token can't view its own instance's audit log" });
      return;
    }
    res.json(
      listAuditLog(req.params.id).map((entry) => ({
        actor: entry.actor,
        action: entry.action,
        detail: entry.detail,
        createdAt: entry.created_at,
      }))
    );
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.patch("/instances/:id/backup-schedule", async (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    requireOwnedInstance(req.params.id, req.auth!);
    const { intervalHours, retentionCount } = req.body ?? {};
    if (intervalHours !== null && typeof intervalHours !== "number") {
      res.status(400).json({ error: "intervalHours must be a number, or null to disable" });
      return;
    }
    if (intervalHours !== null && typeof retentionCount !== "number") {
      res.status(400).json({ error: "retentionCount is required when enabling a schedule" });
      return;
    }
    const schedule = setBackupSchedule(req.params.id, intervalHours, retentionCount ?? 0);
    recordAudit(
      req.params.id,
      req.auth!,
      "backup-schedule.set",
      intervalHours === null ? "disabled" : `every ${intervalHours}h, keep ${retentionCount}`
    );
    res.json(toPublicSchedule(schedule));
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.post("/instances/:id/restore", async (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    const row = requireRunningInstance(req.params.id, req.auth!);
    const { backupId } = req.body ?? {};
    if (typeof backupId !== "string") {
      res.status(400).json({ error: "backupId is required" });
      return;
    }
    await restoreBackup(row, backupId);
    recordAudit(req.params.id, req.auth!, "backup.restore", backupId);
    res.status(204).end();
  } catch (err) {
    respondError(res, err);
  }
});

// Token minting/listing/revocation is deliberately unavailable to a scoped
// token itself — requireOwnedInstance lets it through (it can access its own
// instance), so each handler below checks `kind === "scoped"` explicitly: a
// leaked read-only token must never be usable to mint itself a replacement.
instancesRouter.post("/instances/:id/tokens", (req, res) => {
  try {
    const row = requireOwnedInstance(req.params.id, req.auth!);
    if (req.auth!.kind === "scoped") {
      res.status(403).json({ error: "a scoped token can't mint another token" });
      return;
    }
    const { scope, name } = req.body ?? {};
    if (scope !== "read" && scope !== "write") {
      res.status(400).json({ error: 'scope must be "read" or "write"' });
      return;
    }
    const { token, row: tokenRow } = mintApiToken(row.id, scope, typeof name === "string" && name.trim() ? name.trim() : null);
    recordAudit(row.id, req.auth!, "token.mint", `scope=${scope}${tokenRow.name ? ` name=${tokenRow.name}` : ""}`);
    res.status(201).json({
      // The only time the plaintext token is ever returned — only its hash
      // is stored, so this response is the caller's one chance to see it.
      token,
      id: tokenRow.id,
      scope: tokenRow.scope,
      name: tokenRow.name,
      createdAt: tokenRow.created_at,
    });
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.get("/instances/:id/tokens", (req, res) => {
  try {
    requireOwnedInstance(req.params.id, req.auth!);
    if (req.auth!.kind === "scoped") {
      res.status(403).json({ error: "a scoped token can't list tokens for its own instance" });
      return;
    }
    res.json(
      listApiTokens(req.params.id).map((t) => ({
        id: t.id,
        scope: t.scope,
        name: t.name,
        createdAt: t.created_at,
        lastUsedAt: t.last_used_at,
      }))
    );
  } catch (err) {
    respondError(res, err);
  }
});

instancesRouter.delete("/instances/:id/tokens/:tokenId", (req, res) => {
  try {
    requireOwnedInstance(req.params.id, req.auth!);
    if (req.auth!.kind === "scoped") {
      res.status(403).json({ error: "a scoped token can't revoke tokens for its own instance" });
      return;
    }
    revokeApiToken(req.params.tokenId, req.params.id);
    recordAudit(req.params.id, req.auth!, "token.revoke", req.params.tokenId);
    res.status(204).end();
  } catch (err) {
    respondError(res, err);
  }
});
