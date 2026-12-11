import { Router } from "express";
import { internalConnectionString, requireRunningInstance } from "../instances.js";
import { getBrowserAdapter } from "../browser/registry.js";
import type { BrowseFilter } from "../browser/types.js";
import { getManifest } from "../manifests/registry.js";
import { askEnabled, generateQuery, listModels } from "../ask.js";
import { usersRepo } from "../db.js";
import { parseCsv, parseJsonRows } from "../import.js";
import { isReadOnly, requireWriteAccess, type AuthContext } from "../auth.js";
import { recordAudit } from "../audit.js";
import { alertSlowQuery } from "../alerts.js";

export const browseRouter = Router();

const FILTER_OPS = new Set(["=", "!=", ">", "<", ">=", "<=", "contains"]);

function isBrowseFilter(v: unknown): v is BrowseFilter {
  if (typeof v !== "object" || v === null) return false;
  const f = v as Record<string, unknown>;
  return typeof f.column === "string" && f.column.length > 0 && typeof f.op === "string" && FILTER_OPS.has(f.op) && typeof f.value === "string";
}

function adapterFor(instanceId: string, auth: AuthContext) {
  const row = requireRunningInstance(instanceId, auth);
  const manifest = getManifest(row.engine);
  if (!manifest) throw new Error(`unknown engine: ${row.engine}`);
  const connectionString = internalConnectionString(row);
  if (!connectionString) throw new Error("instance has no connection info yet");
  return { adapter: getBrowserAdapter(manifest.browserAdapter), connectionString, engine: row.engine, name: row.name };
}

browseRouter.get("/instances/:id/browse/objects", async (req, res) => {
  try {
    const { adapter, connectionString } = adapterFor(req.params.id, req.auth!);
    res.json(await adapter.listObjects(connectionString));
  } catch (err) {
    const status = (err as Error & { status?: number }).status ?? 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

browseRouter.get("/instances/:id/browse/objects/:name/rows", async (req, res) => {
  try {
    const { adapter, connectionString } = adapterFor(req.params.id, req.auth!);
    const limit = Number(req.query.limit ?? 100);
    const offset = Number(req.query.offset ?? 0);
    const schema = typeof req.query.schema === "string" ? req.query.schema : undefined;

    let filters: BrowseFilter[] | undefined;
    if (typeof req.query.filters === "string" && req.query.filters.trim()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(req.query.filters);
      } catch {
        res.status(400).json({ error: "filters must be valid JSON" });
        return;
      }
      if (!Array.isArray(parsed) || !parsed.every(isBrowseFilter)) {
        res.status(400).json({ error: "filters must be an array of { column, op, value }" });
        return;
      }
      filters = parsed;
    }

    const result = await adapter.browseObject(
      connectionString,
      { name: req.params.name, schema },
      Number.isFinite(limit) ? limit : 100,
      Number.isFinite(offset) ? offset : 0,
      filters
    );
    res.json(result);
  } catch (err) {
    const status = (err as Error & { status?: number }).status ?? 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

browseRouter.post("/instances/:id/browse/query", async (req, res) => {
  try {
    // A read-scoped token (or an explicit readOnly: true) runs through the
    // adapter's engine-enforced read-only path — a READ ONLY transaction,
    // ClickHouse readonly=1, a Redis read-command allowlist — rather than
    // being refused outright or trusted to only send SELECTs.
    const { adapter, connectionString, name } = adapterFor(req.params.id, req.auth!);
    const { query, readOnly } = req.body ?? {};
    if (typeof query !== "string" || !query.trim()) {
      res.status(400).json({ error: "query is required" });
      return;
    }
    const auth = req.auth!;
    const forceReadOnly = readOnly === true || isReadOnly(auth);
    const startedAt = Date.now();
    const result = forceReadOnly ? await adapter.runReadOnlyQuery(connectionString, query) : await adapter.runQuery(connectionString, query);
    const durationMs = Date.now() - startedAt;
    recordAudit(req.params.id, req.auth!, "query", query.length > 200 ? `${query.slice(0, 200)}…` : query);
    void alertSlowQuery(req.params.id, name, durationMs, query);
    res.json(result);
  } catch (err) {
    const status = (err as Error & { status?: number }).status ?? 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

browseRouter.post("/instances/:id/browse/import", async (req, res) => {
  try {
    requireWriteAccess(req.auth!);
    const { adapter, connectionString, engine } = adapterFor(req.params.id, req.auth!);
    if (!adapter.importRows) {
      res.status(400).json({ error: `import isn't supported for ${engine} yet` });
      return;
    }
    const { format, data } = req.body ?? {};
    let { target } = req.body ?? {};
    if (typeof data !== "string" || !data.trim()) {
      res.status(400).json({ error: "data is required" });
      return;
    }
    if (format !== "csv" && format !== "json") {
      res.status(400).json({ error: 'format must be "csv" or "json"' });
      return;
    }
    if (engine === "redis") {
      // No table/collection concept — target is unused, but importRows still needs a string.
      target = target ?? "";
    } else if (typeof target !== "string" || !target.trim()) {
      res.status(400).json({ error: "target (table/collection name) is required" });
      return;
    }

    const rows = format === "csv" ? parseCsv(data) : parseJsonRows(data);
    if (rows.length === 0) {
      res.json({ inserted: 0 });
      return;
    }
    const result = await adapter.importRows(connectionString, target, rows);
    recordAudit(req.params.id, req.auth!, "import", `format=${format} target=${target || "-"} inserted=${result.inserted}`);
    res.status(201).json(result);
  } catch (err) {
    const status = (err as Error & { status?: number }).status ?? 400;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

browseRouter.get("/models", async (_req, res) => {
  try {
    res.json(await listModels());
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

browseRouter.post("/instances/:id/ask", async (req, res) => {
  try {
    if (!askEnabled()) {
      res.status(501).json({ error: "OPENROUTER_API_KEY is not set on the control plane — ask-your-data is disabled" });
      return;
    }
    const { question } = req.body ?? {};
    if (typeof question !== "string" || !question.trim()) {
      res.status(400).json({ error: "question is required" });
      return;
    }
    if (question.length > 2000) {
      res.status(400).json({ error: "question is too long" });
      return;
    }

    let model = typeof req.body?.model === "string" ? req.body.model : undefined;
    if (!model && req.auth!.kind === "user") {
      model = usersRepo.getById(req.auth!.userId)?.default_model ?? undefined;
    }
    if (!model) {
      res.status(400).json({ error: "no model selected — pick one in Settings, or pass one with this request" });
      return;
    }

    const { adapter, connectionString, engine } = adapterFor(req.params.id, req.auth!);
    if (engine !== "postgres" && engine !== "mongodb" && engine !== "mysql" && engine !== "clickhouse") {
      res.status(400).json({ error: `ask-your-data isn't available for ${engine} yet — key-value stores don't map cleanly to a single generated query` });
      return;
    }

    const schemaContext = await adapter.getSchemaContext(connectionString);
    const generated = await generateQuery(model, engine, schemaContext, question);
    // Never trust the model's output to be read-only — the engine enforces it.
    const result = await adapter.runReadOnlyQuery(connectionString, generated.query);
    res.json({ query: generated.query, explanation: generated.explanation, result, model });
  } catch (err) {
    const status = (err as Error & { status?: number }).status ?? 500;
    res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
