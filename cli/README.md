# wharfdb

The command-line client for [Wharf](https://wharf.drk1rd.com): databases on your own server.

```bash
npx wharfdb login                       # or: npm i -g wharfdb, then `wharf ...`
wharf create postgres --flavor pgvector
wharf create redis --ttl 2h --env >> .env
wharf branch app-db --ttl 1d
wharf q app-db "select count(*) from users"     # read-only unless --write
wharf mcp                                       # connect Claude Code / Cursor
```

Point it at your Wharf with `WHARF_API_URL` (default `http://localhost:8080`). Authenticate with
`wharf login`, or set `WHARF_TOKEN` to a personal access token (`wharf token create`).

Every command takes a database name or id. Add `--json` for machine-readable output.

Docs: https://wharf.drk1rd.com/docs/cli/
