// Your phone's view of this window's chats (the page itself is in src/phone.js): what each chat is
// doing, what it's waiting on you for, its latest messages, and sending it a message.
'use strict';

const phoneCards = new WeakMap(); // card element -> its id for the phone
let phoneCardIds = 0;
const cardId = (el) => (phoneCards.has(el) ? phoneCards.get(el) : (phoneCards.set(el, `c${++phoneCardIds}`), phoneCards.get(el)));

function phoneChat(chat) {
  const waitingCards = [...chat.el.querySelectorAll('.card.approval:not(.resolved), .card.plan:not(.resolved)')];
  const messages = [...chat.el.querySelectorAll('.msg-user, .msg-text')]
    .filter((el) => el.classList.contains('msg-user') || !el.closest('.msg-user'))
    .slice(-30)
    .map((el) => ({ role: el.classList.contains('msg-user') ? 'user' : 'agent', text: (el.classList.contains('msg-user') ? [...el.childNodes].filter((n) => !(n.classList && n.classList.contains('rewind-btn'))).map((n) => n.textContent).join('') : el.innerText).trim().slice(0, 4000) }))
    .filter((m) => m.text);
  const last = messages[messages.length - 1];
  return {
    id: chat.id,
    title: chat.title,
    agent: agentLabel(chat),
    folder: state.folder ? state.folder.name : '',
    busy: !!chat.busy,
    waiting: waitingCards.length > 0,
    last: last ? last.text.slice(0, 200) : '',
    messages,
    asks: waitingCards.map((el) => ({
      id: cardId(el),
      title: (el.phone && el.phone.title) || ($('h4', el) || {}).textContent || 'Waiting for you',
      detail: el.phone ? el.phone.detail : '',
      choices: el.phone ? el.phone.choices : [],
    })),
  };
}

// Only expose account IDs and display names to the paired phone, never credentials.
const phoneCheckingAccounts = new Set();
function phoneTargets() {
  if (state.folder && state.folder.remote) return [];
  const out = [];
  for (const a of acct.accounts) {
    if (!acct.status.has(a.id) && !phoneCheckingAccounts.has(a.id)) {
      phoneCheckingAccounts.add(a.id);
      accountStatus(a.id).finally(() => phoneCheckingAccounts.delete(a.id));
    }
    if (acct.status.get(a.id)?.loggedIn) out.push({ key: `claude:${a.id}`, label: `Claude · ${a.name}` });
  }
  for (const a of agentState.list) {
    if (a.id === 'claude') continue;
    for (const x of agentAccounts(a.id)) {
      const k = statusKey(a.id, x.id);
      if (!agentState.status.has(k) && !phoneCheckingAccounts.has(k)) {
        phoneCheckingAccounts.add(k);
        agentStatus(a.id, false, x.id).finally(() => phoneCheckingAccounts.delete(k));
      }
      const status = agentState.status.get(k);
      if (status?.installed && status.loggedIn) out.push({ key: `${a.id}:${x.id}`, label: `${a.label} · ${x.name}` });
    }
  }
  return out.map((x) => ({ ...x, config: phoneConfig(x.key) }));
}

const phoneModelCache = new Map();
const phoneCodexEfforts = ['low', 'medium', 'high', 'xhigh'];
const phoneClaudeEfforts = ['low', 'medium', 'high', 'xhigh', 'max'];
function phoneConfig(key) {
  const [id, account] = key.split(':');
  const settings = state.settings || {};
  const model = id === 'claude' ? settings.model || '' : (settings.agentModels || {})[id] || '';
  const effort = (id === 'claude' || id === 'codex') ? ($('#effort-select')?.value || '') : '';
  let models = [], loading = false;
  if (id === 'claude') models = CLAUDE_MODELS.filter(([id]) => id).map(([id, label]) => ({ id, label }));
  else if (id === 'codex') {
    let cached = phoneModelCache.get(key);
    if (!cached) phoneModelCache.set(key, cached = { models: [], at: 0, pending: false });
    if (!cached.pending && Date.now() - cached.at > (cached.models.length ? 300000 : 60000)) {
      cached.pending = true;
      desk.agents.models(id, account).then((list) => { cached.models = Array.isArray(list) ? list : []; }).catch(() => {}).finally(() => { cached.at = Date.now(); cached.pending = false; });
    }
    models = cached.models;
    loading = cached.pending && !models.length;
  } else {
    const info = agentInfo(id);
    const configured = agentAccounts(id).find((x) => x.id === account)?.options?.model || info.options?.model;
    if (configured) models = [{ id: configured, label: configured }];
  }
  return { model, effort, models, loading, efforts: id === 'claude' ? phoneClaudeEfforts : id === 'codex' ? phoneCodexEfforts : null };
}

function phoneEfforts(config, model) {
  const entry = model ? config.models.find((m) => m.id === model) : config.models.find((m) => m.isDefault);
  return entry && Array.isArray(entry.efforts) ? entry.efforts : config.efforts;
}

function phoneTurnConfig(choice, args) {
  if (args.model === undefined && args.effort === undefined) return null;
  if (args.configTarget !== choice.key) return { error: 'The selected account changed. Refresh and choose model and effort again.' };
  const config = phoneConfig(choice.key);
  const model = args.model === undefined ? config.model : args.model;
  if (args.model && !config.models.some((m) => m.id === args.model)) return { error: 'That model is not listed for this account. Refresh and try again.' };
  const efforts = phoneEfforts(config, model);
  if (args.effort !== undefined && (!efforts || (args.effort && !efforts.includes(args.effort)))) return { error: 'That effort is not available for this model.' };
  const effort = args.effort === undefined ? (efforts?.includes(config.effort) ? config.effort : '') : args.effort;
  return { model, effort };
}

const phoneHasConfig = (args) => args.model !== undefined || args.effort !== undefined;
const phoneDefaultTarget = () => state.settings?.autoAgent ? '' : phoneCurrentTarget({ agent: state.settings?.lastAgent || 'claude', account: acct.folderAccount });

const phoneCurrentTarget = (chat) => `${agentOf(chat)}:${agentOf(chat) === 'claude' ? chatAccount(chat) : agentAccountOf(chat)}`;
const phoneAccountLabel = (chat) => agentOf(chat) === 'claude' ? accountName(chatAccount(chat)) : agentAccountName(agentOf(chat), agentAccountOf(chat));
const phoneCanSwitch = (chat) => !chat.busy && !chat.making && !chat.queue.length && !chat.longRun && !(chat.worktree && chat.worktree.removed) && !(state.folder && state.folder.remote);
const phoneRouting = new WeakSet();

async function phoneVerifyTarget(target) {
  const choice = phoneTargets().find((x) => x.key === target);
  if (!choice) return { error: 'That account is not signed in or available. Set it up on your computer first.' };
  const [id, account] = target.split(':');
  // Recheck authentication before handing over the conversation. Do not start a sign-in on the host.
  const status = id === 'claude' ? await accountStatus(account, true) : await agentStatus(id, true, account);
  if (!status?.loggedIn || (id !== 'claude' && !status.installed)) return { error: 'That account is no longer signed in. Sign in on your computer first.' };
  if (!phoneTargets().some((x) => x.key === target)) return { error: 'That account changed. Refresh and try again.' };
  return { id, account, label: choice.label, key: target };
}

function phoneApplyTarget(chat, choice) {
  const { id, account, label, key } = choice;
  if (chat !== activeChat()) switchChat(chat.id);
  const from = agentOf(chat);
  const changed = phoneCurrentTarget(chat) !== key;
  if (changed && !(from === 'claude' && id === 'claude') && !isPristine(chat)) {
    if (!handOverInPlace(chat, null, `Carrying on with ${label}. It gets the conversation so far along with your next message.`)) return false;
  }
  if (changed) {
    chat.agent = id;
    if (id === 'claude') chat.account = account;
    else chat.agentAccount = account;
    renderChatTabs();
    renderAgentPicker();
    queueSaveWorkspace();
  }
  setAuto(chat, false);
  return true;
}

function phoneMessage(args) {
  const attachments = args.attachments || [];
  const text = String(args.text || '').trim();
  if (!attachments.length) return text ? { text, display: null, images: undefined } : { error: 'Type a message first.' };
  if (state.folder?.remote) return { error: 'Phone attachments are not available in SSH workspaces.' };
  const images = [], contexts = [], labels = [];
  for (const r of attachments) {
    labels.push('📎 ' + r.name);
    if (r.kind === 'image') images.push({ mediaType: r.mediaType, data: r.data });
    else if (r.kind === 'doc') contexts.push(`The attached document "${r.name}" (${r.file}${r.truncated ? ', cut short because it is long' : ''}):\n\`\`\`\`\n${r.text}\n\`\`\`\``);
    else if (r.kind === 'file') contexts.push(`The attached file "${r.name}" is at ${r.file}. Open it with your own tools if you need its contents.`);
  }
  const message = text || 'See the attached ' + (attachments.length === 1 ? 'file.' : 'files.');
  return { text: [...contexts, message].join('\n\n'), display: [message, ...labels].join('\n'), images };
}

const phoneMode = (args) => (args.mode === undefined || args.mode === '' ? { mode: null } : MODES.includes(args.mode) ? { mode: args.mode } : { error: 'That mode is not available.' });

async function phoneSendToTarget(chat, target, args, mode) {
  if (!phoneCanSwitch(chat) || phoneRouting.has(chat)) return { error: 'Wait for this chat and its queued work to finish before changing accounts.' };
  const message = phoneMessage(args);
  if (message.error) return message;
  phoneRouting.add(chat);
  try {
    const folder = state.folder;
    const before = phoneCurrentTarget(chat);
    const choice = await phoneVerifyTarget(target);
    if (choice.error) return choice;
    if (!chats.includes(chat) || state.folder !== folder || !phoneCanSwitch(chat) || phoneCurrentTarget(chat) !== before) return { error: 'The chat or account changed. Refresh and try again.' };
    const turnConfig = phoneTurnConfig(choice, args);
    if (turnConfig?.error) return turnConfig;
    if (!phoneApplyTarget(chat, choice)) return { error: 'This chat is still working.' };
    // send starts a turn synchronously in the ordinary modes; do not await the whole turn.
    send(message.text, mode, message.display, chat, { steer: true, turnConfig, imagesOverride: message.images });
    return { ok: true };
  } finally {
    phoneRouting.delete(chat);
  }
}

async function phoneRequest({ what, args }) {
  if (what === 'state') {
    const targets = phoneTargets();
    return { folder: state.folder ? state.folder.name : '', mode: MODES.includes(state.mode) ? state.mode : 'agent', targets, defaultTarget: phoneDefaultTarget(), chats: chats.filter((c) => !isPristine(c) || c.busy).map((c) => ({ ...phoneChat(c), account: phoneAccountLabel(c), target: phoneCurrentTarget(c), auto: !!c.auto, canSwitch: phoneCanSwitch(c), targets })) };
  }
  if (what === 'new') {
    const message = phoneMessage(args);
    if (message.error) return message;
    const chosenMode = phoneMode(args);
    if (chosenMode.error) return chosenMode;
    const folder = state.folder;
    const defaultTarget = phoneDefaultTarget();
    if (phoneHasConfig(args) && !args.target && (!defaultTarget || args.configTarget !== defaultTarget)) return { error: 'Choose an explicit account or refresh the desktop default.' };
    const target = args.target || (phoneHasConfig(args) ? defaultTarget : '');
    const choice = target ? await phoneVerifyTarget(target) : null;
    if (choice?.error) return choice;
    if (state.folder !== folder || (!args.target && target && phoneDefaultTarget() !== defaultTarget)) return { error: 'The workspace or default account changed. Refresh and try again.' };
    const turnConfig = choice ? phoneTurnConfig(choice, args) : null;
    if (turnConfig?.error) return turnConfig;
    const chat = createChat();
    if (choice && !phoneApplyTarget(chat, choice)) return { error: 'Could not select that account.' };
    send(message.text, chosenMode.mode, message.display, chat, { turnConfig, imagesOverride: message.images });
    return { chat: chat.id };
  }
  if (what === 'start') return startHandedOver(args);
  const chat = chats.find((c) => c.id === args.chat);
  if (!chat) return { error: 'That chat was closed.' };
  // Another app checking on a chat it handed over (or any chat): all of it, and whether it's done.
  if (what === 'read') {
    const c = phoneChat(chat);
    return { title: c.title, agent: c.agent, working: !!(chat.busy || chat.making || chat.queue.length), waiting_for_user: c.waiting, waiting_on: c.asks.map((a) => a.title), copy: chat.worktree && !chat.worktree.removed ? chat.worktree.path : undefined, messages: c.messages };
  }
  if (what === 'stop') {
    chat.queue.length = 0;
    if (chat.busy) {
      if (chat.turn) chat.turn.interrupted = true;
      desk.chatInterrupt(chat.id);
    }
    return { ok: true, stopped: !!chat.busy };
  }
  if (what === 'send') {
    const chosenMode = phoneMode(args);
    if (chosenMode.error) return chosenMode;
    if (args.target) return phoneSendToTarget(chat, args.target, args, chosenMode.mode);
    if (phoneHasConfig(args)) {
      if (chat.auto || args.configTarget !== phoneCurrentTarget(chat)) return { error: 'Choose an explicit account or refresh the chat before changing model or effort.' };
      return phoneSendToTarget(chat, args.configTarget, args, chosenMode.mode);
    }
    const message = phoneMessage(args);
    if (message.error) return message;
    if (phoneRouting.has(chat)) return { error: 'An account change is in progress. Try again in a moment.' };
    // The chat box's model and effort are the active chat's, so it's the one that sends.
    if (chat !== activeChat()) switchChat(chat.id);
    send(message.text, chosenMode.mode, message.display, chat, { steer: true, imagesOverride: message.images }); // in Desk, steers it if it's working
    return { ok: true };
  }
  if (what === 'answer') {
    const el = [...chat.el.querySelectorAll('.card.approval:not(.resolved)')].find((x) => cardId(x) === args.card);
    if (!el || !el.phone) return { error: 'That was already answered.' };
    el.phone.pick(args.choice);
    return { ok: true };
  }
  return { error: 'Not something Switchdesk knows.' };
}

// Work another app (Claude Desktop, say) handed over: a chat of its own, with the agent and mode it
// asked for, in its own copy if it asked for one. It's an ordinary chat from then on.
async function startHandedOver({ task, agent, mode, own_copy: ownCopy, title, from }) {
  task = String(task || '').trim();
  if (!task) return { error: 'Say what to do: task is empty.' };
  if (!state.folder) return { error: 'This window has no folder open.' };
  let who = null;
  if (agent) {
    const choices = await compareChoices();
    const want = String(agent).trim().toLowerCase();
    who = choices.find((c) => c.id === want || c.label.toLowerCase() === want) || choices.find((c) => c.label.toLowerCase().startsWith(want) || c.id.startsWith(want));
    if (!who) return { error: `${agent} isn't set up in Switchdesk. Signed in: ${choices.map((c) => c.label).join(', ') || 'none'}.` };
  }
  const name = String(title || task.split('\n')[0]).slice(0, 60);
  const chat = createChat({ title: name });
  if (who) {
    chat.agent = who.id;
    chat.agentAccount = who.account && who.account !== 'default' ? who.account : undefined;
  }
  if (ownCopy) {
    chat.making = true;
    renderWorktreeBar();
    try {
      chat.worktree = await desk.worktree.create(name);
      chat.wtCount = 0;
    } catch (err) {
      chat.making = false;
      renderWorktreeBar();
      return { error: `Couldn't make a copy of the folder: ${String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}` };
    }
    chat.making = false;
  }
  renderChatTabs();
  renderWorktreeBar();
  switchChat(chat.id);
  send(task, MODES.includes(mode) ? mode : 'agent', `From ${from || 'another app'}: ${task.length > 300 ? `${task.slice(0, 300)}…` : task}`, chat);
  return { chat: chat.id, agent: agentLabel(chat), copy: chat.worktree ? chat.worktree.path : undefined };
}

function wirePhone() {
  desk.phone.onRequest((req) =>
    Promise.resolve()
      .then(() => phoneRequest(req))
      .catch((e) => ({ error: String(e.message || e) }))
      .then((r) => desk.phone.answer(req.id, r))
  );
}
