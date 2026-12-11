import { randomUUID } from "node:crypto";
import { instancesRepo, apiTokensRepo, type InstanceRow } from "./db.js";
import { getManifest } from "./manifests/registry.js";
import type { InstanceSecrets, ServiceManifest } from "./manifests/types.js";
import {
  containerNameFor,
  createInstanceContainer,
  dockerNetwork,
  inspectInstanceContainer,
  startContainer,
  stopAndRemoveContainer,
  stopContainer,
  updateContainerResources,
  waitForPort,
} from "./docker.js";
import type { EngineFlavor } from "./manifests/types.js";
import { canAccessInstance, type AuthContext } from "./auth.js";
import { getBrowserAdapter } from "./browser/registry.js";
import { createBackup, deleteBackupsForInstance, restoreBackupInto } from "./backups.js";
import { defaultTlsEnabled, probeHost, publicHost } from "./settings.js";
import { issueLeafCert } from "./tls.js";

/** The host used in connection strings handed to users/clients. Call-time-read (not frozen) so a setup-wizard or Settings change takes effect immediately — see settings.ts. */
export function instanceHost(): string {
  return publicHost();
}

export function connectionInfo(row: InstanceRow): { host: string; port: number; connectionString: string } | null {
  const manifest = getManifest(row.engine);
  if (!manifest || !row.host_port || !row.username || !row.password || !row.database_name) return null;
  const secrets: InstanceSecrets = { username: row.username, password: row.password, database: row.database_name };
  const host = publicHost();
  const base = manifest.connectionString(secrets, host, row.host_port);
  const suffix = row.tls_enabled && manifest.tls ? manifest.tls.externalConnectionSuffix() : "";
  return { host, port: row.host_port, connectionString: base + suffix };
}

/**
 * Connection string built with the probe host instead of the public host —
 * for the control plane's own outbound queries (the data browser), which
 * need to reach the instance the same way the readiness probe does, not the
 * way an end user's browser/CLI does.
 */
/**
 * Where the control plane itself reaches an instance: by container name on
 * the shared Docker network when WHARF_DOCKER_NETWORK is set (so databases
 * can be bound to 127.0.0.1, or not reachable from outside at all), else
 * through the published host port via WHARF_PROBE_HOST.
 */
export function internalEndpoint(instanceId: string, hostPort: number, containerPort: number): { host: string; port: number } {
  if (dockerNetwork()) return { host: containerNameFor(instanceId), port: containerPort };
  return { host: probeHost(), port: hostPort };
}

export function internalConnectionString(row: InstanceRow): string | null {
  const manifest = getManifest(row.engine);
  if (!manifest || !row.host_port || !row.username || !row.password || !row.database_name) return null;
  const secrets: InstanceSecrets = { username: row.username, password: row.password, database: row.database_name };
  const ep = internalEndpoint(row.id, row.host_port, manifest.containerPort);
  const base = manifest.connectionString(secrets, ep.host, ep.port);
  const suffix = row.tls_enabled && manifest.tls ? manifest.tls.internalConnectionSuffix() : "";
  return base + suffix;
}

// Protects a shared host (e.g. a small pilot everyone points at) from one
// person spinning up far more instances than the box can hold. 0 or unset
// disables the cap — fine for a single-user local/dev setup.
const MAX_INSTANCES = Number(process.env.WHARF_MAX_INSTANCES ?? 0);

// A handful of sample rows/documents/keys inserted right after a fresh
// instance becomes ready, so the data browser isn't empty on first look —
// set to "false" to disable (e.g. a shared/hosted deployment that would
// rather every instance start genuinely empty).
const SEED_SAMPLE_DATA = process.env.WHARF_SEED_SAMPLE_DATA !== "false";

// Instance count alone doesn't protect a shared host: live resize (below)
// lets any single instance grow up to 16 cores / 32GB with no ceiling of its
// own, so a handful of resizes can still starve the box even under a low
// count cap. These are the aggregate budget across every instance combined —
// each independently optional, 0/unset disables that one.
const MAX_TOTAL_CPU = Number(process.env.WHARF_MAX_TOTAL_CPU ?? 0);
const MAX_TOTAL_MEMORY_MB = Number(process.env.WHARF_MAX_TOTAL_MEMORY_MB ?? 0);

/** Sums cpu/memory currently reserved across every instance, excluding errored ones (no real allocation) and, optionally, one about to be resized (whose existing reservation is being replaced, not added to). */
function reservedResources(excludeId?: string): { cpu: number; memoryMb: number } {
  let cpu = 0;
  let memoryMb = 0;
  for (const row of instancesRepo.list()) {
    if (row.status === "error" || row.id === excludeId) continue;
    cpu += parseFloat(row.cpu);
    memoryMb += row.memory_mb;
  }
  return { cpu, memoryMb };
}

function assertWithinResourceBudget(requestedCpu: number, requestedMemoryMb: number, excludeId?: string): void {
  if (MAX_TOTAL_CPU <= 0 && MAX_TOTAL_MEMORY_MB <= 0) return;
  const reserved = reservedResources(excludeId);
  if (MAX_TOTAL_CPU > 0 && reserved.cpu + requestedCpu > MAX_TOTAL_CPU) {
    const err = new Error(
      `this would exceed the host's total CPU budget (${MAX_TOTAL_CPU} cores) — ${reserved.cpu} already reserved, ${requestedCpu} requested`
    );
    (err as Error & { status?: number }).status = 429;
    throw err;
  }
  if (MAX_TOTAL_MEMORY_MB > 0 && reserved.memoryMb + requestedMemoryMb > MAX_TOTAL_MEMORY_MB) {
    const err = new Error(
      `this would exceed the host's total memory budget (${MAX_TOTAL_MEMORY_MB} MB) — ${reserved.memoryMb} already reserved, ${requestedMemoryMb} requested`
    );
    (err as Error & { status?: number }).status = 429;
    throw err;
  }
}

export async function createInstance(
  name: string,
  engine: string,
  ownerId: string | null,
  version?: string,
  opts: { seed?: boolean; tls?: boolean; flavor?: string; ttlMinutes?: number; parentId?: string } = {}
): Promise<InstanceRow> {
  if (MAX_INSTANCES > 0 && instancesRepo.list().length >= MAX_INSTANCES) {
    const err = new Error(`this Wharf instance is at its limit of ${MAX_INSTANCES} databases — delete one before creating another`);
    (err as Error & { status?: number }).status = 429;
    throw err;
  }

  const manifest = getManifest(engine);
  if (!manifest) throw new Error(`unknown engine: ${engine}`);
  const resolvedVersion = version && manifest.versions.includes(version) ? version : manifest.defaultVersion;
  const flavor = resolveFlavor(manifest, opts.flavor);

  let expiresAt: string | null = null;
  if (opts.ttlMinutes !== undefined && opts.ttlMinutes !== null) {
    if (!Number.isFinite(opts.ttlMinutes) || opts.ttlMinutes < 5 || opts.ttlMinutes > 60 * 24 * 30) {
      badRequest("ttlMinutes must be between 5 and 43200 (30 days)");
    }
    expiresAt = new Date(Date.now() + opts.ttlMinutes * 60_000).toISOString();
  }

  assertWithinResourceBudget(parseFloat(manifest.resourceDefaults.cpu), manifest.resourceDefaults.memoryMb);

  // TLS is a create-time-only choice, same honesty as disk not being
  // live-resizable — turning it on or off later needs new certs mounted in
  // and the engine restarted with different flags, not a live toggle. Falls
  // back to the deployment default when the caller doesn't specify, and is
  // silently unavailable for engines with no manifest.tls (Redis, ClickHouse)
  // even if the deployment default is on, rather than erroring.
  const wantsTls = opts.tls ?? defaultTlsEnabled();
  const tlsEnabled = wantsTls && Boolean(manifest.tls);

  const id = randomUUID();
  const secrets = manifest.makeSecrets(id);
  const row: InstanceRow = {
    id,
    owner_id: ownerId,
    name,
    engine,
    version: resolvedVersion,
    status: "creating",
    container_id: null,
    volume_name: null,
    host_port: null,
    username: secrets.username,
    password: secrets.password,
    database_name: secrets.database,
    cpu: manifest.resourceDefaults.cpu,
    memory_mb: manifest.resourceDefaults.memoryMb,
    disk_gb: manifest.resourceDefaults.diskGb,
    created_at: new Date().toISOString(),
    error: null,
    tls_enabled: tlsEnabled ? 1 : 0,
    flavor: flavor?.id ?? null,
    expires_at: expiresAt,
    parent_id: opts.parentId ?? null,
  };
  instancesRepo.insert(row);

  // Provision in the background — the client polls GET /api/instances/:id for status.
  void provision(id, manifest, resolvedVersion, secrets, opts.seed ?? true, tlsEnabled, flavor);

  return row;
}

/**
 * A bare TCP connect is not enough to call an engine ready — Postgres and
 * MySQL's official images both do an initdb-then-restart startup sequence
 * where the port accepts a TCP connection slightly before the server can
 * actually serve a query (CI caught this for real: both failed their first
 * post-"running" query with a real Postgres/MySQL container, while MongoDB
 * and Redis — no such restart cycle — didn't). So "running" now means the
 * browser adapter can actually complete a real call, not just that the port
 * is open.
 */
async function waitForAdapterReady(
  browserAdapter: ServiceManifest["browserAdapter"],
  connectionString: string,
  timeoutMs = 30000
): Promise<void> {
  const adapter = getBrowserAdapter(browserAdapter);
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      await adapter.listObjects(connectionString);
      return;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("engine did not become query-ready in time");
}

async function provision(
  id: string,
  manifest: ServiceManifest,
  version: string,
  secrets: InstanceSecrets,
  seed: boolean,
  tlsEnabled: boolean,
  flavor: EngineFlavor | null = null
): Promise<void> {
  try {
    // Signed against the public host, not the probe host — the leaf cert's
    // CN/SAN needs to match the address clients actually connect to
    // (browser/CLI), and localhost/127.0.0.1 are always included as
    // additional SANs, which covers the probe host in the common case where
    // it differs (host.docker.internal-style self-host setups still resolve
    // to a loopback path, and no client validates the probe host itself —
    // only the control plane's own internal connections do, which use
    // internalConnectionSuffix's no-verify/insecure mode instead of hostname
    // checking).
    const tlsCert = tlsEnabled && manifest.tls ? issueLeafCert(publicHost()) : undefined;

    const { containerId, volumeName, hostPort } = await createInstanceContainer({
      instanceId: id,
      manifest,
      version,
      secrets,
      tlsCert,
      takenPorts: instancesRepo.takenPorts(),
      imageOverride: flavor ? flavor.image(version) : undefined,
      extraArgs: flavor?.serverArgs,
    });
    instancesRepo.update(id, { container_id: containerId, volume_name: volumeName, host_port: hostPort });

    const ep = internalEndpoint(id, hostPort, manifest.containerPort);
    // Extension images (PostGIS, Timescale) are bigger and take longer on first pull/initdb.
    const tcpReady = await waitForPort(ep.host, ep.port, 90_000);
    if (!tcpReady) throw new Error("engine did not become reachable in time");

    const suffix = tlsEnabled && manifest.tls ? manifest.tls.internalConnectionSuffix() : "";
    const connectionString = manifest.connectionString(secrets, ep.host, ep.port) + suffix;
    await waitForAdapterReady(manifest.browserAdapter, connectionString, 120_000);

    for (const statement of flavor?.initStatements ?? []) {
      await getBrowserAdapter(manifest.browserAdapter).runQuery(connectionString, statement);
    }

    if (SEED_SAMPLE_DATA && seed) {
      // Best-effort: a fresh instance still counts as successfully provisioned
      // even if seeding fails for some reason — sample data is a convenience,
      // not something worth failing the whole instance over.
      await getBrowserAdapter(manifest.browserAdapter)
        .seedSampleData?.(connectionString)
        .catch(() => undefined);
    }

    instancesRepo.update(id, { status: "running" });
  } catch (err) {
    instancesRepo.update(id, {
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function deleteInstance(id: string, auth: AuthContext): Promise<boolean> {
  const row = requireOwnedInstance(id, auth);
  if (row.container_id) {
    await stopAndRemoveContainer(row.container_id, row.volume_name ?? undefined);
  }
  await deleteBackupsForInstance(id);
  apiTokensRepo.removeForInstance(id);
  instancesRepo.remove(id);
  return true;
}

function badRequest(message: string): never {
  const err = new Error(message);
  (err as Error & { status?: number }).status = 400;
  throw err;
}

function resolveFlavor(manifest: ServiceManifest, flavorId: string | undefined): EngineFlavor | null {
  if (!manifest.flavors || manifest.flavors.length === 0) {
    if (flavorId && flavorId !== "standard") badRequest(`${manifest.displayName} has no flavors`);
    return null;
  }
  if (!flavorId) return manifest.flavors[0];
  const found = manifest.flavors.find((f) => f.id === flavorId);
  if (!found) badRequest(`unknown ${manifest.displayName} flavor: ${flavorId} (available: ${manifest.flavors.map((f) => f.id).join(", ")})`);
  return found;
}

/** Stops a running instance's container — data stays on its volume; start brings it back on the same port. */
export async function stopInstance(id: string, auth: AuthContext): Promise<InstanceRow> {
  const row = requireRunningInstance(id, auth);
  await stopContainer(row.container_id as string);
  instancesRepo.update(id, { status: "stopped" });
  return instancesRepo.get(id)!;
}

export async function startInstance(id: string, auth: AuthContext): Promise<InstanceRow> {
  const row = requireOwnedInstance(id, auth);
  if (row.status !== "stopped" || !row.container_id) {
    const err = new Error(`only a stopped instance can be started (status: ${row.status})`);
    (err as Error & { status?: number }).status = 409;
    throw err;
  }
  await startContainer(row.container_id);
  const manifest = getManifest(row.engine);
  const connectionString = internalConnectionString(row);
  if (manifest && connectionString) await waitForAdapterReady(manifest.browserAdapter, connectionString, 60_000);
  instancesRepo.update(id, { status: "running" });
  return instancesRepo.get(id)!;
}

/** Extends (or clears, with null) an instance's expiry. */
export function setInstanceTtl(id: string, auth: AuthContext, ttlMinutes: number | null): InstanceRow {
  requireOwnedInstance(id, auth);
  if (ttlMinutes === null) {
    instancesRepo.update(id, { expires_at: null });
  } else {
    if (!Number.isFinite(ttlMinutes) || ttlMinutes < 5 || ttlMinutes > 60 * 24 * 30) {
      badRequest("ttlMinutes must be between 5 and 43200 (30 days), or null to keep it forever");
    }
    instancesRepo.update(id, { expires_at: new Date(Date.now() + ttlMinutes * 60_000).toISOString() });
  }
  return instancesRepo.get(id)!;
}

/**
 * Brings the metadata store back in line with what Docker actually has —
 * run once at startup and on every scheduler tick. Fixes a stale host port
 * (instances created before ports were pinned could be re-assigned one by
 * Docker on restart), and marks instances whose container stopped or
 * vanished, instead of showing them as "running" with a dead URL.
 */
export async function reconcileInstances(): Promise<void> {
  for (const row of instancesRepo.list()) {
    if (!row.container_id || row.status === "creating") continue;
    const manifest = getManifest(row.engine);
    if (!manifest) continue;
    const actual = await inspectInstanceContainer(row.container_id, manifest.containerPort);
    if (!actual) {
      if (row.status !== "error") instancesRepo.update(row.id, { status: "error", error: "container no longer exists" });
      continue;
    }
    const patch: Partial<InstanceRow> = {};
    if (actual.hostPort && actual.hostPort !== row.host_port) patch.host_port = actual.hostPort;
    if (row.status === "running" && !actual.running) patch.status = "stopped";
    if (row.status === "stopped" && actual.running) patch.status = "running";
    if (Object.keys(patch).length) instancesRepo.update(row.id, patch);
  }
}

/** Deletes every ephemeral instance whose TTL has passed. Best-effort per instance. */
export async function expireInstances(): Promise<string[]> {
  const expired = instancesRepo.listExpired(new Date().toISOString());
  const removed: string[] = [];
  for (const row of expired) {
    try {
      await deleteInstance(row.id, { kind: "admin" });
      removed.push(row.id);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[wharf] failed to expire instance ${row.id}:`, err instanceof Error ? err.message : err);
    }
  }
  return removed;
}

/**
 * Live CPU/memory resize — no restart, no recreation, takes effect immediately
 * via the container's cgroup limits. Disk isn't resizable this way (a Docker
 * volume can't be live-grown without a migration), so it's deliberately not
 * part of this — see PLAN.md.
 */
export async function resizeInstance(id: string, auth: AuthContext, opts: { cpu?: string; memoryMb?: number }): Promise<InstanceRow> {
  const row = requireRunningInstance(id, auth);

  if (opts.cpu !== undefined) {
    const cpu = parseFloat(opts.cpu);
    if (!Number.isFinite(cpu) || cpu < 0.1 || cpu > 16) {
      badRequest("cpu must be a number between 0.1 and 16 (cores)");
    }
  }
  if (opts.memoryMb !== undefined) {
    if (!Number.isFinite(opts.memoryMb) || opts.memoryMb < 128 || opts.memoryMb > 32768) {
      badRequest("memoryMb must be between 128 and 32768");
    }
  }
  if (opts.cpu === undefined && opts.memoryMb === undefined) {
    badRequest("provide cpu and/or memoryMb to resize");
  }

  assertWithinResourceBudget(
    opts.cpu !== undefined ? parseFloat(opts.cpu) : parseFloat(row.cpu),
    opts.memoryMb !== undefined ? opts.memoryMb : row.memory_mb,
    id
  );

  await updateContainerResources(row.container_id as string, opts);
  instancesRepo.update(id, {
    ...(opts.cpu !== undefined ? { cpu: opts.cpu } : {}),
    ...(opts.memoryMb !== undefined ? { memory_mb: opts.memoryMb } : {}),
  });
  return instancesRepo.get(id)!;
}

/** Polls the DB until an instance settles — production use (createBranch, below), not just the test harness's own copy of this pattern. */
export async function waitForInstanceRunning(id: string, timeoutMs = 90_000): Promise<InstanceRow> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = instancesRepo.get(id);
    if (!row) throw new Error("instance disappeared while waiting for it to become ready");
    if (row.status === "running") return row;
    if (row.status === "error") throw new Error(`branch's new instance failed to provision: ${row.error}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("branch's new instance did not become ready in time");
}

/**
 * Clones a running instance's current data into a brand-new one — the
 * source keeps running untouched throughout. Built entirely from existing,
 * already-proven pieces (createBackup/restoreBackup, createInstance) rather
 * than real Docker volume snapshotting: that would be faster, but it's
 * riskier, engine-specific, and unverifiable in this sandbox — the same
 * reasoning that picked JSONEachRow over an unverified clickhouse-client
 * pipeline for backups earlier this session. A slower mechanism that's
 * already proven beats a faster one that isn't.
 *
 * Synchronous from the caller's perspective: this doesn't return until the
 * new instance is fully running AND has the source's data, not just created.
 */
export async function createBranch(
  sourceId: string,
  auth: AuthContext,
  name?: string,
  opts: { ttlMinutes?: number } = {}
): Promise<InstanceRow> {
  const source = requireRunningInstance(sourceId, auth);
  const manifest = getManifest(source.engine);
  if (!manifest) throw new Error(`unknown engine: ${source.engine}`);

  const branchName = name?.trim() || `${source.name}-branch-${Date.now()}`;
  // seed: false — the branch's data is about to come entirely from the
  // restore below. Sample data seeded here first would create the same
  // tables the dump also creates, and the restore's CREATE TABLE/INSERT
  // statements would then collide with it (found for real in CI: the
  // branch silently ended up with its own 3 seeded rows instead of the
  // source's 4, since psql doesn't abort on a per-statement error by
  // default, so the colliding restore "succeeded" while doing nothing).
  const branch = await createInstance(branchName, source.engine, source.owner_id, source.version, {
    seed: false,
    tls: Boolean(source.tls_enabled),
    flavor: source.flavor ?? undefined,
    ttlMinutes: opts.ttlMinutes,
    parentId: source.id,
  });

  try {
    // Dump the source while the branch's container is still booting — the
    // two are independent, so a branch costs max(dump, boot) + restore
    // rather than dump + boot + restore.
    const [backup, ready] = await Promise.all([createBackup(source), waitForInstanceRunning(branch.id)]);
    await restoreBackupInto(ready, backup);
    return instancesRepo.get(branch.id)!;
  } catch (err) {
    // Don't leave a half-created, data-less instance sitting around under a
    // name that implies it's a real copy of the source.
    await deleteInstance(branch.id, auth).catch(() => undefined);
    throw err;
  }
}

function notFound(): never {
  const err = new Error("instance not found");
  (err as Error & { status?: number }).status = 404;
  throw err;
}

/** Fetches an instance and checks the caller is allowed to see it — 404 either way, so existence isn't leaked to someone who doesn't own it. */
export function requireOwnedInstance(id: string, auth: AuthContext): InstanceRow {
  const row = instancesRepo.get(id);
  if (!row || !canAccessInstance(row, auth)) notFound();
  return row;
}

export function requireRunningInstance(id: string, auth: AuthContext): InstanceRow {
  const row = requireOwnedInstance(id, auth);
  if (row.status !== "running" || !row.container_id) {
    const err = new Error(`instance is not running (status: ${row.status})`);
    (err as Error & { status?: number }).status = 409;
    throw err;
  }
  return row;
}
