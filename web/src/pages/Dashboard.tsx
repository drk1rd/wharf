import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type Engine, type Instance } from "../lib/api";
import { useToast } from "../components/Toast";
import { engineLabel, formatAgo, formatRelative } from "../lib/format";

const ENGINE_HINTS: Record<string, string> = {
  postgres: "Relational, with pgvector, PostGIS and TimescaleDB",
  mysql: "Relational, MySQL-compatible apps",
  mongodb: "Document store",
  redis: "Key-value cache and queues",
  clickhouse: "Columnar analytics",
};

function defaultNameFor(engineId: string): string {
  return `${engineId}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * The one create flow: pick an engine, optionally adjust name, version,
 * extensions, lifetime and TLS, and create. Everything is pre-filled, so
 * "pick an engine, press Create" is still two clicks.
 */
function CreateDatabaseDialog({
  engines,
  defaultTls,
  onCancel,
  onCreate,
}: {
  engines: Engine[];
  defaultTls: boolean;
  onCancel: () => void;
  onCreate: (engine: Engine, name: string, version: string, tls: boolean, opts: { flavor?: string; ttlMinutes?: number }) => void;
}) {
  const [engineId, setEngineId] = useState(engines[0]?.id ?? "postgres");
  const engine = engines.find((e) => e.id === engineId) ?? engines[0];
  const [name, setName] = useState(defaultNameFor(engineId));
  const [nameTouched, setNameTouched] = useState(false);
  const [version, setVersion] = useState(engine?.defaultVersion ?? "");
  const [flavor, setFlavor] = useState(engine?.flavors[0]?.id ?? "");
  const [ttl, setTtl] = useState("");
  const [tls, setTls] = useState(defaultTls);

  function pickEngine(id: string) {
    const next = engines.find((e) => e.id === id);
    if (!next) return;
    setEngineId(id);
    setVersion(next.defaultVersion);
    setFlavor(next.flavors[0]?.id ?? "");
    if (!nameTouched) setName(defaultNameFor(id));
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  if (!engine) return null;

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="create-title">
        <div className="modal-head">
          <h3 id="create-title">New database</h3>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onCreate(engine, name.trim() || defaultNameFor(engine.id), version, tls && engine.tlsSupported, {
              flavor: flavor || undefined,
              ttlMinutes: ttl ? Number(ttl) : undefined,
            });
          }}
        >
          <div className="modal-body">
            <div className="form-row">
              <span className="form-label">Engine</span>
              <div className="engine-picker" role="radiogroup">
                {engines.map((e) => (
                  <button
                    type="button"
                    key={e.id}
                    role="radio"
                    aria-checked={e.id === engineId}
                    className={`engine-option ${e.id === engineId ? "selected" : ""}`}
                    onClick={() => pickEngine(e.id)}
                  >
                    <span className="engine-option-name">{e.displayName}</span>
                    <span className="engine-option-hint">{ENGINE_HINTS[e.id] ?? ""}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="form-grid">
              <label className="form-row">
                <span className="form-label">Name</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameTouched(true);
                  }}
                  autoFocus
                />
              </label>
              <label className="form-row">
                <span className="form-label">Version</span>
                <select value={version} onChange={(e) => setVersion(e.target.value)}>
                  {engine.versions.map((v) => (
                    <option key={v} value={v}>
                      {v}
                      {v === engine.defaultVersion ? " (default)" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {engine.flavors.length > 1 && (
              <div className="form-row">
                <span className="form-label">Extensions</span>
                <div className="flavor-grid" role="radiogroup">
                  {engine.flavors.map((f) => (
                    <button
                      type="button"
                      key={f.id}
                      role="radio"
                      aria-checked={flavor === f.id}
                      className={`flavor-option ${flavor === f.id ? "selected" : ""}`}
                      onClick={() => setFlavor(f.id)}
                    >
                      <span className="flavor-label">{f.label}</span>
                      <span className="flavor-desc">{f.description}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="form-grid">
              <label className="form-row">
                <span className="form-label">Lifetime</span>
                <select value={ttl} onChange={(e) => setTtl(e.target.value)}>
                  <option value="">Keep until deleted</option>
                  <option value="60">Delete after 1 hour</option>
                  <option value="480">Delete after 8 hours</option>
                  <option value="1440">Delete after 1 day</option>
                  <option value="10080">Delete after 7 days</option>
                </select>
              </label>
              <div className="form-row">
                <span className="form-label">Encryption</span>
                <label className="checkbox-row" title={engine.tlsSupported ? "" : `TLS isn't available for ${engine.displayName} yet.`}>
                  <input type="checkbox" checked={tls && engine.tlsSupported} disabled={!engine.tlsSupported} onChange={(e) => setTls(e.target.checked)} />
                  {engine.tlsSupported ? "Require TLS" : "TLS not available"}
                </label>
              </div>
            </div>
          </div>
          <div className="modal-actions">
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="primary">
              Create database
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [instances, setInstances] = useState<Instance[] | null>(null);
  const [engines, setEngines] = useState<Engine[]>([]);
  const [creating, setCreating] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [defaultTls, setDefaultTls] = useState(false);
  const [query, setQuery] = useState("");
  const [engineFilter, setEngineFilter] = useState("all");
  const navigate = useNavigate();
  const toast = useToast();

  async function refresh() {
    try {
      setInstances(await api.listInstances());
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "error");
    }
  }

  useEffect(() => {
    api.listEngines().then(setEngines).catch((err) => toast.push(err.message, "error"));
    api.getDeploymentSettings().then((s) => setDefaultTls(s.defaultTls)).catch(() => undefined);
    refresh();
    const interval = setInterval(refresh, 4000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createInstance(engine: Engine, name: string, version: string, tls: boolean, opts: { flavor?: string; ttlMinutes?: number }) {
    setDialogOpen(false);
    setCreating(true);
    try {
      const instance = await api.createInstance(name, engine.id, version, tls, opts);
      navigate(`/instances/${instance.id}`);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCreating(false);
    }
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (instances ?? []).filter(
      (i) => (engineFilter === "all" || i.engine === engineFilter) && (!q || i.name.toLowerCase().includes(q) || i.id.startsWith(q))
    );
  }, [instances, query, engineFilter]);

  const running = instances?.filter((i) => i.status === "running").length ?? 0;
  const ephemeral = instances?.filter((i) => i.expiresAt).length ?? 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Databases</h1>
          <p className="page-sub">
            {instances === null
              ? "Loading…"
              : `${instances.length} database${instances.length === 1 ? "" : "s"} · ${running} running${ephemeral ? ` · ${ephemeral} expiring` : ""}`}
          </p>
        </div>
        <div className="header-actions">
          <button className="primary" onClick={() => setDialogOpen(true)} disabled={creating || engines.length === 0}>
            {creating ? (
              <>
                <span className="spinner" /> Creating…
              </>
            ) : (
              "New database"
            )}
          </button>
        </div>
      </div>

      {dialogOpen && engines.length > 0 && (
        <CreateDatabaseDialog engines={engines} defaultTls={defaultTls} onCancel={() => setDialogOpen(false)} onCreate={createInstance} />
      )}

      {instances === null ? (
        <div className="skeleton" style={{ height: 160 }} />
      ) : instances.length === 0 ? (
        <div className="empty-state">
          <h2>No databases yet</h2>
          <p>Create a Postgres, MySQL, MongoDB, Redis or ClickHouse database. You'll have a connection URL in about ten seconds.</p>
          <button className="primary" onClick={() => setDialogOpen(true)} disabled={engines.length === 0}>
            New database
          </button>
        </div>
      ) : (
        <div className="table-card">
          <div className="table-toolbar">
            <input
              type="search"
              className="search"
              placeholder="Filter by name or ID"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter databases"
            />
            <select value={engineFilter} onChange={(e) => setEngineFilter(e.target.value)} aria-label="Engine">
              <option value="all">All engines</option>
              {engines.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.displayName}
                </option>
              ))}
            </select>
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Engine</th>
                <th>Status</th>
                <th>Endpoint</th>
                <th>Expires</th>
                <th className="right">Created</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((instance) => (
                <tr key={instance.id} onClick={() => navigate(`/instances/${instance.id}`)} className="row-link">
                  <td>
                    <div className="cell-primary">{instance.name}</div>
                    <div className="cell-secondary mono">
                      {instance.id.slice(0, 8)}
                      {instance.parentId && <span className="pill pill-muted">branch</span>}
                    </div>
                  </td>
                  <td>
                    <div className="cell-primary">
                      {engineLabel(instance.engine)} {instance.version}
                    </div>
                    {instance.flavor && instance.flavor !== "standard" && <div className="cell-secondary">{instance.flavor}</div>}
                  </td>
                  <td>
                    <span className={`status status-${instance.status}`}>{instance.status}</span>
                  </td>
                  <td className="mono">{instance.connection ? `${instance.connection.host}:${instance.connection.port}` : "—"}</td>
                  <td>{instance.expiresAt ? <span className="pill pill-warn">{formatRelative(instance.expiresAt)}</span> : <span className="muted">—</span>}</td>
                  <td className="right muted" title={new Date(instance.createdAt).toLocaleString()}>
                    {formatAgo(instance.createdAt)}
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted" style={{ textAlign: "center", padding: 28 }}>
                    No databases match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
