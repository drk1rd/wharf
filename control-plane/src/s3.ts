import { createHash, createHmac } from "node:crypto";

/**
 * A minimal S3-compatible client (PUT / GET / DELETE object) signed with AWS
 * Signature V4 — enough for offsite backups to AWS S3, Cloudflare R2,
 * Backblaze B2, MinIO, Wasabi, or any other S3-compatible store, without
 * pulling in the whole AWS SDK.
 *
 * Configured entirely from the environment:
 *   WHARF_BACKUP_S3_BUCKET            (required to enable offsite backups)
 *   WHARF_BACKUP_S3_ACCESS_KEY_ID     (required)
 *   WHARF_BACKUP_S3_SECRET_ACCESS_KEY (required)
 *   WHARF_BACKUP_S3_ENDPOINT          (e.g. https://<account>.r2.cloudflarestorage.com; default AWS)
 *   WHARF_BACKUP_S3_REGION            (default us-east-1; R2 uses "auto")
 *   WHARF_BACKUP_S3_PREFIX            (key prefix, default "wharf/")
 *   WHARF_BACKUP_S3_FORCE_PATH_STYLE  ("true" for MinIO and most self-hosted stores)
 */
export interface S3Config {
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  region: string;
  prefix: string;
  pathStyle: boolean;
}

export function s3Config(): S3Config | null {
  const bucket = process.env.WHARF_BACKUP_S3_BUCKET;
  const accessKeyId = process.env.WHARF_BACKUP_S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.WHARF_BACKUP_S3_SECRET_ACCESS_KEY;
  if (!bucket || !accessKeyId || !secretAccessKey) return null;
  const region = process.env.WHARF_BACKUP_S3_REGION || "us-east-1";
  const endpoint = (process.env.WHARF_BACKUP_S3_ENDPOINT || `https://s3.${region}.amazonaws.com`).replace(/\/+$/, "");
  let prefix = process.env.WHARF_BACKUP_S3_PREFIX ?? "wharf/";
  if (prefix && !prefix.endsWith("/")) prefix += "/";
  return {
    bucket,
    accessKeyId,
    secretAccessKey,
    endpoint,
    region,
    prefix,
    pathStyle: process.env.WHARF_BACKUP_S3_FORCE_PATH_STYLE === "true",
  };
}

export function offsiteEnabled(): boolean {
  return s3Config() !== null;
}

const sha256Hex = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data).digest();

/** RFC 3986 encoding, as SigV4 requires (encodeURIComponent leaves !'()* alone). */
function uriEncode(value: string, encodeSlash = true): string {
  return [...value]
    .map((ch) => {
      if (/[A-Za-z0-9\-._~]/.test(ch)) return ch;
      if (ch === "/" && !encodeSlash) return ch;
      return [...Buffer.from(ch, "utf8")].map((b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`).join("");
    })
    .join("");
}

function objectUrl(cfg: S3Config, key: string): URL {
  const base = new URL(cfg.endpoint);
  const encodedKey = uriEncode(key, false);
  if (cfg.pathStyle) {
    return new URL(`${base.protocol}//${base.host}${base.pathname.replace(/\/$/, "")}/${cfg.bucket}/${encodedKey}`);
  }
  return new URL(`${base.protocol}//${cfg.bucket}.${base.host}${base.pathname.replace(/\/$/, "")}/${encodedKey}`);
}

/** Exported for tests: builds the SigV4 Authorization header for one request. */
export function signRequest(
  cfg: S3Config,
  method: string,
  url: URL,
  payloadHash: string,
  now: Date,
  extraHeaders: Record<string, string> = {}
): Record<string, string> {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    host: url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...Object.fromEntries(Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), v])),
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map((h) => `${h}:${headers[h].trim()}\n`).join("");
  const signedHeaders = signedHeaderNames.join(";");
  const canonicalRequest = [method, url.pathname, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  const { host: _host, ...rest } = headers;
  return {
    ...rest,
    authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

async function s3Request(cfg: S3Config, method: "PUT" | "GET" | "DELETE", key: string, body?: Buffer): Promise<Response> {
  const url = objectUrl(cfg, key);
  const payloadHash = sha256Hex(body ?? "");
  const headers = signRequest(cfg, method, url, payloadHash, new Date(), body ? { "content-type": "application/octet-stream" } : {});
  const res = await fetch(url, { method, headers, body: body ? new Uint8Array(body) : undefined });
  if (!res.ok && !(method === "DELETE" && res.status === 404)) {
    const text = await res.text().catch(() => "");
    throw new Error(`S3 ${method} ${key} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  return res;
}

export function backupObjectKey(instanceId: string, backupId: string, fileExt: string): string {
  const cfg = s3Config();
  return `${cfg?.prefix ?? ""}backups/${instanceId}/${backupId}.${fileExt}`;
}

export async function putObject(key: string, data: Buffer): Promise<void> {
  const cfg = s3Config();
  if (!cfg) throw new Error("offsite backups are not configured");
  await s3Request(cfg, "PUT", key, data);
}

export async function getObject(key: string): Promise<Buffer> {
  const cfg = s3Config();
  if (!cfg) throw new Error("offsite backups are not configured");
  const res = await s3Request(cfg, "GET", key);
  return Buffer.from(await res.arrayBuffer());
}

export async function deleteObject(key: string): Promise<void> {
  const cfg = s3Config();
  if (!cfg) return;
  await s3Request(cfg, "DELETE", key);
}
