# What's new

Each release's notes, newest first. The release page on GitHub shows the same notes.

## 0.48.0

- **Open WebUI as an agent.** Use the models on your own Open WebUI, wherever it runs (your computer, a server, a Hugging Face Space), in any chat. Settings → Agents → Open WebUI takes an API key (Settings → Account → API keys in Open WebUI) and the address you open it at, and the Model menu lists the models it offers. It runs through Qwen Code, like Qwen and DeepSeek, so it gets the same tools, modes and approvals.
- **Venice AI as an agent.** Settings → Agents → Venice takes a Venice API key (venice.ai/settings/api) and runs Venice's models in Qwen Code, with the same tools, modes and approvals as Qwen and DeepSeek. The Model menu lists the Venice models that can use tools, so new ones show up as Venice adds them. It starts on GLM 5.3.

## 0.47.5

- **Claude chats get a browser that doesn't stop them setting secrets.** A chat with Claude in Chrome also follows Chrome's safety rules for the whole chat, and one of them is never to enter keys, tokens or passwords, even when you ask. So since 0.47.3, chats on a server with Chrome wouldn't set a Worker's secrets. Claude chats now get Switchdesk's own browser instead: Microsoft's Playwright MCP, driving a Chrome window on that computer. It opens, reads, clicks and fills pages, all chats share one browser profile so sites stay signed in, and it doesn't bring Chrome's rules with it. Settings → General → "Browser for Claude chats" picks it, Claude in Chrome or none. If you'd ticked "Let Claude use Chrome", or the server turned it on, you now have Switchdesk's browser.

## 0.47.4

- **Scheduled tasks run on Switchdesk on a server, with no screen open.** In a browser tab the page's timer only ran while the tab was open, so a server now runs the ⏲ scheduled tasks itself. Each run is a chat in its folder, listed under Chats when it's done, and **Run now** starts one on the server. Nobody is there to answer, so whatever would ask is told no and the agent says so in its summary. A task can bring Claude Code settings of its own (`settingsFile`). See host/README.md.
- **Every hour between two times.** Every few hours can now keep to a window, such as every hour from 06:43 to 17:43 on weekdays.
- **Times keep to your clock.** A scheduled task's times are on the clock of whoever set it up, also when a server in another time zone runs it, and across clock changes.

## 0.47.3

- **Claude chats can use Chrome.** Settings → General → "Let Claude use Chrome" starts new Claude chats with Claude in Chrome, so Claude can open, read and click pages in Chrome on that computer, signed in as you there. On a server with Chrome on its desktop it's on unless you turn it off.
- **Installing git-lfs on the server no longer gets in the way of other installs.** In 0.47.2 it ran alongside the container's own setup and could take apt's lock while that setup installed Chrome and Claude Code, which then failed. It now runs once setup has finished, and waits for the lock.

## 0.47.2

- **Moving a project in parts keeps its folders where they were.** When a project was sent to Switchdesk on a server in several parts, a part that held only a folder with the project's own name (like BuzzOff/BuzzOff) was unpacked one level up. Parts now land exactly as sent.
- **Git LFS on the server.** Switchdesk's service script now installs git-lfs (and any packages in `SWITCHDESK_APT_PACKAGES`) on every start, so repos that keep big files in LFS work there.

## 0.47.1

- **Move your projects onto Switchdesk on a server.** Switchdesk on a server takes a project folder from another computer, with its Claude Code chats, and puts them where it can work on them: the folder in its projects folder and listed in Desk's projects, and the chats under Chats, ready to carry on there. The rest of each folder's Claude Code data comes too: its chats' subagents and its Claude memory. See host/README.md.

## 0.47.0

- **The whole of Switchdesk, from any browser, running on your server.** Start Switchdesk on a server with `--serve` and it runs with no windows, serving its own screen to your browsers: every project, chat, file, setting and past Claude Code session on that server, the same app as on your computer. Each screen is a window that lives on the server, so closing a tab or putting your phone down leaves its chats working, and opening it again brings them back mid-reply, with what they're waiting on you for. A second device opening the same folder joins that window. See host/README.md.
- **Switchdesk fits a phone.** On a phone-sized screen it's Desk at full width, with your projects and chats in a drawer (☰) and anything you open over the chat, with **‹ Chat** to go back.
- **A reload no longer loses a running chat.** Reloading the window (View → Reload) picks its running chats up again instead of leaving them working out of sight.
- **A plan shown twice opens once.** Picking a chat up again no longer opens a second tab for the same plan.

## 0.46.0

- **Run chats on a server, so they keep going when your computer is off.** New: **Switchdesk Host**, a small program you run on a server of yours next to Claude Code (`node bin/switchdesk-host.js`, see host/README.md). Add it in **Settings → Servers** with its address and token, and its chats show in the sidebar above this computer's, marked **Needs you** or **Working**. Click one to open it in the chat panel: the conversation, Allow and Deny on what it's waiting for (or an answer, for Claude's questions and plans), **Stop**, and a box to message it, which steers it while it works. **＋** by the server's name starts a chat there, in any of its projects.
- **No more chats stuck on a prompt.** On the server, Switchdesk's permission rules answer Claude Code's prompts in code: commands, edits, web and browser tools run, the always-ask list (`rm -rf`, force pushes and so on) comes to you, and a deny list is never run. They're set in the host's settings.json.
- **Your phone, from anywhere.** The host serves the same page as Settings → Phone over its own HTTPS address, so you can check in and approve things away from home Wi-Fi. **Sign in a phone** in Settings → Servers gives the code. The phone page on your computer shows the server's chats too, so one page covers both.
- **Notifications when a chat needs you or finishes,** through ntfy or any webhook, with a link straight to the chat.
- **Choose whether messages steer or queue in Desk.** Settings → General has a new switch, **Steer Claude with messages you send while it works**, on by default. On, a message you send while Claude works goes into the running turn and Claude takes it in at its next step, as in 0.43.0. Off, Desk queues it like Code does: it waits its turn, you can edit or remove it, and Enter in the empty box sends it now. Alt+Enter still starts a message in a chat of its own either way. It takes effect straight away, even on a chat that's already working.
- **Codex starts again on Windows.** With the Preview tools on (the default), every Codex chat on Windows stopped at once with "invalid type: string, expected a sequence in `mcp_servers.switchdesk_preview.args`". Windows was stripping the quotes from the settings Switchdesk hands Codex for its Preview tools. They're now written in a form that gets through unchanged, and paths with spaces in them (a Windows username like "Jo Smith") get through whole too. ([#18](https://github.com/slatermarketing/switchdesk/issues/18))

## 0.45.0

- **Agents no longer credit themselves in your commits and pull requests.** By default, Switchdesk now turns off the lines agents add about themselves: Claude Code's "Co-Authored-By: Claude" trailer, "Generated with Claude Code" and session link, Copilot's "Co-authored-by" trailer and Cursor's commit and PR attribution, and it tells every agent (Codex, Gemini, Qwen, Kimi and DeepSeek too) to leave them out. To have them back, turn on **Let agents credit themselves in commits and pull requests** in Settings → General. It applies to chats you start after changing it. Switchdesk changes only those keys in Copilot's and Cursor's own settings files and puts back what was there when you turn credit on again. Codex's own trailer also follows the commit attribution setting in your ChatGPT account.

## 0.44.0

- **Files the agent makes show as cards in the chat, like artifacts in Claude's app.** When a reply makes something for you (a PDF it exported, a deck, a Word document, an image, a page, notes), each file gets a card under the reply with its name, what kind of file it is and where it was saved. Click the card to see it beside the chat, **Open** to open it in its own app, or the folder button to show it in its folder. It works wherever the file was saved, so a board deck exported to Documents → Clients shows up, not just files in the project. Code the agent edits stays in the changes card as before.
- **Paths in a reply are clickable.** When the agent says "It's saved at C:\Users\…\deck.pdf", click the path to see the file.
- **Files, to find things again.** **Files** in Desk's sidebar lists everything agents have made in this project, newest first, grouped by day, with a search box. Each one opens, shows in its folder, or takes you back to the chat that made it. Opening a past chat brings its files back as cards and in the panel beside it.

## 0.43.1

- **The agent's Preview tools no longer get stuck on a closed page.** If a page in the Preview closed itself (some sign-in and sign-out pages do) or was otherwise torn down, the agent's Preview tools kept talking to the page that had gone and every call failed with "Invalid guestInstanceId" until you restarted Switchdesk; closing and reopening the Preview didn't help. Now the Preview opens the page again in its place and the tools carry on with it, and a crashed page reloads by itself.

## 0.43.0

- **In Desk, messages steer instead of queueing.** Send something while Claude is working and it goes straight into what Claude is doing: Claude takes it in at its next step and changes course, without stopping or starting over. Your message shows in the chat where you sent it, marked **Claude will see this at its next step** until it has. If Claude was already finishing, it answers your message straight after. Other agents can't be steered, so for them Desk stops the agent and sends your message, as **Send now** does. Code view still queues messages, as before.
- **Start something in its own chat.** While Claude works, **New chat ↗** by Send (or Alt+Enter, ⌥+Enter on a Mac) sends what you typed to a new chat that runs alongside this one, and you stay where you are, with a link to it. Claude does this itself, too: if you send it something unrelated while it works, it starts that in its own chat, says so, and carries on.

## 0.42.0

- **Desk looks much more like Claude's desktop app.** Anything you open while chatting (a file, a web preview, the board) now opens in a panel on the **right**, and the chat stays in the middle instead of being squeezed to the side. Drag the line between them to resize.
- **A quieter sidebar.** At the top: **New chat**, **Search chats** (Ctrl+K, or ⌘K on a Mac), **Board**, **Scheduled**, **Long runs** and **Compare agents**. Your chats are one line each, grouped by Pinned, Open now, Today and so on. At the bottom: who you're signed in as, with Settings beside it. Desk has no status bar any more; an update to install, skipped permission prompts and your plan limits show above your name instead.
- **Conversation and composer.** Your messages are bubbles on the right, replies are in a larger, easier-to-read column, and Copy and Retry show when you point at a reply (the latest keeps them). The box you type in is softer and rounder, with attach on the left and the model and send on the right. A new chat greets you with the box in the middle of the window; it moves to the bottom once you send.
- **Warmer colours in Desk,** in both light and dark. The chat's header is just its name and a couple of buttons. Code view is unchanged.

## 0.41.0

- **Open with Switchdesk opens the file.** Opening a file with Switchdesk (Open with, a double click, or `Switchdesk file.json` on the command line) now opens it in a tab, not just the app. If a window already has the file's folder, it opens there; otherwise Switchdesk opens the file's project (its git repo, or the folder it's in) in an empty window or a new one. It works whether Switchdesk was running or not, and folders open the same way.
- **Switchdesk is in the Open with menu.** On Windows, the installer adds Switchdesk to Open with for code and text files (.json, .js, .ts, .py, .md and the like) without changing what opens them by default, and adds **Open folder in Switchdesk** when you right-click a folder. On a Mac, Switchdesk is offered under Open With for the same files. Existing installs get these with this update.

## 0.40.0

- **Projects in Desk, like Claude's app.** The top of Desk's chat list is now the project you're in. Click it to swap to another (each one comes back with its own open chats, where you left them), find one by name, or make a **New project**: give it a name and, if you like, instructions, and Switchdesk makes its folder in Documents → Switchdesk Projects. **Instructions** are what every agent follows in that project's chats (they're kept in AGENTS.md, which Claude reads too). A new chat in a project opens on its home: the instructions, with Edit, and its latest chats. **Use a folder…** makes any folder a project.
- **Desk works more like Claude's app.** Pages the agent makes (HTML), drawings (SVG) and PDFs now show as themselves beside the chat, not as their text: a page runs, scripts and all, in a sandbox with no access to your computer or Switchdesk. **Code** (or **Text** for a PDF) flips to what's inside, and **Copy** copies it. The panel has a close button, and Escape closes it too; ▤ in the chat's header brings it back, and it comes back by itself when the agent makes something new.
- **Find your chats.** The chat list has a search box (Ctrl+K, or ⌘K on a Mac, in Desk), and chats are grouped by when you last used them: Today, Yesterday, Previous 7 days and so on. Hover over a chat to **rename** it or **pin** it to the top. Names and pins are kept across restarts and in both views.
- **Copy and Retry under each reply.** Copy copies what the agent wrote. Retry asks the same message again for a fresh reply; it only checks with you first when that would also undo later messages or put files back. Every code block in a reply has its own Copy button. In Desk, your messages show **Edit** (the same as Rewind in Code): it takes the conversation back to that message and puts it in the box to change.

## 0.39.1

- **Easier on your battery.** A chat's agent that's been idle for 10 minutes now stops, along with the MCP servers it started. Your next message starts it again on the same conversation, a few seconds slower. A chat that's working, waiting on you, or has something running in the background is left alone. Before, every chat you'd used that day kept its agent running.
- Settings now save in the background, at most once a second. Saving a window's tabs no longer sends every folder's tabs and chats to every other window. With a few windows open, that was a lot of work on every small change.
- Folders that tools rewrite constantly no longer wake Switchdesk up, like build caches and Unreal and Unity's generated folders. The phone page stops checking in while it's in the background.
- **Add to Claude Desktop works with the Microsoft Store version of Claude.** That version keeps its settings in a different folder, so Switchdesk didn't show up in it. Press the button again, then restart Claude.

## 0.39.0

- **Other apps can hand work to Switchdesk.** Claude Desktop, Cursor and other apps with MCP can now pass Switchdesk a coding task. It starts a chat in the folder they name, with the agent and mode they ask for, in its own copy if they like. They can then check on it, send follow-ups, stop it and read the result. Switchdesk opens a window for a folder that isn't open, and starts itself if it isn't running. Handed-over work is an ordinary chat, so you can watch it, answer what it asks and stop it yourself. To set it up, go to Settings → Other apps and press Add to Claude Desktop or Add to Cursor (then restart that app), or copy the entry for any other app. It works on this computer only.

## 0.38.0

- **Stop really stops a long run.** Stop (on the run's page, or "Stop the Long Run" in the command palette) now halts the agent mid-step and sends nothing more. Before, it only stopped the run from moving on, and the agent kept working. Finished milestones stay committed on the run's branch, and unfinished work stays in its copy.
- **Long runs can stop for you.** The plan can now include milestones only you can do, like play-testing or making a call. When the run reaches one, it asks you on a card in the run's chat, on its page and on your phone, and meanwhile carries on with anything that doesn't depend on it. Press Done (with a note if you like) or Skip it. What you say is passed on to the milestones after it.
- **Switchdesk runs each milestone's check itself.** A milestone can have a check command, like `npm test`. Switchdesk runs it before committing, and if it fails, the agent gets the output and fixes it. So "the tests pass" no longer rests on the agent's word. The run's page shows each check's result.
- **Long runs re-plan as they go.** After each milestone, the planner looks at what's left in light of what was learned. It can drop a milestone that's no longer needed or add one that's missing. The run's page lists any plan changes. You can turn this off when starting a run.

## 0.37.2

- **Long runs no longer get stuck sending "Carry on".** When the agent left something running in the background, such as an editor or a server, Switchdesk waited for it to finish before reading the milestone report. It never finished, so the run sat still and kept being told to carry on. Long runs now read the report as soon as the turn ends. A report with a Windows path in it (C:\Users\…), which isn't valid as written, is read too. A run picking up again now uses a report the agent already gave, rather than asking again.

## 0.37.1

- **A plan's to-dos tick off one at a time, as each is really done.** Before, finishing a turn ticked every to-do at once, even ones not started, like later stages waiting for your play-test. Now each to-do follows the agent's own to-do list and ticks only when the agent marks that one finished. The one being worked on shows as in progress. Ticks carry over to later turns in the same chat (say, "start stage 2"). When a turn ends partway, the plan's header says how far it got, like "4 of 11 done", rather than "Built ✓". Agents are now asked to keep their to-do list worded like the plan's, so the two match up.

## 0.37.0

- **A chat that hits its limit carries on when the limit resets.** When an agent runs out partway through and no other agent has room, the chat says when it will carry on, then picks up by itself once the limit resets. That's at the time the agent gives, or its plan window's reset, or every half hour when neither is known. It checks the clock, so it still goes after your computer has slept. Cancel stops it, and sending a message yourself does too. When other agents are ready you still get to pick one, with "wait and carry on at …" beside them. Turn it off in Settings → Usage. Long runs now wait for the reset too, rather than trying every 15 minutes.

## 0.36.0

- **Long runs have a page of their own.** It opens beside your files when the run starts, and 🌙 in the chat header shows how far it's got (like 🌙 3/7) and opens it again. A bar across the top shows every milestone, green when done and red when it didn't work out. The milestone being worked on shows what the agent is doing right now. Each milestone opens to show what it was meant to do, what it did, what its check found and the questions it answered for itself, with its commit and how long it took. When the run ends, a "Worth a look" box at the top lists anything that didn't work out and every assumption it made, next to Review and Merge.
- **A run no longer leaves a tab per step.** Each milestone's chats close once it's settled. They stay in your past chats, and "Open its chat" on the run's page brings one back. The run's chat keeps a small card instead of the long list.

## 0.35.0

- **Long runs, for leaving a big job overnight.** Press 🌙 in the chat header and say what you want done. The agent plans it as milestones, each with a "done when", and the plan opens as a document to edit. Press Build it and each milestone runs in a fresh chat, so the work doesn't get worse as one conversation fills up. A second agent checks each one against its "done when", sends it back for fixes if needed, and Switchdesk commits it on the run's own branch. Questions never stop the run: the agent picks what it would recommend and notes the question. Risky commands on your always-ask list are refused rather than left waiting. At a usage limit the run carries on in another agent, or waits for one to reset, and your computer stays awake while it works (keep the lid open and plugged in). In the morning you get a summary of every milestone, commit, question and assumption, with Review and Merge. Nothing is in your folder until you merge.

## 0.34.7

- **The mode and agent menus stay on screen.** In a narrow chat panel the menus under the composer ran past its right edge and cut off their descriptions. They now slide left and narrow to fit.

## 0.34.6

- **The usage meter in the status bar is right in every window.** Each window kept the plan limits from its own last chat turn, so with several windows open the status bar could show a reading from days ago while Settings → Usage showed the latest. Now every window shows the newest reading from any of them, and a 5-hour or weekly window that has reset since shows as empty until the next report.

## 0.34.5

- **Auto mode is now part of Agent.** The mode menu has Ask, Plan, Agent and Debug. Agent edits files and runs commands, and Settings → Permissions decides what asks you first, so there's one place for that instead of two. Chats that were on Auto carry on in Agent.

## 0.34.4

- **Claude's questions explain their options.** Each option now shows what it means under its name, instead of only on hover, so "Both" says both of what. Questions that take several answers let you pick several, and the card shows what you answered.
- Empty "Thought for a moment" blocks are gone. Those were thinking the model keeps to itself, so there was nothing to open. The empty AskUserQuestion row above a question is gone too.

## 0.34.3

- **Scroll up to read while the agent works.** New messages no longer pull you back to the bottom while you're reading further up. A **↓ Latest** button appears instead, and the chat follows along again once you're back at the end. Sending a message still takes you to the end.

## 0.34.2

- **Skip all permission prompts can now skip everything.** With prompts skipped, commands in "Always ask first" (rm -rf, git push --force and so on) still asked. That's still the default, but a new switch under Skip all turns those off too, and a prompt from one of those rules now offers "Allow, and stop asking about …".
- **Always allow no longer saves lines of code as commands.** A command that wrote a file with a here-document (`cat > file <<'EOF' …`) was read line by line, so Always allow saved things like "import" and "const p", and could save "rm", which would allow any rm without asking. Here-documents are now read as text, and Always allow never saves a rule for rm and other commands that delete or can't be undone. Rules like these already saved are removed when you update.

## 0.34.1

- **A chat started with no folder open now carries on when you open one.** Before, opening a folder cleared it. Now the conversation stays in its tab, and the agent gets everything so far with your next message, so it can pick up the work in that folder.

## 0.34.0

- **Every window on your phone.** Your phone now shows the chats from every Switchdesk window, with a tab for each folder (a dot marks one that needs you). Start a new chat in any of them from the phone.
- **Opening Switchdesk again opens a new window** in the one that's already running, instead of a second copy of the app. All your windows share one phone view, one set of settings and one usage count.
- **Switchdesk on your home screen.** The phone page has Switchdesk's icon and name, opens full screen from the home screen, and shows how to add it until you have.

## 0.33.1

- **Sign your phone in without the camera.** Settings → Phone now shows the address to open and a six-digit code to type on your phone, as well as the QR code. A code works once, for 10 minutes, and stops working after five wrong tries.

## 0.33.0

- **Check in from your phone.** Turn it on in Settings → Phone and scan the QR code. Your phone's browser then shows every chat and what it's doing. You can allow or deny what an agent is waiting on, read its latest messages, send it a message or start a new chat. It's off until you turn it on, and a phone has to scan the code once before it can see anything. Sign out every phone from the same page.
- **From anywhere, with Tailscale.** With Tailscale (free) on your computer and phone, check-in works on mobile data and public Wi-Fi too, encrypted and without opening anything to the internet. Tick Tailscale only so no Wi-Fi network can reach it at all.

## 0.32.0

- **Babysit a pull request.** Click Babysit it on a pull request and Switchdesk watches it until it's merged. Failing checks, new review comments and merge conflicts go to an agent in the PR's own copy, its fix is pushed for you, and the comments it fixed get a "Fixed in …" reply. It tells you when checks pass, stops after three tries on the same failing check, and stops when the PR is merged or closed.
- **Auto picks the agent for you.** Choose Auto at the top of the agent menu and Switchdesk runs each new chat on the agent or Claude account with the most room left on its plan. When one gets low or runs out mid-task, the chat carries on in the next one with the conversation so far, without you clicking anything.
- **Talk instead of typing.** The mic button next to the paperclip starts your computer's own dictation in the chat box (Win+H on Windows, Dictation on a Mac).

## 0.31.0

- **Carry on when an agent hits its limit.** When Claude, Codex or another agent runs out of usage, the error now offers buttons to carry on in another agent you're signed in to, or another Claude account, with the conversation so far. One click switches the chat and picks up where it stopped.

## 0.30.0

- **Every agent can connect services now.** Ask Codex, Cursor, Copilot, Kimi, Gemini, Qwen or DeepSeek to "connect me to Linear" (or Jira, Notion, Sentry, Asana, Stripe…), and Switchdesk opens the sign-in in your browser, keeps the sign-in safe, and gives that agent the service's tools from your next message. Switchdesk knows the address of well-known services; for others the agent can give it one. Switching agents mid-chat keeps the same connections.
- Settings → MCP servers has a section for these, with Sign in and Remove.
- claude.ai connectors (Gmail, Google Drive, Google Sheets and so on) still only work in Claude chats. If you ask another agent for one, it says so and suggests switching the chat to Claude.

## 0.29.2

- **Connecting a service takes one prompt.** Ask Claude to connect you to something, like Google Sheets. If you have it, Switchdesk signs you in. If you don't, it opens claude.ai's connector page so you can add it, waits, and picks it up as soon as it's there.
- A connector you turn on partway through a chat now works in that chat: it loads its tools with your next message, so you don't need to start a new chat.
- Claude now knows it can connect services itself in Switchdesk, instead of telling you to run /mcp or start a new session.

## 0.29.1

- Asking Claude to connect you to a claude.ai connector (like Atlassian Rovo for Jira) now works. In 0.29.0 Claude was told no servers were set up, because the sign-in ran in a fresh copy of Claude Code that hadn't loaded your connectors. It now signs in through the chat that asked, and falls back to Claude Code's own sign-in if that chat can't see the server either.

## 0.29.0

- **Connect services from the chat.** Ask Claude "connect me to Jira" (or Linear, Notion, a claude.ai connector…) and Switchdesk opens the sign-in page in your browser, then the server's tools are ready in the same chat. Claude adds the server first if it isn't set up yet.
- Settings → MCP servers has a **Sign in** button for servers that need it, lists your claude.ai connectors too, and signs in to a server you've just added straight away.
- Typing `/mcp` opens Settings → MCP servers, instead of saying to use the terminal.

## 0.28.2

- Switching to another chat tab opens it at its latest messages, instead of wherever the last chat was scrolled to.

## 0.28.1

- The chat list shows chats that are open now, so a new chat appears there straight away instead of "No chats in this folder yet".
- The website has a section on the Desk view.

## 0.28.0

- **Desk view, part two.** Files the agent makes or changes are listed beside the chat, with a preview of each (documents as text, images as images), and buttons to open it in its own app or show it in its folder. Permission cards say what the agent wants in plain words, with the command or change tucked underneath. A new chat offers a few starting points, like summarising a document or drafting an email.
- **About** in Settings (and Help → About Switchdesk, or the Switchdesk menu on a Mac): the version, links, and who makes Switchdesk.
- "Always allow" buttons name commands in quotes instead of showing stray backticks.

## 0.27.1

- The Mac downloads are back. 0.27.0 went out without them while Apple's signing service was refusing requests. Everything from 0.27.0 is in this release.

## 0.27.0

- **Desk view.** A Code | Desk switch in the top right. Desk hides the editor and puts the chat in the middle, with your chats down the left, closer to Claude's desktop app. Working in a folder is optional, and anything the agent opens shows beside the chat. Both views share the same chats, so you can switch mid-conversation.
- Connecting GitHub while Switchdesk was still checking the folder could leave the pull requests and issues empty until the next refresh. They now load straight away.
- The buttons under the chat box no longer wrap onto a second line when the chat panel is narrow.

## 0.26.3

- Mac installers are signed with a Developer ID and notarised.

## 0.26.2

- (Build only.)

## 0.26.1

- **Attach any file.** Files Switchdesk can't turn into text, such as certificates, zips, old .doc files or scanned PDFs, now attach anyway. The agent is told where the file is and opens it with its own tools. The paperclip's file picker shows all files by default.

## 0.26.0

- **Report a problem** from the Help menu, or from any error in a chat. It opens a GitHub issue with your version, system and agents already filled in. You read it and send it yourself.
- **Screenshots and a demo** in the README, so you can see what Switchdesk does before you download it.
- **A privacy section** in the README: Switchdesk has no account, no analytics and no telemetry.
- Signing for the Mac and Windows installers is ready to switch on.
- Fixes: the sidebar tabs fit again when Git has changes, the board shows a chat with a background task as running, long board titles end in "…", and the buttons under an agent's changes no longer wrap.

## 0.25.2

- **Chat with no folder open.** Any agent works as a plain AI chat, in a folder of its own, so nothing it writes lands in your files.

## 0.25.1

- A clean-up of the whole interface: checkboxes in dialogs sit next to their labels, Esc closes dialogs, notifications no longer cover the chat box, and small windows keep room for the editor.

## 0.25.0

- **The board**: every chat's work at a glance, and start several issues or tasks at once, each in its own copy of the folder.
- **Always ask first**: commands like `rm -rf` and `git push --force` ask you every time, even when prompts are skipped or the agent is in Auto.
- **✨ commit messages and pull requests** are written by the chat's own agent.
- **SSH folders**: code intelligence, tests, notebooks, the debugger and comparing agents all run on the host.

## 0.24.0

- **Pull request comments in the editor**: read, reply and comment on a line, or hand a comment to an agent to fix.
- **Pull requests from forks**: fixes are pushed to the fork's branch.
- **Linear**: start work on an issue assigned to you, and its pull request says it fixes it.

Earlier releases are on [GitHub](https://github.com/SlaterMarketing/switchdesk/releases).
