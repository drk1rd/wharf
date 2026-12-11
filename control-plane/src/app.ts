import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { identify, requireAuth, needsSetup, isReadOnly } from "./auth.js";
import { authRouter } from "./routes/auth.js";
import { instancesRouter } from "./routes/instances.js";
import { browseRouter } from "./routes/browse.js";
import { tableApiRouter } from "./routes/tableApi.js";
import { adminRouter } from "./routes/admin.js";
import { settingsRouter } from "./routes/settings.js";
import { askEnabled } from "./ask.js";
import { mcpRouter } from "./mcp.js";
import { WHARF_VERSION } from "./version.js";
import { offsiteEnabled } from "./s3.js";
import { metricsRouter } from "./metrics.js";

export function buildApp(): express.Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "10mb" }));
  app.use(cookieParser());
  app.use(identify);

  // Defense in depth for read-only credentials (read-scoped instance tokens,
  // read-only personal tokens): every non-GET request is refused here unless
  // it's one of the few POST routes that are themselves read-only by
  // construction — individual routes still check too.
  const READ_ONLY_POSTS = [/^\/api\/instances\/[^/]+\/browse\/query$/, /^\/api\/instances\/[^/]+\/ask$/, /^\/(api\/)?mcp$/, /^\/api\/auth\/logout$/];
  app.use((req, res, next) => {
    if (!req.auth || !isReadOnly(req.auth)) return next();
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    if (req.method === "POST" && READ_ONLY_POSTS.some((re) => re.test(req.path))) return next();
    res.status(403).json({ error: "this token is read-only" });
  });

  app.get("/healthz", (_req, res) => res.json({ ok: true }));
  app.use("/", metricsRouter);
  app.use("/api", metricsRouter);

  app.get("/api/config", (_req, res) => {
    res.json({ askEnabled: askEnabled(), needsSetup: needsSetup(), version: WHARF_VERSION, offsiteBackups: offsiteEnabled() });
  });

  // MCP over Streamable HTTP — served at /mcp on the API port and at
  // /api/mcp so it also works through the web container's /api proxy.
  app.use("/", mcpRouter);
  app.use("/api", mcpRouter);

  app.use("/api", authRouter);
  app.use("/api", settingsRouter);

  app.use("/api", requireAuth, instancesRouter);
  app.use("/api", requireAuth, browseRouter);
  app.use("/api", requireAuth, tableApiRouter);
  app.use("/api", requireAuth, adminRouter);

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    // eslint-disable-next-line no-console
    console.error(err);
    res.status(500).json({ error: err instanceof Error ? err.message : "internal error" });
  });

  return app;
}
