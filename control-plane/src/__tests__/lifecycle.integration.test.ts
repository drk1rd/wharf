import { test, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, setupSuperadmin, dockerAvailable } from "../testing/harness.js";

// Real containers: flavors, pinned ports surviving stop/start, TTL expiry,
// engine-enforced read-only queries and query insights.
const available = await dockerAvailable();
const skip = available ? false : "no reachable Docker daemon";

const server = await startTestServer();
const client = await setupSuperadmin(server);
const { expireInstances } = await import("../instances.js");
const { instancesRepo } = await import("../db.js");

after(() => server.close());

async function waitRunning(id: string): Promise<any> {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const res = await client.get(`/api/instances/${id}`);
    if (res.body.status === "running" || res.body.status === "error") return res.body;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("instance did not settle");
}

test("pgvector flavor: vector extension installed, insights work, read-only is enforced by Postgres", { skip, timeout: 400_000 }, async () => {
  const created = await client.post("/api/instances", { engine: "postgres", flavor: "pgvector", name: "vectors" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.flavor, "pgvector");
  const instance = await waitRunning(created.body.id);
  assert.equal(instance.status, "running", instance.error);

  const ext = await client.post(`/api/instances/${instance.id}/browse/query`, {
    query: "SELECT extname FROM pg_extension WHERE extname IN ('vector', 'pg_stat_statements') ORDER BY extname",
  });
  assert.deepEqual(
    ext.body.rows.map((r: any) => r.extname),
    ["pg_stat_statements", "vector"]
  );

  const vec = await client.post(`/api/instances/${instance.id}/browse/query`, {
    query: "SELECT '[1,2,3]'::vector <-> '[1,2,4]'::vector AS distance",
  });
  assert.equal(vec.status, 200, JSON.stringify(vec.body));
  assert.equal(Number(vec.body.rows[0].distance), 1);

  // Read-only mode: a write is refused by Postgres itself, and so is the
  // multi-statement trick that the old ask-your-data guard let through.
  for (const query of ["DELETE FROM customers", "SELECT 1; DROP TABLE customers", "SELECT 1; COMMIT; DROP TABLE customers"]) {
    const res = await client.post(`/api/instances/${instance.id}/browse/query`, { query, readOnly: true });
    assert.notEqual(res.status, 200, `read-only query should have failed: ${query}`);
  }
  const still = await client.post(`/api/instances/${instance.id}/browse/query`, { query: "SELECT count(*)::int AS n FROM customers", readOnly: true });
  assert.equal(still.status, 200);
  assert.ok(still.body.rows[0].n > 0, "customers must survive every read-only attempt");

  const insights = await client.get(`/api/instances/${instance.id}/insights`);
  assert.equal(insights.status, 200);
  assert.equal(insights.body.supported, true, insights.body.reason);
  assert.equal(insights.body.source, "pg_stat_statements");
  assert.ok(insights.body.queries.length > 0);

  await client.delete(`/api/instances/${instance.id}`);
});

test("stop and start keep the same pinned host port", { skip, timeout: 300_000 }, async () => {
  const created = await client.post("/api/instances", { engine: "redis" });
  const instance = await waitRunning(created.body.id);
  assert.equal(instance.status, "running", instance.error);
  const port = instance.connection.port;
  assert.ok(port >= 20000 && port <= 29999, `port ${port} should come from WHARF_PORT_RANGE`);

  const stopped = await client.post(`/api/instances/${instance.id}/stop`);
  assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
  assert.equal(stopped.body.status, "stopped");

  const started = await client.post(`/api/instances/${instance.id}/start`);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.status, "running");
  assert.equal(started.body.connection.port, port, "the connection URL must not change across a restart");

  const ping = await client.post(`/api/instances/${instance.id}/browse/query`, { query: "PING" });
  assert.equal(ping.status, 200);

  await client.delete(`/api/instances/${instance.id}`);
});

test("an ephemeral database is deleted once its TTL passes", { skip, timeout: 300_000 }, async () => {
  const created = await client.post("/api/instances", { engine: "redis", ttlMinutes: 5 });
  assert.equal(created.status, 201);
  assert.ok(created.body.expiresAt, "expiresAt should be set");
  const instance = await waitRunning(created.body.id);
  assert.equal(instance.status, "running", instance.error);

  // Fast-forward: move the expiry into the past rather than waiting 5 minutes.
  instancesRepo.update(instance.id, { expires_at: new Date(Date.now() - 1000).toISOString() });
  const removed = await expireInstances();
  assert.deepEqual(removed, [instance.id]);
  const gone = await client.get(`/api/instances/${instance.id}`);
  assert.equal(gone.status, 404);
});

test("ttl validation rejects nonsense", async () => {
  const res = await client.post("/api/instances", { engine: "redis", ttlMinutes: 1 });
  assert.equal(res.status, 400);
  const bad = await client.post("/api/instances", { engine: "postgres", flavor: "not-a-flavor" });
  assert.equal(bad.status, 400);
});

test("insights work for MySQL, ClickHouse and Redis too", { skip, timeout: 400_000 }, async () => {
  for (const engine of ["mysql", "clickhouse", "redis"]) {
    const created = await client.post("/api/instances", { engine });
    const instance = await waitRunning(created.body.id);
    assert.equal(instance.status, "running", `${engine}: ${instance.error}`);
    const insights = await client.get(`/api/instances/${instance.id}/insights`);
    assert.equal(insights.status, 200);
    assert.equal(insights.body.supported, true, `${engine}: ${insights.body.reason}`);
    await client.delete(`/api/instances/${instance.id}`);
  }
});
