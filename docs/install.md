# Install Wharf

Wharf runs as two containers next to the Docker daemon on one machine: the **control plane** (API, scheduler, MCP server) and the **web** UI. Every database you create is another container on the same machine, with its own volume and a fixed port.

You need Docker Engine 24+ with the Compose v2 plugin, on Linux, macOS or Windows (WSL2). Images are published for `linux/amd64` and `linux/arm64`, so a Raspberry Pi 5, an Ampere or Graviton VPS and an Apple Silicon Mac all work.

## One command

```bash
curl -fsSL https://wharf.drk1rd.com/install.sh | sh
```

The script checks for Docker, downloads the Compose file for the latest release into `~/wharf` (set `WHARF_HOME` to change it), writes a `.env` with a generated admin token, and starts Wharf. It doesn't install Docker and doesn't need root beyond access to the Docker socket. Read it first if you like: [install.sh](https://github.com/drk1rd/wharf/blob/main/install.sh).

Open `http://<your-server>:5173`. The first screen asks where this deployment lives (an IP or a domain, used to build connection URLs) and then creates your **superadmin** account. Nothing works until that account exists, so a fresh instance is never open to anyone.

## Docker Compose by hand

```bash
mkdir wharf && cd wharf
curl -fsSLO https://raw.githubusercontent.com/drk1rd/wharf/main/deploy/docker-compose.yml
docker compose up -d
```

| Service | Default address | What it is |
|---|---|---|
| web | `http://localhost:5173` | the UI, and a proxy for `/api`, `/mcp` and `/metrics` |
| control-plane | `http://localhost:8080` | the API, MCP at `/mcp`, Prometheus at `/metrics` |

Pin a release with `WHARF_VERSION=v0.2.0`. Without it, Compose pulls `latest`. Everything else is optional; see [Configuration](/docs/configuration/).

## Upgrading

```bash
cd ~/wharf
curl -fsSL https://wharf.drk1rd.com/install.sh | sh     # or: docker compose pull && docker compose up -d
```

Your metadata lives in the `wharf-control-plane-data` volume and every database in its own `wharf-<id>` volume. An upgrade replaces the two Wharf containers and never touches either. Schema changes to Wharf's own SQLite store are additive and run on start.

Databases keep running while the control plane restarts. On start, Wharf reconciles what Docker reports with what it has recorded. A database whose container was stopped outside Wharf shows as stopped, not as running with a dead URL.

## HTTPS and a domain

Put any reverse proxy in front of port 5173 and set `WHARF_COOKIE_SECURE=true` so session cookies are marked `Secure`. With Caddy:

```
wharf.example.com {
  reverse_proxy localhost:5173
}
```

For a quick trial from a laptop, `cloudflared tunnel --url http://localhost:5173` gives you a public HTTPS URL without opening ports.

This covers the web UI and API. Database connections go straight to their own ports, not through the proxy: see [Security](/docs/security/) for `WHARF_BIND_ADDRESS` and per-database TLS.

## From source

```bash
git clone https://github.com/drk1rd/wharf && cd wharf/deploy
docker compose -f docker-compose.yml -f docker-compose.build.yml up --build
```

For development without containers for Wharf itself (databases still run in Docker):

```bash
npm install
npm run dev:control-plane   # :8080, talks to /var/run/docker.sock
npm run dev:web             # :5173, proxies /api to :8080
```

## Uninstalling

```bash
cd ~/wharf && docker compose down        # stops Wharf, keeps every database running
```

Delete databases from the UI or with `wharf rm` first if you want them gone. `docker compose down -v` also removes Wharf's own metadata volume, after which Wharf no longer knows about databases still running.
