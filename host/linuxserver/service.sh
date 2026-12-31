#!/usr/bin/with-contenv bash
# s6 service for Switchdesk Host in a linuxserver.io container: copy it to
# /custom-services.d/switchdesk-host before /init runs. Settings come from the container's
# environment (SWITCHDESK_* , see bin/switchdesk-host.js).
export HOME=/config
export PATH="/config/.local/node/bin:/config/.local/bin:$PATH"
export SWITCHDESK_HOST_DIR="${SWITCHDESK_HOST_DIR:-/config/.switchdesk-host}"
export SWITCHDESK_PROJECTS="${SWITCHDESK_PROJECTS:-/config/projects}"
# Wait for the init script to have installed it.
until [ -f /config/.switchdesk-host-app/bin/switchdesk-host.js ] && [ -x /config/.local/node/bin/node ]; do sleep 5; done
cd /config
exec s6-setuidgid abc /config/.local/node/bin/node /config/.switchdesk-host-app/bin/switchdesk-host.js
