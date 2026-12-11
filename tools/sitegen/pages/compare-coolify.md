---
title: Wharf vs Coolify for self-hosted databases
h1: Wharf vs Coolify
description: Coolify is a self-hosted Heroku that also starts databases. Wharf is only about databases: a data browser, query editor, branching, throwaway databases and an MCP server. How they compare, and how to use both.
order: 1
---

**Coolify** is an open-source, self-hosted platform for deploying applications, with hundreds of one-click services and multi-server support. Databases are one resource type among many: Coolify starts the container, gives you a connection string, and backs it up to S3 on a schedule. It's excellent at what it's for, and it has a large community.

**Wharf** does only databases, and goes further with each one.

## Where Coolify is the better choice

- You want **one tool to deploy your apps and their databases** together, with Git push deploys, previews and domains.
- You need **several servers** managed from one dashboard.
- You want an engine Wharf doesn't have yet: MariaDB, KeyDB or Dragonfly.

## Where Wharf goes further

| | Wharf | Coolify |
|---|---|---|
| See and edit data in the browser | tables, filters, inline edits, CSV/JSON import and export | use an external client |
| Query editor with history | yes | no |
| Ask in plain English | yes | no |
| Slowest queries | pg_stat_statements, performance_schema, query_log, SLOWLOG | no |
| Branch a database | one click or `wharf branch`, with a TTL | no |
| Throwaway databases | `--ttl 2h`, deleted on time | no |
| AI agents | built-in MCP server, read-only tokens enforced by the database | not built in |
| Postgres extensions | pgvector, PostGIS, TimescaleDB as one click | choose an image yourself |
| Per-database scoped tokens and audit log | yes | team-level permissions |
| REST API for each table | yes | no |

## Using both

They coexist on one host. Deploy apps with Coolify, create their databases in Wharf, and paste Wharf's `DATABASE_URL` into the Coolify app's environment. Wharf's databases publish ports from `20000-29999` by default (`WHARF_PORT_RANGE`), clear of Coolify's own.

Migrating a database from a Coolify container to Wharf: create one in Wharf, then `pg_dump` from the old connection URL and `psql` into the new one.
