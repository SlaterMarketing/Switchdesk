#!/usr/bin/with-contenv bash
# s6 service for Switchdesk on a server (--serve) in a linuxserver.io container: copy it to
# /custom-services.d/switchdesk before /init runs. It listens on SWITCHDESK_WEB_PORT (7420 here),
# and signs browsers in with SWITCHDESK_WEB_TOKEN (or SWITCHDESK_HOST_TOKEN); see host/README.md.
export HOME=/config
export PATH="/config/.local/node/bin:/config/.local/bin:$PATH"
export SWITCHDESK_WEB_PORT="${SWITCHDESK_WEB_PORT:-7420}"
export SWITCHDESK_WEB_TOKEN="${SWITCHDESK_WEB_TOKEN:-$SWITCHDESK_HOST_TOKEN}"
# Wait for the init script to have installed it.
until [ -x /config/.switchdesk-app/node_modules/.bin/electron ]; do sleep 5; done
cd /config/projects
# No display needed: it never opens a window.
exec s6-setuidgid abc /config/.switchdesk-app/node_modules/.bin/electron /config/.switchdesk-app --serve \
  --no-sandbox --ozone-platform=headless --disable-gpu
