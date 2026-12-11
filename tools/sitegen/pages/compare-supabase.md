---
title: Wharf vs self-hosted Supabase
h1: Wharf vs self-hosted Supabase
description: Supabase is a Postgres backend with auth, storage and a great Studio. Wharf hosts many databases across five engines with branching, TTLs and an MCP server. Which one fits.
order: 3
---

**Supabase** is a backend platform built on one Postgres database: Studio (an excellent table editor and SQL editor), an auto-generated REST and GraphQL API, auth, file storage, realtime and edge functions. The hosted service is polished. Self-hosting runs the same stack in Docker Compose, community-supported, with one project per stack. Branching and some AI features are features of the hosted platform.

**Wharf** hosts databases: many of them, on five engines, each with a browser, backups and branches.

## Where Supabase is the better choice

- You're building an app and want **auth, storage, realtime and an API** from one product.
- You want **row-level security** policies designed and tested in a UI.
- You're happy on Supabase's cloud, where branching, point-in-time recovery and the AI assistant are most complete.

## Where Wharf goes further for self-hosters

| | Wharf | Supabase self-hosted |
|---|---|---|
| Databases per installation | as many as the host holds | one Postgres per stack |
| Engines | Postgres, MySQL, MongoDB, Redis, ClickHouse | Postgres |
| Branching | yes, self-hosted, with a TTL | hosted platform only |
| Throwaway databases | yes | no |
| MCP for agents | built in, read-only by default, works fully self-hosted | available; some tools need the hosted platform |
| Offsite backups to S3 or R2 | built in, scheduled | your own tooling |
| Footprint | 2 small containers plus each database | about a dozen services |

## Using both

A common setup: Supabase for the main app's backend, and Wharf for everything around it, such as a Redis cache, a ClickHouse for analytics, and throwaway Postgres databases for tests and agents.
