import { useCallback, useEffect, useState } from "react";
import { api, type PersonalToken } from "../lib/api";
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmDialog";

type Client = "claude" | "cursor" | "other";

/**
 * Personal access tokens + the MCP setup for each AI client. The token is
 * shown exactly once; the snippets fill it in automatically while it's on
 * screen, and show a placeholder afterward.
 */
export function AccessTokensPanel() {
  const toast = useToast();
  const confirm = useConfirm();
  const [tokens, setTokens] = useState<PersonalToken[]>([]);
  const [name, setName] = useState("");
  const [readOnly, setReadOnly] = useState(true);
  const [minting, setMinting] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [client, setClient] = useState<Client>("claude");

  const refresh = useCallback(() => {
    api.listPersonalTokens().then(setTokens).catch(() => undefined);
  }, []);
  useEffect(refresh, [refresh]);

  // The MCP endpoint, as reachable from wherever this UI is being viewed.
  const mcpUrl = `${window.location.origin}/api/mcp`;
  const token = fresh ?? "<your token>";

  const snippets: Record<Client, { label: string; code: string; note: string }> = {
    claude: {
      label: "Claude Code",
      code: `claude mcp add --transport http wharf ${mcpUrl} \\\n  --header "Authorization: Bearer ${token}"`,
      note: "Run once in a terminal. Then ask Claude to list your databases, describe a schema, or spin up a throwaway Postgres.",
    },
    cursor: {
      label: "Cursor",
      code: JSON.stringify({ mcpServers: { wharf: { url: mcpUrl, headers: { Authorization: `Bearer ${token}` } } } }, null, 2),
      note: "Add to ~/.cursor/mcp.json (or .cursor/mcp.json in a project).",
    },
    other: {
      label: "Any MCP client",
      code: `URL:     ${mcpUrl}\nHeader:  Authorization: Bearer ${token}\nTransport: Streamable HTTP`,
      note: "Works with any client that speaks MCP over Streamable HTTP.",
    },
  };

  async function mint() {
    setMinting(true);
    try {
      const res = await api.mintPersonalToken(name.trim(), readOnly);
      setFresh(res.token);
      setName("");
      refresh();
    } catch (err) {
      toast.push(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setMinting(false);
    }
  }

  async function revoke(t: PersonalToken) {
    const ok = await confirm({
      title: "Revoke this token?",
      description: `Anything using "${t.name ?? "unnamed token"}" (an AI agent, a script, the CLI) loses access immediately.`,
      confirmLabel: "Revoke",
      danger: true,
    });
    if (!ok) return;
    await api.revokePersonalToken(t.id).catch((err) => toast.push(err.message, "error"));
    refresh();
  }

  const s = snippets[client];
  return (
    <section className="panel">
      <h2>Access tokens &amp; AI agents</h2>
      <p className="empty" style={{ marginBottom: 12 }}>
        A personal token acts as you, for the CLI, scripts, and MCP clients like Claude Code and Cursor. Read-only tokens can browse and
        query (the database itself enforces it) but never change anything, and agents using one never even see the write tools.
      </p>

      <div className="schedule-row">
        <label>
          Name
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. claude-code" disabled={minting} />
        </label>
        <label className="checkbox-row" style={{ alignSelf: "flex-end", marginBottom: 6 }}>
          <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} disabled={minting} />
          Read-only
        </label>
        <button className="primary" onClick={mint} disabled={minting}>
          {minting ? "Creating…" : "Create token"}
        </button>
      </div>

      {fresh && (
        <div className="token-reveal">
          <strong>Copy this token now. It won't be shown again.</strong>
          <div className="copy-row" style={{ marginTop: 8 }}>
            <code>{fresh}</code>
            <button
              onClick={() => {
                navigator.clipboard.writeText(fresh);
                toast.push("Copied.", "success");
              }}
            >
              Copy
            </button>
          </div>
        </div>
      )}

      <h3 style={{ marginTop: 20, marginBottom: 6, fontSize: 14 }}>Connect an AI agent</h3>
      <div className="segmented" role="tablist">
        {(Object.keys(snippets) as Client[]).map((c) => (
          <button key={c} role="tab" aria-selected={client === c} className={client === c ? "active" : ""} onClick={() => setClient(c)}>
            {snippets[c].label}
          </button>
        ))}
      </div>
      <pre className="code-block">{s.code}</pre>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
        <button
          onClick={() => {
            navigator.clipboard.writeText(s.code);
            toast.push("Copied.", "success");
          }}
        >
          Copy
        </button>
        <span className="empty">{s.note}</span>
      </div>

      {tokens.length > 0 && (
        <table className="instance-table" style={{ marginTop: 20 }}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Access</th>
              <th>Created</th>
              <th>Last used</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id}>
                <td>{t.name ?? <span className="empty">(unnamed)</span>}</td>
                <td>{t.readOnly ? "read-only" : "full"}</td>
                <td>{new Date(t.createdAt).toLocaleString()}</td>
                <td>{t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString() : "never"}</td>
                <td>
                  <button className="ghost" onClick={() => revoke(t)}>
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
