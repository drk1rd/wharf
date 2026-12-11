import { Router, type Request, type Response } from "express";
import { instancesRepo, type InstanceRow } from "./db.js";
import { getManifest, listManifests } from "./manifests/registry.js";
import { getBrowserAdapter } from "./browser/registry.js";
import {
  createBranch,
  createInstance,
  deleteInstance,
  internalConnectionString,
  requireOwnedInstance,
  requireRunningInstance,
  waitForInstanceRunning,
} from "./instances.js";
import { isReadOnly, ownerIdFor, requireWriteAccess, type AuthContext } from "./auth.js";
import { recordAudit } from "./audit.js";
import { createBackup, listBackups } from "./backups.js";
import { getContainerLogs, getContainerStats } from "./docker.js";
import { getQueryInsights } from "./insights.js";
import { publicInstance } from "./routes/instances.js";
import { WHARF_VERSION } from "./version.js";

/**
 * Wharf's MCP server: the control plane's own API exposed as MCP tools over
 * Streamable HTTP (POST /mcp, JSON responses, no session state), so Claude
 * Code, Cursor, or any MCP client can create, branch, inspect and query
 * databases on your own box.
 *
 * Read-only by default, in three layers:
 *   1. A read-only credential (read-scoped instance token, read-only personal
 *      token) never sees a mutating tool at all.
 *   2. run_query is engine-enforced read-only unless the caller passes
 *      allow_writes: true AND the deployment hasn't set WHARF_MCP_ALLOW_WRITES=false.
 *   3. Every mutating call lands in the instance's audit log as "mcp.*".
 */

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Mutating tools are hidden from read-only credentials. */
  mutates: boolean;
  destructive?: boolean;
  run(auth: AuthContext, args: Record<string, unknown>): Promise<unknown>;
}

function str(args: Record<string, unknown>, key: string, required = true): string | undefined {
  const v = args[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new ToolError(`"${key}" is required`);
    return undefined;
  }
  if (typeof v !== "string") throw new ToolError(`"${key}" must be a string`);
  return v;
}

function optNum(args: Record<string, unknown>, key: string): number | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number") throw new ToolError(`"${key}" must be a number`);
  return v;
}

class ToolError extends Error {}

/** Lets an agent refer to a database by id or by its (unique-to-them) name. */
function resolveInstance(auth: AuthContext, ref: string): InstanceRow {
  const direct = instancesRepo.get(ref);
  if (direct) return requireOwnedInstance(direct.id, auth);
  const visible = instancesRepo.list().filter((r) => r.name === ref);
  const accessible = visible.filter((r) => {
    try {
      requireOwnedInstance(r.id, auth);
      return true;
    } catch {
      return false;
    }
  });
  if (accessible.length === 1) return accessible[0];
  if (accessible.length > 1) throw new ToolError(`more than one database is named "${ref}" — pass its id instead`);
  throw new ToolError(`no database "${ref}" — call list_databases to see what exists`);
}

function adapterFor(row: InstanceRow) {
  const manifest = getManifest(row.engine);
  if (!manifest) throw new ToolError(`unknown engine: ${row.engine}`);
  const connectionString = internalConnectionString(row);
  if (!connectionString) throw new ToolError("database has no connection info yet");
  return { adapter: getBrowserAdapter(manifest.browserAdapter), connectionString, manifest };
}

function visibleInstances(auth: AuthContext): InstanceRow[] {
  if (auth.kind === "scoped") return [instancesRepo.get(auth.instanceId)].filter((r): r is InstanceRow => Boolean(r));
  if (auth.kind === "user" && !auth.isSuperadmin) return instancesRepo.listForOwner(auth.userId);
  return instancesRepo.list();
}

const databaseRef = { type: "string", description: "Database id or name (from list_databases)." };

const TOOLS: ToolDef[] = [
  {
    name: "list_engines",
    title: "List engines",
    description: "List the database engines this Wharf can create, with their versions and flavors (e.g. Postgres with pgvector).",
    inputSchema: { type: "object", properties: {} },
    mutates: false,
    async run() {
      return listManifests().map((m) => ({
        engine: m.id,
        name: m.displayName,
        versions: m.versions,
        defaultVersion: m.defaultVersion,
        flavors: (m.flavors ?? []).map((f) => ({ id: f.id, description: f.description })),
      }));
    },
  },
  {
    name: "list_databases",
    title: "List databases",
    description: "List every database you can access, with engine, status, expiry and connection string.",
    inputSchema: { type: "object", properties: {} },
    mutates: false,
    async run(auth) {
      return visibleInstances(auth).map(publicInstance);
    },
  },
  {
    name: "get_database",
    title: "Get database",
    description: "Get one database's details, including its connection string (DATABASE_URL).",
    inputSchema: { type: "object", properties: { database: databaseRef }, required: ["database"] },
    mutates: false,
    async run(auth, args) {
      return publicInstance(resolveInstance(auth, str(args, "database")!));
    },
  },
  {
    name: "describe_schema",
    title: "Describe schema",
    description:
      "Describe a database's schema: tables and columns (SQL engines), collections and sample fields (MongoDB), or sampled keys and types (Redis). Call this before writing a query.",
    inputSchema: { type: "object", properties: { database: databaseRef }, required: ["database"] },
    mutates: false,
    async run(auth, args) {
      const row = requireRunningInstance(resolveInstance(auth, str(args, "database")!).id, auth);
      const { adapter, connectionString } = adapterFor(row);
      const [objects, schema] = await Promise.all([adapter.listObjects(connectionString), adapter.getSchemaContext(connectionString)]);
      return { engine: row.engine, objects, schema };
    },
  },
  {
    name: "run_query",
    title: "Run query",
    description:
      "Run a query and return rows. SQL for Postgres/MySQL/ClickHouse; a Redis command line for Redis; JSON {\"collection\": ..., \"filter\": {...}, \"limit\": n} for MongoDB. " +
      "Read-only, enforced by the database itself (a READ ONLY transaction), unless allow_writes is true and your credential may write.",
    inputSchema: {
      type: "object",
      properties: {
        database: databaseRef,
        query: { type: "string" },
        allow_writes: { type: "boolean", description: "Run without the read-only guard. Default false." },
        max_rows: { type: "number", description: "Rows to return (default 200, max 1000)." },
      },
      required: ["database", "query"],
    },
    mutates: false,
    async run(auth, args) {
      const row = requireRunningInstance(resolveInstance(auth, str(args, "database")!).id, auth);
      const query = str(args, "query")!;
      const { adapter, connectionString } = adapterFor(row);
      const wantsWrites = args.allow_writes === true;
      if (wantsWrites) {
        if (process.env.WHARF_MCP_ALLOW_WRITES === "false") throw new ToolError("writes over MCP are disabled on this Wharf (WHARF_MCP_ALLOW_WRITES=false)");
        requireWriteAccess(auth);
      }
      const startedAt = Date.now();
      const result = wantsWrites ? await adapter.runQuery(connectionString, query) : await adapter.runReadOnlyQuery(connectionString, query);
      if (wantsWrites) recordAudit(row.id, auth, "mcp.query", query.length > 200 ? `${query.slice(0, 200)}…` : query);
      const maxRows = Math.min(Math.max(optNum(args, "max_rows") ?? 200, 1), 1000);
      return {
        columns: result.columns,
        rows: result.rows.slice(0, maxRows),
        rowCount: result.rowCount,
        truncated: result.rows.length > maxRows,
        durationMs: Date.now() - startedAt,
        readOnly: !wantsWrites,
      };
    },
  },
  {
    name: "query_insights",
    title: "Slow queries",
    description: "The most expensive queries a database has run (pg_stat_statements, performance_schema, ClickHouse query_log, Redis SLOWLOG).",
    inputSchema: { type: "object", properties: { database: databaseRef }, required: ["database"] },
    mutates: false,
    async run(auth, args) {
      const row = requireRunningInstance(resolveInstance(auth, str(args, "database")!).id, auth);
      return getQueryInsights(row);
    },
  },
  {
    name: "get_metrics",
    title: "Get metrics",
    description: "Live CPU, memory, network and disk I/O for a database's container.",
    inputSchema: { type: "object", properties: { database: databaseRef }, required: ["database"] },
    mutates: false,
    async run(auth, args) {
      const row = requireRunningInstance(resolveInstance(auth, str(args, "database")!).id, auth);
      return getContainerStats(row.container_id as string);
    },
  },
  {
    name: "get_logs",
    title: "Get logs",
    description: "Recent server log lines for a database.",
    inputSchema: { type: "object", properties: { database: databaseRef, tail: { type: "number" } }, required: ["database"] },
    mutates: false,
    async run(auth, args) {
      const row = requireRunningInstance(resolveInstance(auth, str(args, "database")!).id, auth);
      return getContainerLogs(row.container_id as string, Math.min(optNum(args, "tail") ?? 100, 1000));
    },
  },
  {
    name: "list_backups",
    title: "List backups",
    description: "List a database's backups, newest first.",
    inputSchema: { type: "object", properties: { database: databaseRef }, required: ["database"] },
    mutates: false,
    async run(auth, args) {
      const row = resolveInstance(auth, str(args, "database")!);
      return listBackups(row.id).map((b) => ({ id: b.id, sizeBytes: b.size_bytes, createdAt: b.created_at, offsite: Boolean(b.remote_key) }));
    },
  },
  {
    name: "create_database",
    title: "Create database",
    description:
      "Create a new database and wait until it's ready. Returns its connection string. Use ttl_minutes for a throwaway database that deletes itself (tests, experiments, agent scratch space).",
    inputSchema: {
      type: "object",
      properties: {
        engine: { type: "string", enum: listManifests().map((m) => m.id) },
        name: { type: "string" },
        version: { type: "string" },
        flavor: { type: "string", description: "Engine flavor, e.g. pgvector, postgis, timescaledb (Postgres)." },
        ttl_minutes: { type: "number", description: "Delete automatically after this many minutes (5–43200)." },
        seed_sample_data: { type: "boolean", description: "Insert a few sample rows. Default false over MCP." },
      },
      required: ["engine"],
    },
    mutates: true,
    async run(auth, args) {
      if (auth.kind === "scoped") throw new ToolError("an instance-scoped token can't create databases");
      const engine = str(args, "engine")!;
      const name = str(args, "name", false) ?? `${engine}-${Date.now().toString(36)}`;
      const row = await createInstance(name, engine, ownerIdFor(auth), str(args, "version", false), {
        flavor: str(args, "flavor", false),
        ttlMinutes: optNum(args, "ttl_minutes"),
        seed: args.seed_sample_data === true,
      });
      recordAudit(row.id, auth, "mcp.create", `${engine}${row.flavor ? `/${row.flavor}` : ""}`);
      const ready = await waitForInstanceRunning(row.id, 180_000);
      return publicInstance(ready);
    },
  },
  {
    name: "branch_database",
    title: "Branch database",
    description:
      "Copy a database's current data into a new, independent database — try a migration or let an agent experiment without touching the original. Set ttl_minutes to have the branch clean itself up.",
    inputSchema: {
      type: "object",
      properties: { database: databaseRef, name: { type: "string" }, ttl_minutes: { type: "number" } },
      required: ["database"],
    },
    mutates: true,
    async run(auth, args) {
      if (auth.kind === "scoped") throw new ToolError("an instance-scoped token can't create branches");
      const source = resolveInstance(auth, str(args, "database")!);
      const branch = await createBranch(source.id, auth, str(args, "name", false), { ttlMinutes: optNum(args, "ttl_minutes") });
      recordAudit(source.id, auth, "mcp.branch", `${branch.id} (${branch.name})`);
      return publicInstance(branch);
    },
  },
  {
    name: "create_backup",
    title: "Create backup",
    description: "Take a backup of a database now.",
    inputSchema: { type: "object", properties: { database: databaseRef }, required: ["database"] },
    mutates: true,
    async run(auth, args) {
      const row = requireRunningInstance(resolveInstance(auth, str(args, "database")!).id, auth);
      const backup = await createBackup(row);
      recordAudit(row.id, auth, "mcp.backup", `${backup.size_bytes} bytes`);
      return { id: backup.id, sizeBytes: backup.size_bytes, createdAt: backup.created_at, offsite: Boolean(backup.remote_key) };
    },
  },
  {
    name: "delete_database",
    title: "Delete database",
    description: "Permanently delete a database, its data and its backups. Requires confirm set to the database's exact name.",
    inputSchema: {
      type: "object",
      properties: { database: databaseRef, confirm: { type: "string", description: "Must equal the database's name." } },
      required: ["database", "confirm"],
    },
    mutates: true,
    destructive: true,
    async run(auth, args) {
      const row = resolveInstance(auth, str(args, "database")!);
      if (str(args, "confirm") !== row.name) throw new ToolError(`confirm must equal the database's name ("${row.name}")`);
      await deleteInstance(row.id, auth);
      recordAudit(row.id, auth, "mcp.delete", row.name);
      return { deleted: row.id, name: row.name };
    },
  },
];

function toolsFor(auth: AuthContext): ToolDef[] {
  const readOnly = isReadOnly(auth);
  return TOOLS.filter((t) => !t.mutates || !readOnly);
}

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: JsonRpcRequest["id"], result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function rpcError(id: JsonRpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function handle(auth: AuthContext, msg: JsonRpcRequest): Promise<object | null> {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id, -32600, "invalid request");
  const isNotification = msg.id === undefined;

  switch (msg.method) {
    case "initialize": {
      const requested = typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : PROTOCOL_VERSIONS[0];
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "wharf", title: "Wharf", version: WHARF_VERSION },
        instructions:
          "Wharf hosts databases (Postgres, MySQL, MongoDB, Redis, ClickHouse) on the user's own server. " +
          "Use list_databases to find one, describe_schema before querying, and run_query (read-only by default). " +
          "For experiments, prefer branch_database or create_database with ttl_minutes so nothing is left behind.",
      });
    }
    case "notifications/initialized":
    case "notifications/cancelled":
      return null;
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, {
        tools: toolsFor(auth).map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { title: t.title, readOnlyHint: !t.mutates, destructiveHint: Boolean(t.destructive), openWorldHint: false },
        })),
      });
    case "tools/call": {
      const name = msg.params?.name;
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      const tool = toolsFor(auth).find((t) => t.name === name);
      if (!tool) return rpcError(msg.id, -32602, `unknown tool: ${String(name)}`);
      try {
        const result = await tool.run(auth, args);
        const text = typeof result === "string" ? result : JSON.stringify(result, null, 2);
        return rpcResult(msg.id, {
          content: [{ type: "text", text }],
          ...(typeof result === "object" && result !== null && !Array.isArray(result) ? { structuredContent: result } : {}),
        });
      } catch (err) {
        // Tool failures are reported as results (isError), not protocol
        // errors, so the agent can read the message and adjust.
        return rpcResult(msg.id, { content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }], isError: true });
      }
    }
    default:
      return isNotification ? null : rpcError(msg.id, -32601, `method not found: ${msg.method}`);
  }
}

export const mcpRouter = Router();

mcpRouter.post("/mcp", async (req: Request, res: Response) => {
  if (!req.auth) {
    res
      .status(401)
      .set("WWW-Authenticate", 'Bearer realm="wharf", error="invalid_token"')
      .json({ error: "a Wharf personal access token is required (Settings → Access tokens), sent as Authorization: Bearer <token>" });
    return;
  }
  const body = req.body;
  if (Array.isArray(body)) {
    const responses = (await Promise.all(body.map((m) => handle(req.auth!, m)))).filter(Boolean);
    if (responses.length === 0) res.status(202).end();
    else res.json(responses);
    return;
  }
  const response = await handle(req.auth, body as JsonRpcRequest);
  if (!response) res.status(202).end();
  else res.json(response);
});

// Stateless server: no server-initiated stream, no sessions to delete.
mcpRouter.get("/mcp", (_req, res) => res.status(405).set("Allow", "POST").json({ error: "use POST" }));
mcpRouter.delete("/mcp", (_req, res) => res.status(405).set("Allow", "POST").json({ error: "use POST" }));
