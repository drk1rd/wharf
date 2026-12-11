---
title: Self-hosted pgvector for RAG in one command
h1: Self-hosted pgvector for RAG
description: Run Postgres 17 with pgvector on your own server with Wharf, store embeddings, and run similarity search, with backups and a data browser included.
order: 4
---

Most retrieval-augmented generation (RAG) apps don't need a separate vector database. Postgres with pgvector stores embeddings next to the rows they describe, filters with ordinary SQL, and backs up with everything else.

## Create it

```bash
npx wharfdb create postgres --flavor pgvector --name rag --env >> .env
```

Or choose **pgvector** under **Extensions** in the create form. Wharf runs the official `pgvector/pgvector` image and creates the `vector` extension for you.

## Store and search

```sql
CREATE TABLE chunks (
  id bigserial PRIMARY KEY,
  doc_id text NOT NULL,
  content text NOT NULL,
  embedding vector(1536) NOT NULL
);

CREATE INDEX ON chunks USING hnsw (embedding vector_cosine_ops);

-- nearest 5 chunks to a query embedding, optionally filtered
SELECT doc_id, content, 1 - (embedding <=> $1) AS similarity
FROM chunks
WHERE doc_id = ANY($2)
ORDER BY embedding <=> $1
LIMIT 5;
```

Run these in **Data → Query**, or from your app with `DATABASE_URL`.

## Keep it healthy

- **Insights** shows whether similarity queries are using the HNSW index. A sequential scan shows up as a slow, expensive query.
- **Resize live**: HNSW builds want memory. Raise the database's memory in **Advanced → Overview** before a big index build, and lower it after. There's no restart.
- **Back up offsite**: embeddings are expensive to recompute. Turn on a schedule and [R2 backups](/guides/r2-backups/).
- **Experiment on a branch**: trying a different index (`ivfflat` and `lists`, or HNSW's `m` and `ef_construction`)? Branch first, then compare `EXPLAIN ANALYZE` on both.

PostGIS and TimescaleDB are flavors too, if your retrieval also filters by location or time.
