---
title: Wharf vs Dokploy for self-hosted databases
h1: Wharf vs Dokploy
description: Dokploy deploys apps and databases on Docker Swarm. Wharf focuses on the database itself, with a data browser, branching, throwaway databases, insights and an MCP server for agents.
order: 2
---

**Dokploy** is a fast-growing open-source platform for deploying applications and Docker Compose stacks, with Postgres, MySQL, MariaDB, MongoDB and Redis as built-in database resources, S3 backups, and multi-node deployments on Docker Swarm. It's clean, quick to set up, and good at getting apps online.

**Wharf** is the tool for the databases themselves.

## Where Dokploy is the better choice

- You need **app deployment**: Git, Dockerfiles, Compose, domains and certificates.
- You run a **Swarm cluster** and want databases scheduled across nodes.
- You want MariaDB today.

## Where Wharf goes further

| | Wharf | Dokploy |
|---|---|---|
| Browse, filter and edit rows | yes, for all five engines | no built-in data UI |
| Query editor, export, import | yes | no |
| Branches with a TTL | yes | no |
| Throwaway databases | yes | no |
| Insights (slow queries) | yes | no |
| MCP server for AI agents | built in | not built in |
| Postgres with pgvector, PostGIS, TimescaleDB | one click | pick an image yourself |
| ClickHouse | yes | no |
| Prometheus metrics per database | yes | monitoring add-ons |

## Using both

Run Dokploy for applications and Wharf for databases on the same host or on separate ones. Wharf's connection URLs drop into Dokploy's environment variables as-is.
