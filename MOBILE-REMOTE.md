# Switchdesk 0.45.0 — mobile controls

Unofficial source patch based on the supplied 0.45.0 archive.

## Run on macOS

Quit any running copy of Switchdesk first. Use Node.js 22 (the version used by upstream CI).

```sh
npm ci
npm start
```

To build macOS distribution files using upstream's build command:

```sh
npm run dist:mac
```

The upstream application identity and version are unchanged. Keep a backup of your existing application data and avoid running two copies with the same profile. Upstream updates can overwrite these changes.

## Phone

Enable Settings → Phone and pair your phone. Prefer Tailscale-only access. Sign in to your accounts under Settings → Agents on the Mac first.

- The phone shows the currently selected agent and account. Use the Agent / account selector to select a different signed-in local account. The change is applied when you send the next prompt. New chats also have an account selector.
- Existing chats keep their Switchdesk tab. For Codex and cross-agent changes, upstream's handover mechanism creates a new provider conversation, passing the previous conversation as text (the upstream handover truncates long transcripts). This is not a shared native Codex thread. Claude-to-Claude changes use upstream's shared session behavior.
- Switching is disabled while a chat is working, has queued messages, is part of an automated long run, or uses an SSH workspace. An explicit account selection disables Auto for that chat using the existing desktop behavior.
- Account usage shows each available account's reported 5-hour and weekly utilization, reset time in the phone's time zone, and when the data was last recorded. The compact composer shows both windows with their relative reset (`↻4h 50m`, `↻6d 13h`); tap it for the absolute reset times and detailed bars. The dashboard of all accounts starts collapsed. Missing or expired reports are identified, not estimated. The existing usage ledger is reused; no additional provider requests are made for quotas.
- The existing paired-phone authentication is required. Only account IDs, display names and quota information are sent to the phone, not credentials. The host revalidates the target account before switching.

- Model and effort controls use the selected account’s available configuration and apply to the next message. The first option follows desktop settings; explicit overrides are separate. A mode selector (Ask, Plan, Agent, Debug) applies to the next message and stays selected, as on the desktop. The composer groups account and mode on one line with model and effort below, becoming a single row on wide screens. The desktop UI is unchanged.

## Verification

```sh
node --test test/phone.test.js
```

Run the focused tests above. Full Electron and real Codex/Claude account integration, macOS packaging, and Android device testing are still required.
