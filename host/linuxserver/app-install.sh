#!/bin/bash
# Installs (or updates) Switchdesk itself in a linuxserver.io container (webtop and friends), to run
# with no windows (--serve) and serve its screen to your browsers and phone. /config is the home
# folder of the user `abc`. Run it as root from a custom-cont-init.d script:
#
#   SWITCHDESK_REF=<tag or commit> bash app-install.sh
#
# Then app-service.sh, copied to /custom-services.d/switchdesk before /init, runs it as abc, so it
# shares abc's Claude Code sign-in, files and projects.
set -euo pipefail

REF="${SWITCHDESK_REF:-main}"
APP=/config/.switchdesk-app
NODE_DIR=/config/.local/node
NODE_MAJOR=22

log() { echo "[switchdesk] $*"; }

# Node, kept in /config so it survives the container being recreated.
if [ ! -x "$NODE_DIR/bin/node" ] || [ "$("$NODE_DIR/bin/node" -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  arch="$(uname -m)"; case "$arch" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; esac
  ver="$(curl -fsSL https://nodejs.org/dist/index.json | grep -o "\"version\":\"v${NODE_MAJOR}\.[0-9.]*\"" | head -1 | cut -d'"' -f4)"
  log "installing Node $ver"
  rm -rf "$NODE_DIR" && mkdir -p "$NODE_DIR"
  curl -fsSL "https://nodejs.org/dist/$ver/node-$ver-linux-$arch.tar.gz" | tar -xz -C "$NODE_DIR" --strip-components=1
fi
export PATH="$NODE_DIR/bin:$PATH"

# Tools projects need that the image lacks (git-lfs, for repos that keep big files in LFS). The
# container's own system is reset when it is recreated, so they are put back on every start.
PACKAGES="${SWITCHDESK_APT_PACKAGES-git-lfs}"
missing=""
for p in $PACKAGES; do dpkg -s "$p" >/dev/null 2>&1 || missing="$missing $p"; done
if [ -n "$missing" ]; then
  log "installing$missing"
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends $missing >/dev/null || log "couldn't install$missing"
fi

# Already at this REF: nothing to do (a restart stays quick).
if [ -f "$APP/.ref" ] && [ "$(cat "$APP/.ref")" = "$REF" ] && [ -x "$APP/node_modules/.bin/electron" ]; then
  log "already at $REF"
else
  tmp="$(mktemp -d)"
  log "fetching Switchdesk at $REF"
  curl -fsSL "https://codeload.github.com/SlaterMarketing/switchdesk/tar.gz/$REF" | tar -xz -C "$tmp" --strip-components=1
  log "installing its packages and Electron (a minute or two)"
  (cd "$tmp" && npm ci --no-audit --no-fund --loglevel=error)
  echo "$REF" > "$tmp/.ref"
  rm -rf "$APP.old"
  [ -d "$APP" ] && mv "$APP" "$APP.old"
  mv "$tmp" "$APP"
  rm -rf "$APP.old"
fi
mkdir -p /config/projects
# By number: run before /init, abc still has its image UID, and /init gives it PUID/PGID.
chown -R "${PUID:-1000}:${PGID:-1000}" "$APP" "$NODE_DIR" /config/projects
log "ready: Switchdesk $(node -p "require('$APP/package.json').version") ($REF)"
