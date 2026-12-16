#!/bin/bash
# Installs (or updates) Switchdesk Host in a linuxserver.io container (webtop and friends), where
# /config is the home folder of the user `abc`. Run it as root from a custom-cont-init.d script:
#
#   SWITCHDESK_REF=<tag or commit> bash install.sh
#
# Then the s6 service in this folder (service.sh, copied to /custom-services.d/switchdesk-host before
# /init) runs it as abc, so it shares abc's Claude Code sign-in and files.
set -euo pipefail

REF="${SWITCHDESK_REF:-main}"
APP=/config/.switchdesk-host-app
NODE_DIR=/config/.local/node
NODE_MAJOR=22

log() { echo "[switchdesk-host] $*"; }

# Node, kept in /config so it survives the container being recreated.
if [ ! -x "$NODE_DIR/bin/node" ] || [ "$("$NODE_DIR/bin/node" -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  arch="$(uname -m)"; case "$arch" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; esac
  ver="$(curl -fsSL https://nodejs.org/dist/index.json | grep -o "\"version\":\"v${NODE_MAJOR}\.[0-9.]*\"" | head -1 | cut -d'"' -f4)"
  log "installing Node $ver"
  rm -rf "$NODE_DIR" && mkdir -p "$NODE_DIR"
  curl -fsSL "https://nodejs.org/dist/$ver/node-$ver-linux-$arch.tar.gz" | tar -xz -C "$NODE_DIR" --strip-components=1
fi

# Switchdesk's source at REF: only what the host runs (bin/ and src/), no npm packages needed.
tmp="$(mktemp -d)"
log "fetching Switchdesk at $REF"
curl -fsSL "https://codeload.github.com/SlaterMarketing/switchdesk/tar.gz/$REF" | tar -xz -C "$tmp" --strip-components=1
rm -rf "$APP.new" && mkdir -p "$APP.new"
cp -r "$tmp/bin" "$tmp/src" "$tmp/package.json" "$APP.new/"
rm -rf "$tmp" "$APP" && mv "$APP.new" "$APP"
mkdir -p /config/projects /config/.switchdesk-host
# By number: run before /init, abc still has its image UID, and /init gives it PUID/PGID.
chown -R "${PUID:-1000}:${PGID:-1000}" "$APP" "$NODE_DIR" /config/projects /config/.switchdesk-host
chmod 700 /config/.switchdesk-host
log "ready: Switchdesk Host $("$NODE_DIR/bin/node" "$APP/bin/switchdesk-host.js" --version) ($REF)"
