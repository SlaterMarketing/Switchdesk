#!/usr/bin/with-contenv bash
# s6 service for Switchdesk on a server (--serve) in a linuxserver.io container: copy it to
# /custom-services.d/switchdesk before /init runs. It listens on SWITCHDESK_WEB_PORT (7420 here),
# and signs browsers in with SWITCHDESK_WEB_TOKEN (or SWITCHDESK_HOST_TOKEN); see host/README.md.
export HOME=/config
export PATH="/config/.local/node/bin:/config/.local/bin:$PATH"
export SWITCHDESK_WEB_PORT="${SWITCHDESK_WEB_PORT:-7420}"
export SWITCHDESK_WEB_TOKEN="${SWITCHDESK_WEB_TOKEN:-$SWITCHDESK_HOST_TOKEN}"
# Claude chats get Switchdesk's own browser (Chrome driven by Playwright, on the desktop's display so
# you can watch and sign in) unless Settings says otherwise. Set SWITCHDESK_CLAUDE_BROWSER to chrome
# (Claude in Chrome) or off to change the default here.
if command -v google-chrome >/dev/null 2>&1; then export SWITCHDESK_CLAUDE_BROWSER="${SWITCHDESK_CLAUDE_BROWSER:-playwright}"; fi
if [ -z "$DISPLAY" ] && [ -S /tmp/.X11-unix/X1 ]; then export DISPLAY=:1; fi
# Tools projects need that the image lacks (git-lfs, for repos that keep big files in LFS), put back
# on every start because the container's own system is reset when it is recreated. Here rather than
# in the init script, so it never holds apt's lock while another init script is installing things.
PACKAGES="${SWITCHDESK_APT_PACKAGES-git-lfs}"
missing=""
for p in $PACKAGES; do dpkg -s "$p" >/dev/null 2>&1 || missing="$missing $p"; done
if [ -n "$missing" ]; then
  echo "[switchdesk] installing$missing"
  apt-get -o DPkg::Lock::Timeout=600 update -qq >/dev/null \
    && DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y -qq --no-install-recommends $missing >/dev/null \
    || echo "[switchdesk] couldn't install$missing"
fi
# Wait for the init script to have installed it.
until [ -x /config/.switchdesk-app/node_modules/.bin/electron ]; do sleep 5; done
cd /config/projects
# No display needed: it never opens a window.
exec s6-setuidgid abc /config/.switchdesk-app/node_modules/.bin/electron /config/.switchdesk-app --serve \
  --no-sandbox --ozone-platform=headless --disable-gpu
