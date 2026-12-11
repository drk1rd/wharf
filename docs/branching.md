# Branches and throwaway databases

## Branches

A branch is a new, independent database that starts as a copy of another one's current data. Use it to try a migration, give a teammate or an agent a sandbox, or debug against real data without touching the original.

```bash
wharf branch orders --name orders-migration
wharf branch orders --ttl 1d          # deletes itself tomorrow
```

Or **Advanced → Backups & branching → Create a branch**, or `POST /api/instances/:id/branches` with `{"name", "ttlMinutes"}`, or the `branch_database` MCP tool.

How it works: Wharf provisions a new database of the same engine, version, flavor and TLS setting, takes a logical backup of the source **while the new one boots**, and restores it into the branch. The source keeps serving traffic throughout. Time is roughly the longer of the dump and the boot, plus the restore: seconds for small databases, minutes for large ones. The branch records its parent and links back to it.

A branch is a full copy, not copy-on-write. It uses its own disk and doesn't share storage with the source, so deleting either never affects the other.

## Throwaway databases (TTL)

Any database can be given a lifetime. When it passes, Wharf deletes the database, its volume and its backups:

```bash
wharf create postgres --ttl 30m
wharf ttl scratch 7d          # extend
wharf ttl scratch forever     # keep it
```

In the UI, pick a **Lifetime** in the create form. The database then shows **deletes itself in 3h**, with a **Keep forever** button. Over the API it's `ttlMinutes` on create (5 to 43200), and `PATCH /api/instances/:id/ttl` with a number or `null`.

Expiry runs on the scheduler tick (every minute by default) and is recorded. Prometheus exposes `wharf_instance_expires_timestamp_seconds`.

## A database per pull request

Branches and TTLs together give every pull request its own database. A GitHub Actions job that branches staging, runs migrations and tests, and lets the branch expire:

```yaml
jobs:
  test:
    runs-on: ubuntu-latest
    env:
      WHARF_API_URL: ${{ secrets.WHARF_API_URL }}
      WHARF_TOKEN: ${{ secrets.WHARF_TOKEN }}   # a personal access token
    steps:
      - uses: actions/checkout@v4
      - name: Branch staging for this PR
        run: npx -y wharfdb branch staging-db --name pr-${{ github.event.number }} --ttl 1d --env >> $GITHUB_ENV
      - run: npm ci && npm run migrate && npm test   # DATABASE_URL is set
```

Your CI runner needs to reach the database's port. If Wharf binds to `127.0.0.1`, use a self-hosted runner on the same network, or Tailscale.

See [the guide](/guides/pr-preview-databases/) for cleanup on merge and posting the URL on the pull request.
