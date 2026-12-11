---
title: Give Claude Code its own databases, on your own server
h1: Give Claude Code its own databases
description: Connect Claude Code to Wharf over MCP so it can describe schemas, query read-only, and spin up throwaway Postgres, MySQL or Redis databases that delete themselves.
order: 1
---

Coding agents are better when they can look at real data and try things against a real database. Hosted options (Neon, Prisma Postgres, Supabase) give agents databases in someone else's cloud. With Wharf they get them on your server, read-only by default, with every write in an audit log.

## 1. Make a token

In Wharf, open **Settings → Access tokens & AI agents**, name the token `claude-code`, and leave **Read-only** on. Or from a terminal signed in to Wharf:

```bash
npx wharfdb mcp
```

Either gives you a ready-to-run line:

```bash
claude mcp add --transport http wharf https://wharf.example.com/mcp \
  --header "Authorization: Bearer wpat_..."
```

Run it once. `claude mcp list` should show `wharf` as connected.

## 2. Ask about your data

With a read-only token, Claude sees nine tools: `list_databases`, `get_database`, `describe_schema`, `run_query`, `query_insights`, `get_metrics`, `get_logs`, `list_backups` and `list_engines`. Try:

> Which of my databases has the most rows in `orders`, and what are the five slowest queries on it?

Claude calls `list_databases`, `describe_schema` and `run_query`, then `query_insights`. Every query runs inside the database's own read-only mode. A Postgres `READ ONLY` transaction rejects `DELETE`, and `SELECT 1; COMMIT; DROP TABLE` is refused before it runs, so nothing changes whatever SQL the model writes.

## 3. Let it build, safely

For development work, make a second token with **Read-only** off:

```bash
npx wharfdb mcp --write
```

Now Claude also has `create_database`, `branch_database`, `create_backup` and `delete_database`. Two habits keep this tidy:

- **Ask for a TTL.** "Create a Postgres with pgvector for this experiment, delete it after two hours." Claude passes `ttl_minutes: 120`, and Wharf deletes it on time even if the session ends.
- **Branch before migrating.** "Branch `app-db`, run the migration on the branch, and show me the schema diff." The original isn't touched until you say so.

`delete_database` requires the agent to repeat the database's exact name, and every write shows up in that database's Activity log as `mcp.create`, `mcp.branch`, `mcp.query` or `mcp.delete`.

## 4. Lock it down further

- Set `WHARF_MCP_ALLOW_WRITES=false` to refuse write queries over MCP for every token, while still allowing agents to create and branch.
- Give an agent an **instance token** (Advanced → Access) instead, to limit it to one database.
- Revoke a token from Settings and it stops working on the next request.

The same setup works for Cursor, Codex, Windsurf and any client that speaks MCP over Streamable HTTP. See the [MCP reference](/docs/mcp/).
