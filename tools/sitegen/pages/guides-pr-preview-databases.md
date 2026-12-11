---
title: A database per pull request with GitHub Actions
h1: A database per pull request
description: Branch your staging database for every pull request with Wharf and GitHub Actions, run migrations and tests against real data, and let the branch delete itself.
order: 2
---

Tests against an empty database miss the bugs that matter: the migration that locks a big table, the query that's fine on ten rows and slow on a million. A branch of staging per pull request catches them. Neon and PlanetScale sell this as a cloud feature. With Wharf it runs on your own server.

## What you need

- A Wharf your CI runners can reach, on both the API port and the database port range. GitHub-hosted runners need Wharf on a public address. If you bind databases to `127.0.0.1`, use a self-hosted runner, or Tailscale's GitHub Action.
- A personal access token with write access in a repository secret `WHARF_TOKEN`, and your Wharf's address in `WHARF_API_URL`: the web address (`https://wharf.example.com`) or the control plane directly (`http://host:8080`).

## The workflow

```yaml
name: test
on: pull_request

jobs:
  test:
    runs-on: ubuntu-latest
    env:
      WHARF_API_URL: ${{ secrets.WHARF_API_URL }}
      WHARF_TOKEN: ${{ secrets.WHARF_TOKEN }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }

      - name: Branch staging for this PR
        run: |
          npx -y wharfdb rm pr-${{ github.event.number }} -y 2>/dev/null || true
          npx -y wharfdb branch staging-db \
            --name pr-${{ github.event.number }} --ttl 3d --env >> "$GITHUB_ENV"

      - run: npm ci
      - run: npm run migrate      # against DATABASE_URL, the branch
      - run: npm test
```

`--env` prints `DATABASE_URL=...`, which is appended to `$GITHUB_ENV` so later steps see it. The first `rm` replaces an older branch when the PR gets new commits.

## Clean up on merge

The TTL removes forgotten branches after three days. To remove them as soon as a PR closes:

```yaml
name: cleanup
on:
  pull_request:
    types: [closed]
jobs:
  cleanup:
    runs-on: ubuntu-latest
    steps:
      - run: npx -y wharfdb rm pr-${{ github.event.number }} -y
        env:
          WHARF_API_URL: ${{ secrets.WHARF_API_URL }}
          WHARF_TOKEN: ${{ secrets.WHARF_TOKEN }}
```

## Tips

- **Mask secrets in logs.** The connection URL contains a password. GitHub masks values from `secrets`, but not values your step generates. Add `echo "::add-mask::$DATABASE_URL"` after the branch step if anything prints it.
- **Big staging databases.** Branches are full logical copies. If staging is large, branch a trimmed `staging-ci` copy nightly and branch PRs from that.
- **Slow migrations.** `npx wharfdb insights pr-123` after the tests shows which queries took the most time on real data.
