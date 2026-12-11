import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { startTestServer, setupSuperadmin, dockerAvailable } from "../testing/harness.js";

// Real end-to-end: a real S3-compatible server (RustFS) in Docker, a real
// Postgres instance, a backup that lands offsite, its local copy removed,
// and a restore that has to come back from the bucket.
const available = await dockerAvailable();
const skip = available ? false : "no reachable Docker daemon";

const S3_PORT = 19556;
const env = {
  WHARF_BACKUP_S3_BUCKET: "wharf-it",
  WHARF_BACKUP_S3_ACCESS_KEY_ID: "wharftest",
  WHARF_BACKUP_S3_SECRET_ACCESS_KEY: "wharftestsecret",
  WHARF_BACKUP_S3_ENDPOINT: `http://127.0.0.1:${S3_PORT}`,
  WHARF_BACKUP_S3_FORCE_PATH_STYLE: "true",
  WHARF_BACKUP_S3_REGION: "us-east-1",
};

const server = await startTestServer(env);
const client = await setupSuperadmin(server);
const { backupsRepo } = await import("../db.js");
const { signRequest, s3Config } = await import("../s3.js");

let s3ContainerId: string | null = null;

after(async () => {
  await server.close();
  if (s3ContainerId) {
    const Docker = (await import("dockerode")).default;
    const docker = new Docker({ socketPath: process.env.DOCKER_SOCKET ?? "/var/run/docker.sock" });
    await docker.getContainer(s3ContainerId).remove({ force: true }).catch(() => undefined);
  }
});

async function startS3(): Promise<void> {
  const Docker = (await import("dockerode")).default;
  const docker = new Docker({ socketPath: process.env.DOCKER_SOCKET ?? "/var/run/docker.sock" });
  const image = "rustfs/rustfs:latest";
  await new Promise<void>((resolve, reject) =>
    docker.pull(image, (err: Error | null, stream: NodeJS.ReadableStream) =>
      err ? reject(err) : docker.modem.followProgress(stream, (e) => (e ? reject(e) : resolve()))
    )
  );
  const container = await docker.createContainer({
    Image: image,
    Env: ["RUSTFS_ACCESS_KEY=wharftest", "RUSTFS_SECRET_KEY=wharftestsecret"],
    ExposedPorts: { "9000/tcp": {} },
    HostConfig: { PortBindings: { "9000/tcp": [{ HostIp: "127.0.0.1", HostPort: String(S3_PORT) }] } },
  });
  await container.start();
  s3ContainerId = container.id;

  const cfg = s3Config()!;
  const url = new URL(`${cfg.endpoint}/${cfg.bucket}`);
  const emptyHash = createHash("sha256").update("").digest("hex");
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { method: "PUT", headers: signRequest(cfg, "PUT", url, emptyHash, new Date()) });
      if (res.ok || res.status === 409) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("S3 test server did not come up");
}

async function waitRunning(id: string): Promise<any> {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const res = await client.get(`/api/instances/${id}`);
    if (res.body.status === "running" || res.body.status === "error") return res.body;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("instance did not settle");
}

test("a backup is uploaded offsite and restores from the bucket when the local copy is gone", { skip, timeout: 300_000 }, async () => {
  await startS3();

  const created = await client.post("/api/instances", { engine: "postgres" });
  const instance = await waitRunning(created.body.id);
  assert.equal(instance.status, "running", instance.error);

  const backup = await client.post(`/api/instances/${instance.id}/backups`);
  assert.equal(backup.status, 201);
  assert.equal(backup.body.offsite, true, "backup should have been uploaded offsite");
  assert.equal(backup.body.file_path, undefined, "server-side paths must not leak to clients");

  // Lose the local copy, change the data, then restore: the restore can only
  // succeed by pulling the dump back from the bucket.
  const row = backupsRepo.get(backup.body.id)!;
  fs.rmSync(row.file_path);
  assert.ok(!fs.existsSync(row.file_path));
  assert.ok(row.remote_key?.startsWith("wharf/backups/"));
  assert.ok(path.isAbsolute(row.file_path));

  await client.post(`/api/instances/${instance.id}/browse/query`, { query: "DELETE FROM orders; DELETE FROM customers" });
  const emptied = await client.post(`/api/instances/${instance.id}/browse/query`, { query: "SELECT count(*)::int AS n FROM customers" });
  assert.equal(emptied.body.rows[0].n, 0);

  // pg_dump output re-creates tables; drop them first so the restore lands cleanly.
  await client.post(`/api/instances/${instance.id}/browse/query`, { query: "DROP TABLE orders; DROP TABLE customers" });
  const restored = await client.post(`/api/instances/${instance.id}/restore`, { backupId: backup.body.id });
  assert.equal(restored.status, 204, JSON.stringify(restored.body));
  const after = await client.post(`/api/instances/${instance.id}/browse/query`, { query: "SELECT count(*)::int AS n FROM customers" });
  assert.ok(after.body.rows[0].n > 0, "restore from the bucket should bring the seeded rows back");

  const download = await fetch(`${server.baseUrl}/api/instances/${instance.id}/backups/${backup.body.id}/download`, {
    headers: { cookie: (client as any).cookie },
  });
  assert.equal(download.status, 200);
  assert.match(await download.text(), /CREATE TABLE/);

  const del = await client.delete(`/api/instances/${instance.id}`);
  assert.equal(del.status, 204);
});
