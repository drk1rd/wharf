#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { Command } from "commander";

const API_URL = process.env.WHARF_API_URL ?? "http://localhost:8080";
const TOKEN = process.env.WHARF_TOKEN;

// Overridable so tests can point this at an isolated temp dir instead of a
// real user's home directory — same reasoning as WHARF_DATA_DIR on the
// control plane.
const CONFIG_DIR = process.env.WHARF_CONFIG_DIR ?? path.join(os.homedir(), ".wharf");
const SESSION_FILE = path.join(CONFIG_DIR, "sessions.json");

// Sessions are keyed by API URL, not a single slot — running against more
// than one self-hosted Wharf (or hosted + a local one) shouldn't mean
// logging in again every time you point the CLI somewhere else.
function loadSessions() {
  try {
    return JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
  } catch {
    return {};
  }
}

function writeSessions(sessions) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(SESSION_FILE, JSON.stringify(sessions, null, 2), { mode: 0o600 });
  fs.chmodSync(SESSION_FILE, 0o600); // in case the file already existed with looser permissions
}

function saveSession(cookie, email) {
  const sessions = loadSessions();
  sessions[API_URL] = { cookie, email };
  writeSessions(sessions);
}

function clearSession() {
  const sessions = loadSessions();
  delete sessions[API_URL];
  writeSessions(sessions);
}

function currentSession() {
  return loadSessions()[API_URL] ?? null;
}

/**
 * WHARF_TOKEN — an explicit, deliberate credential set for this one
 * invocation — always wins over a session saved by a previous `wharf
 * login`. A forgotten login session silently overriding an explicit token
 * meant for CI/automation would be a much worse failure mode than the
 * reverse.
 */
async function request(reqPath, init) {
  const session = TOKEN ? null : currentSession();
  const res = await fetch(`${API_URL}/api${reqPath}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(TOKEN ? { "x-wharf-token": TOKEN } : session ? { cookie: session.cookie } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    const message = body.error ?? `request failed: ${res.status}`;
    if (res.status === 401) {
      throw new Error(`${message} — run \`wharf login\` or set WHARF_TOKEN`);
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined;
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/plain")) return res.text();
  return res.json();
}

/** Login/signup only — needs the raw Set-Cookie header, which request() doesn't expose. */
async function authAction(authPath, body) {
  const res = await fetch(`${API_URL}/api${authPath}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const responseBody = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(responseBody.error ?? `request failed: ${res.status}`);
  }
  const setCookie = res.headers.get("set-cookie");
  if (!setCookie) {
    throw new Error("server didn't return a session — is WHARF_API_URL pointed at a real Wharf control plane?");
  }
  return { user: responseBody, cookie: setCookie.split(";")[0] };
}

function promptText(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/** Masks input as it's typed. Falls back to a plain (unmasked) prompt when stdin isn't a TTY — piped/CI input has no terminal to mask against anyway. */
function promptHidden(question) {
  if (!process.stdin.isTTY) return promptText(question);
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let input = "";
    const onData = (char) => {
      switch (char) {
        case "\n":
        case "\r":
        case "": // Ctrl-D
          stdin.setRawMode(wasRaw);
          stdin.pause();
          stdin.removeListener("data", onData);
          process.stdout.write("\n");
          resolve(input);
          break;
        case "": // Ctrl-C
          process.stdout.write("\n");
          process.exit(130);
          break;
        case "": // backspace
        case "\b":
          input = input.slice(0, -1);
          break;
        default:
          input += char;
      }
    };
    stdin.on("data", onData);
  });
}

function warnIfTokenSet() {
  if (TOKEN) {
    console.log("Note: WHARF_TOKEN is set in this environment and takes precedence over this session while it's set.");
  }
}

async function pollUntilSettled(id, timeoutSeconds = 240) {
  for (let i = 0; i < timeoutSeconds; i++) {
    const instance = await request(`/instances/${id}`);
    if (instance.status === "running" || instance.status === "error") return instance;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("timed out waiting for instance to become ready");
}

const ENGINE_ALIASES = { pg: "postgres", postgresql: "postgres", mongo: "mongodb", ch: "clickhouse", mariadb: "mysql" };

/** "30m", "2h", "7d", "90" (minutes) → minutes. */
function parseDuration(value) {
  const m = /^(\d+)\s*([mhd]?)$/i.exec(String(value).trim());
  if (!m) throw new Error(`can't read "${value}" as a duration — try 30m, 2h or 7d`);
  const n = Number(m[1]);
  const unit = (m[2] || "m").toLowerCase();
  return unit === "d" ? n * 1440 : unit === "h" ? n * 60 : n;
}

/** Accepts an instance id or its name, like every other command. */
async function resolve(ref) {
  const instances = await request("/instances");
  const byId = instances.find((i) => i.id === ref || i.id.startsWith(ref));
  if (byId) return byId;
  const byName = instances.filter((i) => i.name === ref);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) throw new Error(`more than one database is named "${ref}" — use its id`);
  throw new Error(`no database "${ref}" — see \`wharf list\``);
}

const json = () => program.opts().json;
function out(data, human) {
  if (json()) console.log(JSON.stringify(data, null, 2));
  else human(data);
}

function relative(iso) {
  const mins = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (mins <= 1) return "soon";
  if (mins < 60) return `in ${mins}m`;
  const h = Math.round(mins / 60);
  return h < 48 ? `in ${h}h` : `in ${Math.round(h / 24)}d`;
}

/** The web UI's address: WHARF_WEB_URL, else the API URL with :8080 swapped for the web container's :5173. */
function webUrl() {
  if (process.env.WHARF_WEB_URL) return process.env.WHARF_WEB_URL.replace(/\/+$/, "");
  return API_URL.replace(/:8080\b/, ":5173").replace(/\/+$/, "");
}

async function openInBrowser(url) {
  const { spawn } = await import("node:child_process");
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
}

function printTable(rows) {
  if (rows.length === 0) return;
  const cols = Object.keys(rows[0]);
  const cell = (v) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const widths = cols.map((c) => Math.min(48, Math.max(c.length, ...rows.map((r) => cell(r[c]).length))));
  const line = (vals) => vals.map((v, i) => cell(v).slice(0, widths[i]).padEnd(widths[i])).join("  ");
  console.log(line(cols));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  for (const r of rows) console.log(line(cols.map((c) => r[c])));
}

const program = new Command();
program
  .name("wharf")
  .description("Databases on your own server: create, branch, query and connect from the terminal.")
  .version("0.2.0")
  .option("--json", "machine-readable output");

program
  .command("login")
  .description("sign in with an email/password account (session stored locally, scoped to WHARF_API_URL)")
  .option("-e, --email <email>", "account email (or set WHARF_EMAIL)")
  .option("-p, --password <password>", "account password (or set WHARF_PASSWORD) — prefer the interactive prompt on a shared machine")
  .action(async (opts) => {
    const email = opts.email ?? process.env.WHARF_EMAIL ?? (await promptText("Email: "));
    const password = opts.password ?? process.env.WHARF_PASSWORD ?? (await promptHidden("Password: "));
    const { user, cookie } = await authAction("/auth/login", { email, password });
    saveSession(cookie, user.email);
    console.log(`Signed in as ${user.email}${user.isSuperadmin ? " (superadmin)" : ""}.`);
    warnIfTokenSet();
  });

program
  .command("signup")
  .description("create a new account — the very first account on a fresh instance becomes its superadmin")
  .option("-e, --email <email>", "account email (or set WHARF_EMAIL)")
  .option("-p, --password <password>", "account password, min 8 characters (or set WHARF_PASSWORD)")
  .action(async (opts) => {
    const email = opts.email ?? process.env.WHARF_EMAIL ?? (await promptText("Email: "));
    const password = opts.password ?? process.env.WHARF_PASSWORD ?? (await promptHidden("Password (min 8 characters): "));
    const { user, cookie } = await authAction("/auth/signup", { email, password });
    saveSession(cookie, user.email);
    console.log(
      user.isSuperadmin
        ? `Account created — this is the superadmin account for this instance. Signed in as ${user.email}.`
        : `Account created. Signed in as ${user.email}.`
    );
    warnIfTokenSet();
  });

program
  .command("logout")
  .description("sign out and forget the locally stored session for this WHARF_API_URL")
  .action(async () => {
    if (currentSession()) {
      await request("/auth/logout", { method: "POST" }).catch(() => undefined);
    }
    clearSession();
    console.log("Signed out.");
  });

program
  .command("whoami")
  .description("show which credential is currently authenticating CLI commands")
  .action(async () => {
    if (TOKEN) {
      if (TOKEN.startsWith("wpat_")) {
        const me = await request("/auth/me").catch(() => null);
        console.log(me ? `${me.email} (personal access token)` : "Authenticated via a personal access token.");
      } else if (TOKEN.startsWith("wst_")) {
        console.log("Authenticated via an instance-scoped token.");
      } else {
        console.log("Authenticated via WHARF_TOKEN (admin/service credential).");
      }
      return;
    }
    if (!currentSession()) {
      console.log("Not signed in. Run `wharf login` (or `wharf signup` on a fresh instance).");
      return;
    }
    const me = await request("/auth/me");
    console.log(`${me.email}${me.isSuperadmin ? " (superadmin)" : ""}`);
  });

program
  .command("create <engine>")
  .description("create a database: postgres, mysql, mongodb, redis, clickhouse")
  .option("-n, --name <name>", "database name")
  .option("-v, --version <version>", "engine version")
  .option("-f, --flavor <flavor>", "Postgres extensions: pgvector, postgis, timescaledb")
  .option("-t, --ttl <duration>", "delete automatically after e.g. 30m, 2h, 7d")
  .option("--tls", "encrypt connections (Postgres, MySQL, MongoDB)")
  .option("--no-seed", "start empty instead of with a few sample rows")
  .option("--env", "print only DATABASE_URL=... (for `>> .env`)")
  .action(async (engineArg, opts) => {
    const engine = ENGINE_ALIASES[engineArg.toLowerCase()] ?? engineArg.toLowerCase();
    const created = await request("/instances", {
      method: "POST",
      body: JSON.stringify({
        engine,
        name: opts.name,
        version: opts.version,
        flavor: opts.flavor,
        tls: opts.tls ? true : undefined,
        ttlMinutes: opts.ttl ? parseDuration(opts.ttl) : undefined,
      }),
    });
    if (!opts.env && !json()) process.stderr.write(`Creating ${created.name}…`);
    const started = Date.now();
    const settled = await pollUntilSettled(created.id);
    if (settled.status === "error") {
      if (!opts.env && !json()) process.stderr.write("\n");
      console.error(`Failed: ${settled.error}`);
      process.exitCode = 1;
      return;
    }
    if (opts.env) {
      console.log(`DATABASE_URL=${settled.connection.connectionString}`);
      return;
    }
    out(settled, (i) => {
      process.stderr.write(` ready in ${Math.round((Date.now() - started) / 1000)}s\n`);
      console.log(`  name:   ${i.name}${i.flavor && i.flavor !== "standard" ? ` (${i.flavor})` : ""}`);
      console.log(`  id:     ${i.id}`);
      if (i.expiresAt) console.log(`  expires ${relative(i.expiresAt)}`);
      console.log(`\nDATABASE_URL=${i.connection.connectionString}`);
    });
  });

program
  .command("list")
  .alias("ls")
  .description("list your databases")
  .action(async () => {
    const instances = await request("/instances");
    out(instances, (list) => {
      if (list.length === 0) {
        console.log("No databases yet. Create one with: wharf create postgres");
        return;
      }
      printTable(
        list.map((i) => ({
          name: i.name,
          engine: `${i.engine} ${i.version}${i.flavor && i.flavor !== "standard" ? ` +${i.flavor}` : ""}`,
          status: i.status,
          port: i.connection?.port ?? "",
          expires: i.expiresAt ? relative(i.expiresAt) : "",
          id: i.id.slice(0, 8),
        }))
      );
    });
  });

program
  .command("url <database>")
  .description("print a database's connection URL")
  .option("-b, --browse", "open it in the web UI too")
  .action(async (ref, opts) => {
    const instance = await resolve(ref);
    if (!instance.connection) {
      console.error(`${instance.name} is ${instance.status}, no connection info yet.`);
      process.exitCode = 1;
      return;
    }
    console.log(instance.connection.connectionString);
    if (opts.browse) await openInBrowser(`${webUrl()}/instances/${instance.id}`);
  });

program
  .command("env <database>")
  .description("print DATABASE_URL=... for a .env file")
  .option("-k, --key <name>", "variable name", "DATABASE_URL")
  .action(async (ref, opts) => {
    const instance = await resolve(ref);
    if (!instance.connection) throw new Error(`${instance.name} is ${instance.status}`);
    console.log(`${opts.key}=${instance.connection.connectionString}`);
  });

program
  .command("open <database>")
  .description("open a database in the web UI")
  .action(async (ref) => {
    const instance = await resolve(ref);
    const url = `${webUrl()}/instances/${instance.id}`;
    console.log(url);
    await openInBrowser(url);
  });

program
  .command("query <database> <query>")
  .alias("q")
  .description("run a query (read-only unless --write). SQL, a Redis command, or Mongo JSON {collection, filter}")
  .option("-w, --write", "allow writes")
  .action(async (ref, query, opts) => {
    const instance = await resolve(ref);
    const result = await request(`/instances/${instance.id}/browse/query`, {
      method: "POST",
      body: JSON.stringify({ query, readOnly: !opts.write }),
    });
    out(result, (r) => {
      const rows = r.rows.map((row) => (row && typeof row === "object" && !Array.isArray(row) ? row : { value: row }));
      if (rows.length === 0) console.log(`(${r.rowCount ?? 0} rows)`);
      else {
        printTable(rows);
        console.log(`\n(${r.rowCount} row${r.rowCount === 1 ? "" : "s"})`);
      }
    });
  });

program
  .command("branch <database>")
  .description("copy a database's current data into a new, independent database")
  .option("-n, --name <name>", "branch name")
  .option("-t, --ttl <duration>", "delete the branch automatically after e.g. 2h, 7d")
  .option("--env", "print only DATABASE_URL=...")
  .action(async (ref, opts) => {
    const source = await resolve(ref);
    if (!opts.env && !json()) process.stderr.write(`Branching ${source.name}…`);
    const branch = await request(`/instances/${source.id}/branches`, {
      method: "POST",
      body: JSON.stringify({ name: opts.name, ttlMinutes: opts.ttl ? parseDuration(opts.ttl) : undefined }),
    });
    if (opts.env) return console.log(`DATABASE_URL=${branch.connection.connectionString}`);
    out(branch, (b) => {
      process.stderr.write(" done\n");
      console.log(`  name:   ${b.name}`);
      if (b.expiresAt) console.log(`  expires ${relative(b.expiresAt)}`);
      console.log(`\nDATABASE_URL=${b.connection.connectionString}`);
    });
  });

program
  .command("ttl <database> <duration>")
  .description("set when a database deletes itself (e.g. 2h, 7d), or `forever` to keep it")
  .action(async (ref, duration) => {
    const instance = await resolve(ref);
    const ttlMinutes = duration === "forever" ? null : parseDuration(duration);
    const updated = await request(`/instances/${instance.id}/ttl`, { method: "PATCH", body: JSON.stringify({ ttlMinutes }) });
    out(updated, (u) => console.log(u.expiresAt ? `${u.name} deletes itself ${relative(u.expiresAt)}.` : `${u.name} will be kept.`));
  });

for (const action of ["stop", "start"]) {
  program
    .command(`${action} <database>`)
    .description(action === "stop" ? "stop a database (data and port are kept)" : "start a stopped database")
    .action(async (ref) => {
      const instance = await resolve(ref);
      const updated = await request(`/instances/${instance.id}/${action}`, { method: "POST" });
      out(updated, (u) => console.log(`${u.name}: ${u.status}`));
    });
}

program
  .command("rm <database>")
  .description("delete a database and its backups")
  .option("-y, --yes", "don't ask")
  .action(async (ref, opts) => {
    const instance = await resolve(ref);
    if (!opts.yes && process.stdin.isTTY) {
      const answer = await promptText(`Delete ${instance.name} and all its data? Type its name to confirm: `);
      if (answer !== instance.name) {
        console.log("Not deleted.");
        return;
      }
    }
    await request(`/instances/${instance.id}`, { method: "DELETE" });
    console.log(`Deleted ${instance.name}.`);
  });

program
  .command("backup <database>")
  .description("take a backup now")
  .action(async (ref) => {
    const instance = await resolve(ref);
    const b = await request(`/instances/${instance.id}/backups`, { method: "POST" });
    out(b, () => console.log(`Backed up ${instance.name}: ${b.size_bytes} bytes${b.offsite ? ", copied offsite" : ""}.`));
  });

program
  .command("backups <database>")
  .description("list a database's backups")
  .action(async (ref) => {
    const instance = await resolve(ref);
    const list = await request(`/instances/${instance.id}/backups`);
    out(list, (l) =>
      l.length === 0
        ? console.log("No backups yet.")
        : printTable(l.map((b) => ({ created: new Date(b.created_at).toLocaleString(), bytes: b.size_bytes, offsite: b.offsite ? "yes" : "no", id: b.id })))
    );
  });

program
  .command("insights <database>")
  .description("the most expensive queries a database has run")
  .action(async (ref) => {
    const instance = await resolve(ref);
    const r = await request(`/instances/${instance.id}/insights`);
    out(r, () => {
      if (!r.supported) return console.log(r.reason);
      console.log(`From ${r.source}:\n`);
      printTable(r.queries.map((q) => ({ total_ms: q.totalMs.toFixed(1), calls: q.calls, mean_ms: q.meanMs.toFixed(2), query: q.query.replace(/\s+/g, " ") })));
    });
  });

const token = program.command("token").description("personal access tokens for scripts and AI agents");
token
  .command("create")
  .description("create a token that acts as you")
  .option("-n, --name <name>", "label")
  .option("--read-only", "can browse and query, never change anything")
  .action(async (opts) => {
    const t = await request("/auth/tokens", { method: "POST", body: JSON.stringify({ name: opts.name, readOnly: Boolean(opts.readOnly) }) });
    out(t, () => {
      console.log(t.token);
      console.error("\nShown once. Use it as WHARF_TOKEN, or as an Authorization: Bearer header.");
    });
  });
token
  .command("list")
  .description("list your tokens")
  .action(async () => {
    const list = await request("/auth/tokens");
    out(list, (l) => printTable(l.map((t) => ({ name: t.name ?? "", access: t.readOnly ? "read-only" : "full", last_used: t.lastUsedAt ?? "never", id: t.id }))));
  });
token
  .command("revoke <id>")
  .description("revoke a token")
  .action(async (id) => {
    await request(`/auth/tokens/${id}`, { method: "DELETE" });
    console.log("Revoked.");
  });

program
  .command("mcp")
  .description("connect an AI agent (Claude Code, Cursor, …) to this Wharf over MCP")
  .option("--write", "let the agent create, branch and delete databases (default: read-only)")
  .option("--client <client>", "claude | cursor | other", "claude")
  .action(async (opts) => {
    const t = await request("/auth/tokens", {
      method: "POST",
      body: JSON.stringify({ name: `mcp-${opts.client}`, readOnly: !opts.write }),
    });
    const url = `${API_URL.replace(/\/+$/, "")}/mcp`;
    if (opts.client === "cursor") {
      console.log(JSON.stringify({ mcpServers: { wharf: { url, headers: { Authorization: `Bearer ${t.token}` } } } }, null, 2));
      console.error("\nAdd this to ~/.cursor/mcp.json.");
    } else if (opts.client === "claude") {
      console.log(`claude mcp add --transport http wharf ${url} --header "Authorization: Bearer ${t.token}"`);
      console.error(`\nRun that once. The token is ${opts.write ? "full-access" : "read-only"}; revoke it with \`wharf token revoke ${t.id}\`.`);
    } else {
      console.log(`URL:    ${url}\nHeader: Authorization: Bearer ${t.token}`);
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
