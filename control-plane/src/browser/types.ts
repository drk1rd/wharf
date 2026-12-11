export interface BrowseObject {
  /** Table name (Postgres) or collection name (MongoDB). */
  name: string;
  /** Schema name — Postgres only. */
  schema?: string;
  approxRowCount?: number | null;
}

export interface QueryResult {
  columns?: string[];
  rows: unknown[];
  rowCount: number;
}

/**
 * A single "column op value" condition for the data browser's filter
 * builder (AND-combined when there's more than one) — deliberately not a
 * general query language, just enough for someone who doesn't want to
 * write SQL/Mongo query syntax by hand. "contains" maps to a substring
 * match (SQL LIKE/ILIKE); every other op is a direct comparison.
 */
export interface BrowseFilter {
  column: string;
  op: "=" | "!=" | ">" | "<" | ">=" | "<=" | "contains";
  value: string;
}

export interface BrowserAdapter {
  listObjects(connectionString: string): Promise<BrowseObject[]>;
  /**
   * filters is optional and, as of this writing, only honored by the SQL
   * adapters (postgres/mysql/clickhouse) — MongoDB/Redis implementations
   * are free to ignore it rather than half-implement a mismatched concept;
   * the filter-builder UI itself only ever sends it for SQL engines.
   */
  browseObject(
    connectionString: string,
    ref: { name: string; schema?: string },
    limit: number,
    offset: number,
    filters?: BrowseFilter[]
  ): Promise<QueryResult>;
  /** Postgres: raw SQL. MongoDB: { collection, filter } encoded as JSON string. */
  runQuery(connectionString: string, query: string): Promise<QueryResult>;
  /**
   * Runs a query that is guaranteed not to change anything — enforced by the
   * engine itself (a READ ONLY transaction, ClickHouse's readonly setting,
   * a find-only Mongo path, a read-command allowlist for Redis), not by
   * pattern-matching the query text. Used by ask-your-data, read-scoped
   * tokens, and the MCP server's run_query tool.
   */
  runReadOnlyQuery(connectionString: string, query: string): Promise<QueryResult>;
  /** Compact plain-text schema summary, used as LLM context for natural-language queries. */
  getSchemaContext(connectionString: string): Promise<string>;
  /**
   * Client-protocol-level full backup/restore, for engines with no reliable
   * stdin/stdout dump-and-restore command (see manifests/redis.ts) — an
   * alternative to ServiceManifest.backup's exec-based mechanism, not a
   * duplicate of it. Omit entirely for engines that already use `backup`.
   */
  dumpAll?(connectionString: string): Promise<Buffer>;
  restoreAll?(connectionString: string, data: Buffer): Promise<void>;
  /**
   * Inserts a small set of sample rows/documents/keys right after a fresh
   * instance becomes ready, so the data browser isn't empty on first look.
   * System-initiated only, with fixed statements — never fed user input, so
   * it doesn't need the safety constraints runQuery has (e.g. MongoDB's
   * find-only restriction).
   */
  seedSampleData?(connectionString: string): Promise<void>;
  /**
   * Inserts already-parsed rows/documents into an existing table/collection
   * (MongoDB creates one implicitly on first insert; SQL engines require it
   * to already exist — see manifests' seedSampleData or the user's own
   * CREATE TABLE). `target` is the table/collection name for every engine
   * except Redis, where each row is instead `{ key, value }` and `target`
   * is unused — Redis has no table/collection concept to import into.
   */
  importRows?(connectionString: string, target: string, rows: Record<string, unknown>[]): Promise<{ inserted: number }>;
  /**
   * Row-level operations for the auto-generated per-table REST API
   * (routes/tableApi.ts). Tables have no guaranteed single well-known
   * primary-key column across engines — ClickHouse's MergeTree "primary
   * key" is a sort/index key, not a uniqueness constraint, and plenty of
   * tables have none at all — so callers must specify which column to
   * filter by rather than an adapter assuming one named "id" exists.
   * ClickHouse implements only getRowById: its UPDATE/DELETE are async
   * background mutations (ALTER TABLE ... UPDATE/DELETE), not immediately
   * consistent operations, so exposing them through a REST PATCH/DELETE
   * that returns before the mutation actually applies would misrepresent
   * what happened — left unsupported rather than shipped dishonestly.
   */
  getRowById?(connectionString: string, table: string, idColumn: string, idValue: string): Promise<QueryResult>;
  updateRowById?(
    connectionString: string,
    table: string,
    idColumn: string,
    idValue: string,
    patch: Record<string, unknown>
  ): Promise<{ updated: number }>;
  deleteRowById?(connectionString: string, table: string, idColumn: string, idValue: string): Promise<{ deleted: number }>;
}
