# Security

Wharf controls Docker on the host it runs on. Treat access to Wharf like SSH access to that machine: only give it to people you'd trust with that.

## Accounts and roles

- A fresh Wharf does nothing until a **superadmin** account is created on its first screen. There's no anonymous mode.
- Later accounts are regular users. They see and manage only the databases they created. Superadmins see everything and manage users in **Settings → Users**.
- Passwords are hashed with scrypt. Sessions are random 256-bit tokens in an `HttpOnly`, `SameSite=Lax` cookie, `Secure` when `WHARF_COOKIE_SECURE=true`. They expire after 30 days.
- A database's existence isn't leaked: someone without access gets a 404, not a 403.

## Tokens

| Token | Prefix | Acts as | Use it for |
|---|---|---|---|
| Personal access token | `wpat_` | you; can be **read-only** | the CLI, scripts, MCP clients |
| Instance token | `wst_` | one database; `read` or `write` | an app or CI job that should touch only that database |
| `WHARF_TOKEN` | any | admin | automation that manages the whole deployment |

Send any of them as `Authorization: Bearer <token>` or `x-wharf-token: <token>`. Only a SHA-256 hash of personal and instance tokens is stored, so each is shown once. Revocation is immediate, and deleting a user revokes their tokens.

**Read-only means read-only.** A read-only credential is refused on every mutating route by a global check, in addition to each route's own check. Its queries run through the engine's own read-only mode: Postgres `READ ONLY` transactions over the extended query protocol, MySQL read-only transactions plus a statement allowlist, ClickHouse `readonly=1`, a Redis read-command allowlist, and MongoDB `find()`. The same path runs **Ask your data**, so a model can't be talked into writing, whatever SQL it produces.

## Network exposure

Each database publishes one port from `WHARF_PORT_RANGE` on `WHARF_BIND_ADDRESS`:

- `0.0.0.0` (default): reachable by anything that can reach the host, protected by a random 24-character password per database and, if enabled, TLS. Restrict the range with your firewall or security group.
- `127.0.0.1`: reachable only from the host. Clients connect over SSH tunnels, Tailscale or WireGuard. The control plane still reaches databases over the private `wharf` Docker network.

The web UI and API should sit behind HTTPS (see [Install](/docs/install/#https-and-a-domain)). Database traffic doesn't go through that proxy.

## TLS for database connections

Postgres, MySQL and MongoDB can require TLS, chosen when a database is created (the deployment default is in Settings). Wharf creates its own CA on first use and issues each database a certificate for the public host. Connection strings ask for encryption (`sslmode=require` and equivalents). Download the CA from Settings to verify certificates fully. Redis and ClickHouse don't support TLS in Wharf yet.

## Audit log

Every mutating action is recorded against the database with who did it: create, delete, resize, stop, start, TTL changes, backups, restores, downloads, token mint and revoke, imports, queries from the editor, and every MCP write. Entries survive the database being deleted.

## Reporting a vulnerability

Please don't open a public issue. See [SECURITY.md](https://github.com/drk1rd/wharf/blob/main/SECURITY.md).
