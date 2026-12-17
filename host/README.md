# Switchdesk on a server

There are two ways to run Switchdesk on a server of yours. **The whole app** (below) is the one to use: the same Switchdesk as on your computer, every project, chat, file, setting and past Claude Code session on the server, opened in any browser, your phone's included. **Switchdesk Host** (further down) is the smaller one from 0.46.0: a chat list and cards, shown inside Switchdesk on your computer.

## The whole app, in your browser

```sh
git clone https://github.com/SlaterMarketing/switchdesk && cd switchdesk && npm ci
SWITCHDESK_WEB_PORT=7420 npx electron . --serve --no-sandbox --ozone-platform=headless --disable-gpu
```

`--serve` starts Switchdesk with no windows. It needs no display. The log prints a sign-in link (`https://your-address/?t=<token>`) and a six-digit code: open the link on each device once, and it stays signed in for a year.

- **Every screen is a window that lives on the server.** Close the tab, or let the phone put it to sleep, and its chats carry on; open it again and they're there, still working, with anything they're waiting on you for. A second device that opens a folder already open elsewhere joins that window, so your laptop and your phone look at the same chats.
- **On a phone** it's Desk, full width: ☰ opens your projects and chats, and anything you open (a plan, a file) covers the chat until you tap **‹ Chat**.
- **What happens on your device:** links open in your browser, and the paperclip sends files from your device to the server. Opening a folder picks one on the server.
- **Permissions:** on first start it answers agents' prompts itself (Settings → Permissions → skip prompts), still asks about the always-ask list, and never runs `ssh`, `scp`, `docker` or `kubectl`. Change it in Settings like on your computer.
- Settings: `SWITCHDESK_WEB_PORT` (7421), `SWITCHDESK_WEB_BIND` (0.0.0.0), `SWITCHDESK_WEB_TOKEN` (made once and kept in Switchdesk's data folder otherwise), `SWITCHDESK_PUBLIC_URL` (the HTTPS address, for the link it prints and a Secure cookie).
- Put it behind HTTPS and an identity check such as Cloudflare Access, as for the host below.
- Not in the browser yet: the Preview pane (it's Electron's own browser) and dragging files onto the page.
- **Scheduled tasks run on the server.** In a browser the page only runs while its tab is open, so the server runs the ⏲ scheduled tasks itself, every half minute starting whatever is due, whether or not a screen is open. Each run is a chat in its folder that closes when its turn ends and is then under Chats; **Run now** asks the server. Nobody is there to answer, so anything that would ask is told no, and the agent says so in its summary. A run that goes on for over three hours is stopped. A task can bring Claude Code settings of its own: set `settingsFile` on it in settings.json to a JSON file on the server (its own `permissions` or `hooks`, for a task that reads people's messages, say), and its runs use them on top of Switchdesk's.

**Moving projects onto it.** `POST /web/import/project?name=<folder name>&from=<its path on the old computer>` with a `.tar.gz` of the folder as the body puts it in the projects folder (`SWITCHDESK_PROJECTS`, `~/projects` by default) and answers `{ "path": "<where it went>" }`. An archive of the folder itself (one top-level folder with its name) is unwrapped; add `replace=1` to send a big folder in several parts into the same place, and then nothing is unwrapped (`unwrap=1` or `unwrap=0` overrides that). Then `POST /web/import/session?cwd=<that path>&from=<the old path>&id=<session id>` with each of the folder's Claude Code chats (`~/.claude/projects/<folder>/<id>.jsonl`) as the body puts it where Claude Code looks for the new folder's chats, with the old path in it changed to the new one, so it shows under Chats and resumes. For the rest of the folder's Claude Code data (each chat's `<id>/subagents` folder, the `memory` folder and so on), `POST /web/import/claude?cwd=<that path>&from=<the old path>` with a `.tar.gz` of the contents of `~/.claude/projects/<folder>` puts it in the new folder's place, with the old path changed in text files; only plain files are taken, not links, and files already there with the same name are replaced. All three take `Authorization: Bearer <token>` and `x-switchdesk: 1` (and Cloudflare Access's service-token headers if it's behind Access).

In a linuxserver.io container (webtop and friends), `linuxserver/app-install.sh` installs it into `/config` from a custom-cont-init.d script, and `linuxserver/app-service.sh` is its s6 service.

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

When Google Chrome is installed there, Claude chats start with Claude in Chrome on (`SWITCHDESK_CLAUDE_CHROME=1`; set it to `0` to start them without it), so Claude can use the desktop's Chrome and its sign-ins. Chrome has to be open on the desktop with the Claude in Chrome extension signed in to the same claude.ai account as Claude Code. Settings → General → "Let Claude use Chrome" overrides it, and each project's 🌐 Chrome button at the top of Desk overrides both for that project's chats. A chat with Chrome follows Chrome's safety rules, so it won't enter keys or passwords; turn Chrome off for a project where you want Claude to set secrets.

## Security

The host runs commands as you, on a machine where Claude is signed in, so treat its address like an SSH port:

- **Put it behind an identity check.** With Cloudflare Tunnel, add a Cloudflare Access application for its hostname: your email (one-time code or SSO) for the phone, and a **service token** for Switchdesk, which you paste into Settings → Servers (Access client ID and secret). The host's own token is then a second lock.
- **Keep the token secret.** It's in `token` in the data folder (mode 600). Anyone with it can use your chats. Delete the file and restart to make a new one.
- **Give the machine only what it needs.** No production credentials, scoped API tokens, its own browser profile, and backups of the data folder.
