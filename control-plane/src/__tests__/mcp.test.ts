import { test, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, setupSuperadmin } from "../testing/harness.js";

// Docker-free: exercises the MCP protocol surface, auth, and tool
// visibility. Tool calls that would need a real container are covered by
// the engine integration tests' REST equivalents.
const server = await startTestServer();
const admin = await setupSuperadmin(server);

async function mcp(token: string | null, body: unknown) {
  const res = await fetch(`${server.baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

after(() => server.close());

test("MCP refuses unauthenticated callers with a Bearer challenge", async () => {
  const res = await mcp(null, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate") ?? "", /Bearer/);
});

test("a personal access token completes the MCP handshake and lists every tool", async () => {
  const minted = await admin.post("/api/auth/tokens", { name: "claude-code" });
  assert.equal(minted.status, 201);
  assert.match(minted.body.token, /^wpat_/);
  const token = minted.body.token as string;

  const init = await mcp(token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.protocolVersion, "2025-06-18");
  assert.equal(init.body.result.serverInfo.name, "wharf");

  const notified = await mcp(token, { jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(notified.status, 202);

  const list = await mcp(token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = list.body.result.tools.map((t: { name: string }) => t.name);
  for (const expected of ["list_databases", "run_query", "create_database", "branch_database", "delete_database"]) {
    assert.ok(names.includes(expected), `missing tool ${expected}`);
  }

  const call = await mcp(token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_databases", arguments: {} } });
  assert.equal(call.body.result.isError, undefined);
  assert.deepEqual(JSON.parse(call.body.result.content[0].text), []);
});

test("a read-only personal token never sees a mutating tool, and can't call one", async () => {
  const minted = await admin.post("/api/auth/tokens", { name: "reader", readOnly: true });
  const token = minted.body.token as string;

  const list = await mcp(token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  const tools = list.body.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
  assert.ok(tools.length > 0);
  assert.ok(tools.every((t) => t.annotations.readOnlyHint), "read-only token was shown a mutating tool");

  const call = await mcp(token, {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: "create_database", arguments: { engine: "postgres" } },
  });
  assert.equal(call.body.error.code, -32602);

  // The same token is refused on every mutating REST route too.
  const res = await fetch(`${server.baseUrl}/api/instances`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ engine: "postgres" }),
  });
  assert.equal(res.status, 403);
});

test("revoking a personal token cuts it off immediately", async () => {
  const minted = await admin.post("/api/auth/tokens", { name: "temp" });
  const token = minted.body.token as string;
  assert.equal((await mcp(token, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 200);

  const del = await admin.delete(`/api/auth/tokens/${minted.body.id}`);
  assert.equal(del.status, 204);
  assert.equal((await mcp(token, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
});

test("unknown methods are JSON-RPC errors, unknown notifications are ignored", async () => {
  const minted = await admin.post("/api/auth/tokens", {});
  const token = minted.body.token as string;
  const res = await mcp(token, { jsonrpc: "2.0", id: 9, method: "resources/list" });
  assert.equal(res.body.error.code, -32601);
  const note = await mcp(token, { jsonrpc: "2.0", method: "notifications/whatever" });
  assert.equal(note.status, 202);
});

test("/metrics needs a superadmin or WHARF_METRICS_TOKEN, and speaks Prometheus", async () => {
  const anon = await fetch(`${server.baseUrl}/metrics`);
  assert.equal(anon.status, 401);
  const res = await admin.get("/metrics");
  assert.equal(res.status, 200);
  assert.match(res.body, /# TYPE wharf_instances gauge/);
  assert.match(res.body, /wharf_build_info\{version="[^"]+"\} 1/);
});
