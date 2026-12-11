# CLI

```bash
npm install -g wharfdb     # then: wharf ...
npx wharfdb ...            # or without installing
```

Point it at your Wharf with `WHARF_API_URL` (default `http://localhost:8080`), then sign in:

```bash
export WHARF_API_URL=https://wharf.example.com   # the web address works; so does http://host:8080
wharf login            # prompts for email and password; session saved in ~/.wharf (0600)
```

For scripts and CI, set `WHARF_TOKEN` to a personal access token (`wharf token create`) instead. A token always takes precedence over a saved login.

Every command takes a database **name or id**, and `--json` gives machine-readable output.

## Databases

```bash
wharf create postgres                        # pg, mysql, mongo, redis, ch also work
wharf create postgres --flavor pgvector      # or postgis, timescaledb
wharf create redis --ttl 2h                  # deletes itself in 2 hours (30m, 2h, 7d)
wharf create mysql --name orders --tls
wharf create postgres --env >> .env          # prints only DATABASE_URL=...
wharf ls
wharf url orders                             # the connection URL
wharf url orders --browse                    # ...and open it in the web UI
wharf env orders --key ORDERS_DB_URL         # ORDERS_DB_URL=...
wharf open orders                            # web UI
wharf stop orders && wharf start orders      # same port, same URL
wharf ttl scratch 1d                         # or: wharf ttl scratch forever
wharf rm scratch                             # asks you to type the name; -y to skip
```

## Data

```bash
wharf q orders "select count(*) from orders"                 # read-only, enforced by the database
wharf q orders "update orders set paid = true" --write
wharf q cache "HGETALL user:1"
wharf q events '{"collection": "events", "filter": {"type": "signup"}, "limit": 20}'
wharf insights orders                                         # slowest queries
```

## Branches and backups

```bash
wharf branch orders --name orders-migration --ttl 1d
wharf backup orders
wharf backups orders
```

## Tokens and agents

```bash
wharf token create --name ci                # full access
wharf token create --name analyst --read-only
wharf token list
wharf token revoke <id>
wharf mcp                                   # set up Claude Code with a read-only token
```

## Accounts

```bash
wharf signup      # the first account on a fresh Wharf becomes superadmin
wharf login
wharf whoami
wharf logout
```

`WHARF_EMAIL` and `WHARF_PASSWORD` work for non-interactive login. `WHARF_WEB_URL` sets where `open` and `--browse` go. The default is the API URL with `:8080` replaced by `:5173`.
