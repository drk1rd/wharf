---
title: Wharf vs DbGate
h1: Wharf vs DbGate
description: DbGate is a capable web and desktop client for many databases. Wharf also creates, backs up and branches the databases, with an MCP server for agents.
order: 4
---

**DbGate** is an open-source database client, desktop or web, for Postgres, MySQL, SQL Server, MongoDB, Redis, ClickHouse, SQLite and more. It has a strong data grid, query editor, schema compare and import/export. If you already have databases and want one good client for all of them, it's a fine choice.

**Wharf** creates and runs the databases too.

| | Wharf | DbGate |
|---|---|---|
| Browse, filter, edit, query | yes | yes, with more advanced grid and schema tools |
| Connect to databases you already run | not yet (on the roadmap) | yes |
| Create a database and get a URL | yes | no |
| Backups, scheduled and offsite | yes | export only |
| Branch a database, TTLs | yes | no |
| Live resize, metrics, logs | yes | no |
| Accounts, scoped tokens, audit log | yes | team edition |
| MCP server | yes | no |
| Engines | 5 | many more |

**Use DbGate** to browse databases you don't host yourself, or for schema compare. **Use Wharf** when you want the database itself handled. They work together: paste a Wharf connection URL into DbGate.
