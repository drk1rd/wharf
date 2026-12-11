// Writes the static pages of wharf.drk1rd.com into landing/: the docs (from
// docs/*.md at the repo root), the guides and comparisons (from ./pages), a
// 404 page, sitemap.xml, llms.txt and llms-full.txt. Every page is plain HTML
// in a folder with an index.html, so landing/ deploys as-is with no build
// step (Cloudflare Pages: root directory `landing`, no build command).
//
//   cd tools/sitegen && npm install && npm run build
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";

const SITE = "https://wharf.drk1rd.com";
const REPO = "https://github.com/drk1rd/wharf";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const out = path.join(root, "landing");
const version = JSON.parse(fs.readFileSync(path.join(root, "cli/package.json"), "utf8")).version;
const today = new Date().toISOString().slice(0, 10);

// Order, sidebar group, and a <title>/description written for search results.
const DOCS = {
  install: [1, "Get started", "Install Wharf: self-hosted databases in one command", "Install Wharf with one command or Docker Compose on Linux, macOS or a Raspberry Pi, put it behind HTTPS, and upgrade in place."],
  configuration: [2, "Get started", "Wharf configuration reference", "Every Wharf environment variable and its default: network and ports, capacity limits, offsite backups, MCP, metrics and alerts."],
  engines: [3, "Get started", "Engines: Postgres, MySQL, MongoDB, Redis and ClickHouse", "The database engines and versions Wharf runs, Postgres flavors with pgvector, PostGIS and TimescaleDB, connection URLs, fixed ports and resources."],
  cli: [4, "Use it", "The wharf CLI", "Create, branch, query and connect to databases from the terminal with the wharf CLI: npx wharfdb, TTLs, read-only queries, tokens and MCP setup."],
  mcp: [5, "Use it", "MCP server: databases for AI agents", "Connect Claude Code, Cursor or any MCP client to Wharf. Thirteen tools, read-only by default and enforced by the database, with every write audited."],
  branching: [6, "Use it", "Branches and throwaway databases", "Branch a database into an independent copy, give any database a TTL so it deletes itself, and create a database per pull request."],
  backups: [7, "Use it", "Backups and offsite storage (S3, R2, B2)", "Scheduled and on-demand backups for every engine, uploaded to S3, Cloudflare R2, Backblaze B2 or MinIO, with restore and download."],
  api: [8, "Use it", "HTTP API reference", "Wharf's HTTP API: databases, data browsing and queries, the auto-generated table REST API, backups, tokens, MCP and metrics."],
  security: [9, "Run it", "Security model", "How Wharf handles accounts, roles, personal and scoped tokens, engine-enforced read-only access, network exposure, TLS and the audit log."],
  operations: [10, "Run it", "Operations: metrics, alerts and insights", "Prometheus metrics, webhook alerts, slow-query insights, logs, reconciliation and capacity limits for a Wharf deployment."],
  roadmap: [11, "Run it", "Roadmap", "What's next for Wharf: point-in-time recovery, copy-on-write branches, SSO, pooling, more engines."],
};

const GROUPS = { guides: "Guides", compare: "Compare" };

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");

function frontmatter(src) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(src);
  if (!m) return [{}, src];
  const meta = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return [meta, src.slice(m[0].length)];
}

/** Markdown → HTML, collecting h2 ids for the on-page TOC and rewriting links. */
function render(md) {
  const toc = [];
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        if (depth === 1) return "";
        const id = slugify(text);
        if (depth === 2) toc.push([id, text.replace(/<[^>]+>/g, "")]);
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${text}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const external = /^https?:\/\//.test(href) && !href.startsWith(SITE);
        return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ""}${external ? ' rel="noopener"' : ""}>${text}</a>`;
      },
      code({ text, lang }) {
        return `<div class="code"><pre><code${lang ? ` class="lang-${esc(lang)}"` : ""}>${esc(text)}</code></pre><button class="copy" type="button" aria-label="Copy">Copy</button></div>\n`;
      },
      table(token) {
        const head = token.header.map((c) => `<th>${this.parser.parseInline(c.tokens)}</th>`).join("");
        const rows = token.rows.map((r) => `<tr>${r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join("")}</tr>`).join("");
        return `<div class="table"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });
  const h1 = /^#\s+(.+)$/m.exec(md)?.[1];
  return { html: marked.parse(md), toc, h1 };
}

const pages = [];

for (const [slug, [order, group, title, description]] of Object.entries(DOCS)) {
  const file = path.join(root, "docs", `${slug}.md`);
  const md = fs.readFileSync(file, "utf8");
  const { html, toc, h1 } = render(md);
  pages.push({ section: "docs", slug, order, group, title, description, h1: h1 ?? title, html, toc, md, source: `docs/${slug}.md`, path: `/docs/${slug}/` });
}

for (const file of fs.readdirSync(path.join(here, "pages")).sort()) {
  const [section, ...rest] = file.replace(/\.md$/, "").split("-");
  const slug = rest.join("-");
  const [meta, body] = frontmatter(fs.readFileSync(path.join(here, "pages", file), "utf8"));
  const { html, toc } = render(body);
  pages.push({
    section,
    slug,
    order: Number(meta.order ?? 99),
    group: GROUPS[section],
    title: meta.title,
    description: meta.description,
    h1: meta.h1 ?? meta.title,
    html,
    toc,
    md: body,
    source: `tools/sitegen/pages/${file}`,
    path: slug === "index" ? `/${section}/` : `/${section}/${slug}/`,
    hub: slug === "index",
  });
}

pages.sort((a, b) => (a.section === b.section ? a.order - b.order : a.section.localeCompare(b.section)));

const HEAD_COMMON = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0a0f17">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
<script>try{const t=localStorage.getItem('theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>`;

export function header(active = "") {
  const link = (href, label, key) => `<a href="${href}"${active === key ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<header class="top">
  <a class="brand" href="/"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons.svg#mark"/></svg>Wharf</a>
  <nav aria-label="Main">${link("/#features", "Features", "features")}${link("/#agents", "Agents", "agents")}${link("/compare/", "Compare", "compare")}${link("/docs/install/", "Docs", "docs")}${link("/guides/", "Guides", "guides")}<a href="${REPO}">GitHub</a></nav>
  <a class="ver" href="${REPO}/releases">v${version}</a>
  <button class="theme" type="button" aria-label="Switch between light and dark"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/></svg></button>
</header>`;
}

export function footer() {
  return `<footer class="foot">
  <div><a class="brand" href="/"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons.svg#mark"/></svg>Wharf</a><p>Open source under Apache-2.0. Nothing held back for a paid tier.</p></div>
  <nav aria-label="Footer"><a href="/docs/install/">Docs</a><a href="/guides/">Guides</a><a href="/compare/">Compare</a><a href="${REPO}">GitHub</a><a href="${REPO}/releases">Releases</a><a href="${REPO}/issues">Issues</a><a href="${REPO}/blob/main/SECURITY.md">Security</a><a href="/llms.txt">llms.txt</a></nav>
</footer>
<script src="/assets/site.js" defer></script>`;
}

function sidebar(current) {
  const groups = new Map();
  for (const p of pages.filter((p) => p.section === current.section && !p.hub)) {
    if (!groups.has(p.group)) groups.set(p.group, []);
    groups.get(p.group).push(p);
  }
  return [...groups]
    .map(
      ([g, list]) =>
        `<p>${esc(g)}</p><ul>${list.map((p) => `<li><a href="${p.path}"${p === current ? ' aria-current="page"' : ""}>${esc(p.h1.replace(/^Wharf vs /, "vs "))}</a></li>`).join("")}</ul>`
    )
    .join("");
}

function crumbs(p) {
  const list = [{ name: "Wharf", path: "/" }];
  if (p.section === "docs") list.push({ name: "Docs", path: "/docs/install/" });
  else list.push({ name: GROUPS[p.section], path: `/${p.section}/` });
  if (!p.hub) list.push({ name: p.h1, path: p.path });
  return list;
}

function pageHtml(p) {
  const siblings = pages.filter((q) => q.section === p.section && !q.hub);
  const i = siblings.indexOf(p);
  const prev = i > 0 ? siblings[i - 1] : null;
  const next = i >= 0 && i < siblings.length - 1 ? siblings[i + 1] : null;
  const cr = crumbs(p);
  const ld = [
    {
      "@context": "https://schema.org",
      "@type": p.section === "docs" ? "TechArticle" : "Article",
      headline: p.h1,
      description: p.description,
      url: SITE + p.path,
      dateModified: today,
      author: { "@type": "Organization", name: "Wharf", url: SITE },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: cr.map((c, n) => ({ "@type": "ListItem", position: n + 1, name: c.name, item: SITE + c.path })),
    },
  ];
  const hubList = p.hub
    ? `<div class="cards">${siblings
        .map((s) => `<a class="card" href="${s.path}"><h3>${esc(s.h1)}</h3><p>${esc(s.description)}</p></a>`)
        .join("")}</div>`
    : "";
  const activeKey = p.section === "docs" ? "docs" : p.section;
  return `<!doctype html>
<html lang="en">
<head>
${HEAD_COMMON}
<title>${esc(p.title)}${p.title.includes("Wharf") ? "" : " · Wharf"}</title>
<meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${SITE}${p.path}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${SITE}${p.path}">
<meta property="og:image" content="${SITE}/assets/og.png">
<meta property="og:site_name" content="Wharf">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>
<body class="doc">
${header(activeKey)}
<div class="docwrap">
  <aside class="side" aria-label="${esc(GROUPS[p.section] ?? "Docs")}">${sidebar(p)}</aside>
  <main>
    <nav class="crumbs" aria-label="Breadcrumb">${cr.map((c, n) => (n === cr.length - 1 ? `<span>${esc(c.name)}</span>` : `<a href="${c.path}">${esc(c.name)}</a>`)).join(" / ")}</nav>
    <article class="prose">
      <h1>${esc(p.h1)}</h1>
      ${p.hub ? `<p class="lead">${esc(p.description)}</p>` : ""}
      ${p.html}
      ${hubList}
    </article>
    <nav class="pager" aria-label="Pages">${prev ? `<a href="${prev.path}"><span>Previous</span>${esc(prev.h1)}</a>` : "<span></span>"}${next ? `<a class="next" href="${next.path}"><span>Next</span>${esc(next.h1)}</a>` : ""}</nav>
    <p class="edit"><a href="${REPO}/edit/main/${p.source}">Edit this page on GitHub</a></p>
  </main>
  ${p.toc.length > 1 ? `<nav class="toc" aria-label="On this page"><p>On this page</p><ul>${p.toc.map(([id, t]) => `<li><a href="#${id}">${esc(t)}</a></li>`).join("")}</ul></nav>` : "<div></div>"}
</div>
${footer()}
</body>
</html>
`;
}

function write(rel, content) {
  const file = path.join(out, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

// Remove previously generated sections so deleted pages don't linger.
for (const dir of ["docs", "guides", "compare"]) fs.rmSync(path.join(out, dir), { recursive: true, force: true });

for (const p of pages) write(`${p.path.slice(1)}index.html`, pageHtml(p));

// /docs/ itself → the first doc.
write(
  "docs/index.html",
  `<!doctype html><meta charset="utf-8"><title>Wharf docs</title><link rel="canonical" href="${SITE}/docs/install/"><meta http-equiv="refresh" content="0; url=/docs/install/"><a href="/docs/install/">Wharf docs</a>`
);

write(
  "404.html",
  `<!doctype html>
<html lang="en">
<head>
${HEAD_COMMON}
<title>Not found · Wharf</title>
<meta name="robots" content="noindex">
</head>
<body class="doc">
${header()}
<main class="notfound"><h1>Nothing docked here.</h1><p>That page doesn't exist, or moved. Try the <a href="/docs/install/">docs</a>, the <a href="/guides/">guides</a>, or the <a href="/">home page</a>.</p></main>
${footer()}
</body>
</html>
`
);

const urls = ["/", ...pages.map((p) => p.path)];
write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${SITE}${u}</loc><lastmod>${today}</lastmod></url>`).join("\n")}
</urlset>
`
);
write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

const SUMMARY =
  "Wharf is an open-source (Apache-2.0), self-hosted database platform. It creates PostgreSQL, MySQL, MongoDB, Redis and ClickHouse databases on your own server with Docker, hands back a connection URL, and gives each one a data browser, query editor, slow-query insights, scheduled and offsite (S3/R2/B2) backups, branches, throwaway databases with a TTL, scoped tokens and an audit log. It includes an MCP server so AI agents such as Claude Code can describe, query (read-only by default, enforced by the database), create and branch databases.";

write(
  "llms.txt",
  `# Wharf

> ${SUMMARY}

Current release: v${version}. Source: ${REPO}. Install: \`curl -fsSL ${SITE}/install.sh | sh\`. CLI: \`npx wharfdb\`.

${["docs", "guides", "compare"]
  .map(
    (section) =>
      `## ${section === "docs" ? "Docs" : GROUPS[section]}\n\n${pages
        .filter((p) => p.section === section)
        .map((p) => `- [${p.h1}](${SITE}${p.path}): ${p.description}`)
        .join("\n")}`
  )
  .join("\n\n")}
`
);

write(
  "llms-full.txt",
  `# Wharf\n\n> ${SUMMARY}\n\n` + pages.map((p) => `---\n\n# ${p.h1}\n\nURL: ${SITE}${p.path}\n\n${p.md.replace(/^#\s+.+\n/, "").trim()}\n`).join("\n")
);

// ---- home page ----
const FAQ = [
  ["What is Wharf?", "An open-source, self-hosted database platform. It creates PostgreSQL, MySQL, MongoDB, Redis and ClickHouse databases on your own server with Docker, gives you a connection URL, and gives each database a data browser, query editor, backups, branches and an MCP server for AI agents."],
  ["Is it free?", "Yes. Wharf is Apache-2.0 and every feature is in the open-source version. There's no paid tier and nothing phones home."],
  ["What does it need to run?", "One machine with Docker and Docker Compose: a VPS, a home server, a Raspberry Pi or a laptop. Wharf itself is two small containers, and its state is one SQLite file. Images are built for amd64 and arm64."],
  ["How is it different from Coolify or Dokploy?", "They deploy applications and can start database containers. Wharf does only databases, and goes further with each one: a data browser and query editor, slow-query insights, branches, throwaway databases with a TTL, scoped tokens and an MCP server. Many people run Wharf next to one of them."],
  ["Is it safe to give an AI agent access?", "Give it a read-only token. The agent then never sees a tool that can change anything, and every query it runs goes through the database's own read-only mode, so even SQL like SELECT 1; COMMIT; DROP TABLE is refused by Postgres itself. Writes by full-access tokens are recorded in the audit log."],
  ["Where do backups go?", "To this server's disk, and, if you set a bucket, to any S3-compatible storage: AWS S3, Cloudflare R2, Backblaze B2, MinIO. Restores fetch from the bucket when the local copy is gone."],
  ["Can it run my production database?", "Wharf runs the official engine images with scheduled offsite backups, fixed ports, TLS and monitoring, which suits small production workloads, internal tools and side projects. It doesn't yet do high availability, replicas or point-in-time recovery. Those are on the roadmap; until then, run critical, high-traffic databases on a managed service."],
  ["What happens to my databases if I upgrade or remove Wharf?", "Nothing. Each database is its own container and volume. Upgrading replaces only Wharf's two containers, and docker compose down stops Wharf while your databases keep running."],
];
const escText = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const home = fs
  .readFileSync(path.join(here, "home.html"), "utf8")
  .replace("{{HEAD}}", HEAD_COMMON)
  .replace("{{HEADER}}", header())
  .replace("{{FOOTER}}", footer())
  .replaceAll("{{VERSION}}", version)
  .replace("{{FAQ_HTML}}", FAQ.map(([q, a]) => `<details><summary>${escText(q)}</summary><p>${escText(a)}</p></details>`).join(""))
  .replace("{{FAQ_LD}}", FAQ.map(([q, a]) => JSON.stringify({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })).join(","));
write("index.html", home);

// The installer is served from the site so the one-liner is short.
fs.copyFileSync(path.join(root, "install.sh"), path.join(out, "install.sh"));

write(
  "_headers",
  `/assets/*
  Cache-Control: public, max-age=86400, stale-while-revalidate=604800

/install.sh
  Content-Type: text/plain; charset=utf-8
  Cache-Control: public, max-age=300

/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
`
);

console.log(`wrote ${pages.length} pages, 404, sitemap.xml, robots.txt, llms.txt, llms-full.txt into landing/`);
