# MCP: databases for AI agents

Wharf includes an MCP server, so Claude Code, Cursor, Codex or any MCP client can list, create, branch, describe and query databases on your own server. It speaks Streamable HTTP at:

- `https://<your-wharf>/mcp`, the web address, proxied by the web container
- `http://<your-wharf>:8080/mcp`, the control plane directly

There's nothing extra to run or install.

## Connect

Create a personal access token in **Settings → Access tokens & AI agents**. Read-only is the default. The panel shows the exact command for your client with the token filled in. Or, from a terminal signed in to Wharf:

```bash
wharf mcp                 # prints the `claude mcp add ...` line with a new read-only token
wharf mcp --write         # a full-access token instead
wharf mcp --client cursor # JSON for ~/.cursor/mcp.json
```

Claude Code:

```bash
claude mcp add --transport http wharf https://wharf.example.com/mcp \
  --header "Authorization: Bearer wpat_..."
```

Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "wharf": {
      "url": "https://wharf.example.com/mcp",
      "headers": { "Authorization": "Bearer wpat_..." }
    }
  }
}
```

## Tools

| Tool | Writes? | What it does |
|---|---|---|
| `list_engines` | | Engines, versions and flavors this Wharf can create |
| `list_databases` | | Every database the token's user can see, with connection strings |
| `get_database` | | One database, by id or name |
| `describe_schema` | | Tables and columns, collections and fields, or sampled Redis keys |
| `run_query` | only with `allow_writes` | SQL, a Redis command, or `{"collection", "filter"}` for MongoDB |
| `query_insights` | | The slowest queries the engine has recorded |
| `get_metrics` | | Live CPU, memory, network and disk I/O |
| `get_logs` | | Recent server log lines |
| `list_backups` | | Backups, newest first, and whether each is offsite |
| `create_database` | yes | Create and wait until ready. `ttl_minutes` makes it delete itself. |
| `branch_database` | yes | Copy a database's data into a new one, optionally with a TTL |
| `create_backup` | yes | Back up now |
| `delete_database` | yes | Requires `confirm` set to the database's exact name |

Tools take a database **id or name**, so an agent can say `run_query(database: "app-db", ...)`.

## Read-only by default, in three layers

1. **A read-only token never sees a write tool.** `tools/list` leaves them out, and calling one anyway is a protocol error. The same token is refused on every mutating REST route.
2. **`run_query` is read-only unless asked otherwise, and the database enforces it.** Postgres runs the query in a `READ ONLY` transaction over the extended protocol, so `SELECT 1; COMMIT; DROP TABLE users` can't escape it. MySQL uses a read-only transaction and accepts only read statements. ClickHouse runs with `readonly=1`. Redis allows only read commands. MongoDB queries are `find()` only. `allow_writes: true` needs a full-access token, and `WHARF_MCP_ALLOW_WRITES=false` turns it off for everyone.
3. **Every write is audited.** `mcp.create`, `mcp.branch`, `mcp.query` (with the statement), `mcp.backup` and `mcp.delete` appear in the database's Activity log with the token's user.

## Patterns that work well

- **Scratch databases.** Ask the agent to create a database with `ttl_minutes: 60` for an experiment. It cleans itself up even if the agent forgets.
- **Branch before a migration.** `branch_database` then run the migration on the branch, check it, and only then touch the original.
- **Read-only for exploration.** Give a read-only token to agents that answer questions about production data.

## Protocol details

The server is stateless: no `Mcp-Session-Id`, and responses are plain JSON (`GET /mcp` returns 405). It supports protocol versions `2025-06-18`, `2025-03-26` and `2024-11-05`. Tool results include `structuredContent` alongside the text. Tool failures come back as `isError: true` results the agent can read, not as transport errors.
