# Switchdesk Host

Run Switchdesk's chats on a server of yours, so they keep working when your computer is off.

- **Switchdesk on your computer** shows the server's chats in the sidebar, beside your own, with the same Allow / Deny cards and a box that steers the chat while it works (Settings → Servers).
- **Your phone** gets the same page as Settings → Phone, served by the server: every chat, what it's waiting on you for, and a box to message it, from anywhere.
- **Notifications** (optional) through [ntfy](https://ntfy.sh) or any webhook, when a chat needs you or finishes.

Each chat is a Claude Code process on the server, driven the same way Switchdesk drives it on your computer (`claude -p` over stream-json). Permission prompts are answered by Switchdesk's own rules in code (see below), so there's no terminal prompt for a chat to get stuck on. What the rules don't answer waits for you, on your phone or in Switchdesk.

## What it needs

- Node 18 or later. No npm packages: the host only uses Node's own modules.
- Claude Code installed and signed in, as the user the host runs as.
- An HTTPS address for it, ideally behind an identity check such as Cloudflare Access (see Security).

## Run it

```sh
git clone https://github.com/SlaterMarketing/switchdesk && cd switchdesk
node bin/switchdesk-host.js          # starts on port 7420
node bin/switchdesk-host.js token    # the token Switchdesk signs in with
```

The log prints a six-digit code: open the server's address on your phone and type it to sign the phone in. Switchdesk → Settings → Servers → **Sign in a phone** makes a new one any time.

Projects are the folders in `~/projects` (each folder is one; Home is the home folder). Chats are kept in `~/.switchdesk-host`, so they survive a restart, and Claude resumes each from where it was.

### Settings

Environment variables:

| Variable | What | Default |
| --- | --- | --- |
| `SWITCHDESK_HOST_PORT`, `SWITCHDESK_HOST_BIND` | where it listens | `7420`, `0.0.0.0` |
| `SWITCHDESK_HOST_DIR` | chats, token and settings.json | `~/.switchdesk-host` |
| `SWITCHDESK_PROJECTS` | the projects folder | `~/projects` |
| `SWITCHDESK_HOST_NAME` | the name Switchdesk shows | the hostname |
| `SWITCHDESK_PUBLIC_URL` | its https address (notification links, secure cookies) | |
| `SWITCHDESK_NTFY`, `SWITCHDESK_NTFY_TOKEN` | an ntfy topic URL to notify, and its token | |
| `SWITCHDESK_WEBHOOK` | a URL that gets JSON when a chat needs you or is done | |
| `SWITCHDESK_NOTIFY_DONE` | `0` to only notify when a chat needs you | `1` |

`settings.json` in the data folder holds the permission rules, the same keys as Switchdesk's Settings → Permissions:

```json
{
  "mode": "agent",
  "permissions": {
    "commands": true, "edits": true, "web": true, "otherTools": true,
    "ask": ["rm -rf", "git push --force", "terraform apply", "npm publish"],
    "deny": ["ssh", "scp", "docker", "kubectl"]
  }
}
```

- `deny`: never run, checked first. `ask`: always comes to you, whatever else says yes.
- `commands`, `edits`, `web`: run commands, edit files in the projects, and fetch pages without asking.
- `otherTools`: tools the rules don't know (a browser's, other MCP tools) run without asking. Claude's questions and plans always come to you.
- `mode`: `agent` (the default) is Claude Code's acceptEdits with these rules on top. `auto` adds Claude's own classifier, which can block things on its own, and `plan` starts every chat with a plan for you to approve.

## In a linuxserver.io container (webtop)

`linuxserver/` has an installer and an s6 service for [webtop](https://docs.linuxserver.io/images/docker-webtop/) and the other linuxserver.io images, where `/config` is the home folder. In the container's custom init script (custom-cont-init.d), as root:

```sh
SWITCHDESK_REF=<release tag> bash /path/to/install.sh
```

and copy `linuxserver/service.sh` to `/custom-services.d/switchdesk-host` before `/init` starts (in the compose file's entrypoint, say), so s6 runs it as `abc` with the same Claude Code sign-in as the desktop.

## Security

The host runs commands as you, on a machine where Claude is signed in, so treat its address like an SSH port:

- **Put it behind an identity check.** With Cloudflare Tunnel, add a Cloudflare Access application for its hostname: your email (one-time code or SSO) for the phone, and a **service token** for Switchdesk, which you paste into Settings → Servers (Access client ID and secret). The host's own token is then a second lock.
- **Keep the token secret.** It's in `token` in the data folder (mode 600). Anyone with it can use your chats. Delete the file and restart to make a new one.
- **Give the machine only what it needs.** No production credentials, scoped API tokens, its own browser profile, and backups of the data folder.
