#!/bin/sh
# Wharf installer — https://wharf.drk1rd.com
#
#   curl -fsSL https://wharf.drk1rd.com/install.sh | sh
#
# Installs Wharf into ~/wharf (or $WHARF_HOME): downloads the compose file for
# the latest release, generates an admin token, and starts it with Docker
# Compose. Re-running it upgrades in place; your data lives in Docker volumes
# and is never touched. It does not install Docker for you.
set -eu

REPO="drk1rd/wharf"
WHARF_HOME="${WHARF_HOME:-$HOME/wharf}"
VERSION="${WHARF_VERSION:-}"

say() { printf '\033[1;33m▸\033[0m %s\n' "$1"; }
fail() { printf '\033[1;31m✗\033[0m %s\n' "$1" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "Docker is required: https://docs.docker.com/engine/install/"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required (the 'docker compose' plugin)."
docker info >/dev/null 2>&1 || fail "Can't reach the Docker daemon. Is it running, and can $(id -un) use it?"
command -v curl >/dev/null 2>&1 || fail "curl is required."

if [ -z "$VERSION" ]; then
  VERSION=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n1)
  [ -n "$VERSION" ] || fail "Couldn't find the latest release. Set WHARF_VERSION=vX.Y.Z and retry."
fi

say "Installing Wharf $VERSION into $WHARF_HOME"
mkdir -p "$WHARF_HOME"
cd "$WHARF_HOME"

curl -fsSL "https://raw.githubusercontent.com/$REPO/$VERSION/deploy/docker-compose.yml" -o docker-compose.yml

if [ ! -f .env ]; then
  token=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  # Best guess at the address other machines reach this one by; editable later in Settings.
  public_host=$(hostname -I 2>/dev/null | awk '{print $1}')
  [ -n "$public_host" ] || public_host=localhost
  cat > .env <<ENV
WHARF_VERSION=$VERSION
WHARF_TOKEN=$token
WHARF_PUBLIC_HOST=$public_host
# 127.0.0.1 keeps database ports private to this machine.
WHARF_BIND_ADDRESS=0.0.0.0
WHARF_WEB_PORT=5173
ENV
  chmod 600 .env
  say "Wrote $WHARF_HOME/.env (admin token generated, mode 600)"
else
  sed -i.bak "s/^WHARF_VERSION=.*/WHARF_VERSION=$VERSION/" .env && rm -f .env.bak
  say "Kept your existing .env, pinned to $VERSION"
fi

say "Pulling images and starting"
docker compose pull -q
docker compose up -d

port=$(sed -n 's/^WHARF_WEB_PORT=//p' .env)
host=$(sed -n 's/^WHARF_PUBLIC_HOST=//p' .env)
printf '\n\033[1;32m✓ Wharf is running.\033[0m\n\n'
printf '  Open   http://%s:%s  and create your superadmin account.\n' "${host:-localhost}" "${port:-5173}"
printf '  CLI    npx wharfdb login   (WHARF_API_URL=http://%s:8080)\n' "${host:-localhost}"
printf '  Files  %s\n\n' "$WHARF_HOME"
