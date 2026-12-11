import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type Engine, type Instance } from "../lib/api";
import { useToast } from "../components/Toast";
import { formatRelative } from "../lib/format";

// One consistent glyph for every engine card, not a set of five per-engine
// mini-logos — trying to hand-draw five brand-accurate marks risks looking
// worse than no icon at all, and a single restrained "database" glyph
// (the standard stacked-cylinder shape) reads as considered without
// reaching for personality the cards don't need.
function DbIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v12c0 1.66 3.58 3 8 3s8-1.34 8-3V6" />
      <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
    </svg>
  );
}

function defaultNameFor(engineId: string): string {
  return `${engineId}-${Date.now()}`;
}

/**
 * Opens on an engine card click when Auto is off — a real create form
 * (name, version, TLS) rather than only ever accepting an auto-generated
 * name. Kept intentionally small: three fields, no resource sizing here
 * (that's a post-create resize on the instance page, already live) — this
 * is "name it and pick a version," not a full provisioning wizard.
 */
function CreateInstanceModal({
  engine,
  defaultTls,
  onCancel,
  onCreate,
}: {
  engine: Engine;
  defaultTls: boolean;
  onCancel: () => void;
  onCreate: (name: string, version: string, tls: boolean, opts: { flavor?: string; ttlMinutes?: number }) => void;
}) {
  const [name, setName] = useState(defaultNameFor(engine.id));
  const [version, setVersion] = useState(engine.defaultVersion);
  const [tls, setTls] = useState(defaultTls && engine.tlsSupported);
  const [flavor, setFlavor] = useState(engine.flavors[0]?.id ?? "");
  const [ttl, setTtl] = useState<string>("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    onCreate(name.trim() || defaultNameFor(engine.id), version, tls, {
      flavor: flavor || undefined,
      ttlMinutes: ttl ? Number(ttl) : undefined,
    });
  }

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h3>New {engine.displayName} instance</h3>
        <form onSubmit={submit}>
          <label className="field-label">
            Name
            <input type="text" className="model-filter" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          {engine.versions.length > 1 && (
            <label className="field-label">
              Version
              <select className="model-filter" value={version} onChange={(e) => setVersion(e.target.value)}>
                {engine.versions.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          {engine.flavors.length > 1 && (
            <div className="field-label">
              Extensions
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
          <label className="field-label">
            Lifetime
            <select className="model-filter" value={ttl} onChange={(e) => setTtl(e.target.value)}>
              <option value="">Keep until I delete it</option>
              <option value="60">Delete after 1 hour</option>
              <option value="480">Delete after 8 hours</option>
              <option value="1440">Delete after 1 day</option>
              <option value="10080">Delete after 7 days</option>
            </select>
          </label>
          <label
            className="checkbox-row"
            style={{ marginBottom: 18, opacity: engine.tlsSupported ? 1 : 0.5 }}
            title={engine.tlsSupported ? "Encrypt the connection with a certificate signed by this deployment's own CA." : "TLS isn't supported for this engine yet."}
          >
            <input type="checkbox" checked={tls} disabled={!engine.tlsSupported} onChange={(e) => setTls(e.target.checked)} />
            Use TLS
          </label>
          <div className="modal-actions">
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="primary">
              Create instance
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
  const [creating, setCreating] = useState<string | null>(null);
  const [configuring, setConfiguring] = useState<Engine | null>(null);
  // One toggle for the whole card grid, not a per-engine option — TLS is a
  // create-time-only choice anyway (see PLAN.md), so a single "use TLS for
  // whatever I create next" switch stays true to the "not that complex"
  // brief while still being overridable per click. Seeded from the
  // deployment default set in Settings/the setup wizard; engines with no
  // TLS support (Redis, ClickHouse) just ignore it.
  const [tlsWanted, setTlsWanted] = useState(false);
  // Auto defaults on: a click still creates instantly with a generated
  // name, exactly like before this feature existed — the target audience
  // for this whole product includes people who just want a URL, not a
  // form to fill out first. Turning it off is what surfaces the create
  // form (name, version, TLS) for anyone who wants to name things
  // themselves. Persisted per-browser since it's a personal preference,
  // not deployment config.
  const [autoMode, setAutoMode] = useState(() => localStorage.getItem("wharf-auto-create") !== "false");
  const navigate = useNavigate();
  const toast = useToast();

  function toggleAutoMode(next: boolean) {
    setAutoMode(next);
    localStorage.setItem("wharf-auto-create", String(next));
  }

  async function refresh() {
    try {
      setInstances(await api.listInstances());
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "error");
    }
  }

  useEffect(() => {
    api.listEngines().then(setEngines).catch((err) => toast.push(err.message, "error"));
    api.getDeploymentSettings().then((s) => setTlsWanted(s.defaultTls)).catch(() => undefined);
    refresh();
    const interval = setInterval(refresh, 3000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function createInstance(engine: Engine, name: string, version: string, tls: boolean, opts: { flavor?: string; ttlMinutes?: number } = {}) {
    setCreating(engine.id);
    try {
      const instance = await api.createInstance(name, engine.id, version, tls, opts);
      await refresh();
      navigate(`/instances/${instance.id}`);
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setCreating(null);
    }
  }

  function handleCardClick(engine: Engine) {
    if (autoMode) {
      createInstance(engine, defaultNameFor(engine.id), engine.defaultVersion, tlsWanted);
    } else {
      setConfiguring(engine);
    }
  }

  const runningCount = instances?.filter((i) => i.status === "running").length ?? 0;
  const tlsCount = instances?.filter((i) => i.tlsEnabled).length ?? 0;

  return (
    <div>
      <div className="hero">
        <h1>Your databases</h1>
        <p>Create a Postgres, MySQL, ClickHouse, MongoDB, or Redis database on your own server, get a connection URL, and work with the data — all in one place.</p>
      </div>

      {instances !== null && instances.length > 0 && (
        <div className="stats-row">
          <div className="metric">
            <span className="metric-label">Databases</span>
            <span className="metric-value">{instances.length}</span>
          </div>
          <div className="metric">
            <span className="metric-label">Running</span>
            <span className="metric-value">{runningCount}</span>
          </div>
          <div className="metric">
            <span className="metric-label">TLS-enabled</span>
            <span className="metric-value">{tlsCount}</span>
          </div>
        </div>
      )}

      <section className="section">
        <div className="section-heading-row">
          <h2>New database</h2>
          <div className="create-mode-controls">
            <label
              className="checkbox-row"
              title={autoMode ? "Click a card to create instantly with a generated name." : "Click a card to name it and pick a version first."}
            >
              <input type="checkbox" checked={autoMode} onChange={(e) => toggleAutoMode(e.target.checked)} />
              Auto
            </label>
            <label className="checkbox-row tls-toggle" title="Encrypt the connection with a certificate signed by this deployment's own CA. Not every engine supports it yet.">
              <input type="checkbox" checked={tlsWanted} onChange={(e) => setTlsWanted(e.target.checked)} />
              Use TLS
            </label>
          </div>
        </div>
        <div className="engine-cards">
          {engines.length === 0
            ? [0, 1].map((i) => <div key={i} className="engine-card skeleton" style={{ height: 78 }} />)
            : engines.map((engine) => (
                <button
                  key={engine.id}
                  className="engine-card"
                  onClick={() => handleCardClick(engine)}
                  disabled={creating !== null}
                >
                  <span className="engine-icon">
                    <DbIcon />
                  </span>
                  <span className="engine-name">{engine.displayName}</span>
                  <span className="engine-version">
                    {/^\d/.test(engine.defaultVersion) ? `v${engine.defaultVersion}` : engine.defaultVersion}
                    {tlsWanted && !engine.tlsSupported && <span className="engine-no-tls"> · no TLS yet</span>}
                  </span>
                  <span className="engine-cta">
                    {creating === engine.id ? (
                      <>
                        <span className="spinner" /> Creating…
                      </>
                    ) : autoMode ? (
                      "Create instance →"
                    ) : (
                      "Configure →"
                    )}
                  </span>
                </button>
              ))}
        </div>
      </section>

      {configuring && (
        <CreateInstanceModal
          engine={configuring}
          defaultTls={tlsWanted}
          onCancel={() => setConfiguring(null)}
          onCreate={(name, version, tls, opts) => {
            const engine = configuring;
            setConfiguring(null);
            createInstance(engine, name, version, tls, opts);
          }}
        />
      )}

      <section className="section">
        <h2>Instances</h2>
        {instances === null ? (
          <div className="skeleton" style={{ height: 120, borderRadius: "var(--radius)" }} />
        ) : instances.length === 0 ? (
          <div className="empty-block">Nothing here yet — create a database above to get started.</div>
        ) : (
          <table className="instance-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Engine</th>
                <th>Status</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {instances.map((instance) => (
                <tr key={instance.id} onClick={() => navigate(`/instances/${instance.id}`)} className="row-link">
                  <td className="instance-name">
                    {instance.name}
                    {instance.parentId && <span className="pill pill-muted" title="Branched from another database">branch</span>}
                    {instance.expiresAt && (
                      <span className="pill pill-warn" title={`Deletes itself ${new Date(instance.expiresAt).toLocaleString()}`}>
                        expires {formatRelative(instance.expiresAt)}
                      </span>
                    )}
                  </td>
                  <td>
                    {instance.engine} {instance.version}
                    {instance.flavor && instance.flavor !== "standard" && <span className="pill">{instance.flavor}</span>}
                  </td>
                  <td>
                    <span className={`status status-${instance.status}`}>{instance.status}</span>
                  </td>
                  <td>{new Date(instance.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
