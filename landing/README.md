# wharf.drk1rd.com

Static files, served as-is. Most of this folder is generated, so don't edit the generated files by hand:

| Path | Source |
|---|---|
| `index.html` | `tools/sitegen/home.html` |
| `docs/` | `docs/*.md` at the repository root |
| `guides/`, `compare/` | `tools/sitegen/pages/*.md` |
| `sitemap.xml`, `robots.txt`, `llms.txt`, `llms-full.txt`, `404.html`, `_headers` | generated |
| `install.sh` | copied from the repository root |
| `assets/`, `favicon.svg` | hand-written, edit here |

Regenerate after changing any source:

```bash
cd tools/sitegen && npm install && npm run build
```

## Cloudflare Pages

- Build command: none
- Build output directory: `landing`
- Custom domain: `wharf.drk1rd.com`

`_headers` sets caching and security headers, and serves `install.sh` as text.

## Preview

```bash
npx http-server landing -p 4321
```
