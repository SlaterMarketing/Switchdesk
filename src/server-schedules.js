// Scheduled tasks on Switchdesk on a server (--serve). There the page runs in a browser tab, so the
// page's own timer (renderer/schedule.js) only ticks while someone has the folder open. This runs
// them in the main process instead: every half minute it starts whatever is due, each run a new
// chat in its folder, with nobody there to answer questions.
//
// The schedules themselves are the page's (settings.schedules, edited in ⏲). The page writes the
// whole list when it edits one, from what it last read, so what this keeps of a run (when it last
// ran, whether it's running) is held here too and always wins over an older copy.
'use strict';

const fs = require('fs');
const { nextRun } = require('../renderer/schedule-time');

const TICK = 30 * 1000;
// A run that hasn't finished in this long is taken as stuck: it's stopped and the next one can start.
const MAX_RUN = 3 * 3600e3;

function createScheduler({ getSettings, saveSettings, startRun, log = () => {}, now = () => Date.now(), exists = fs.existsSync }) {
  const kept = new Map(); // id -> { lastRun, lastResult, lastChat, running, startedAt, stop }
  let timer = null;

  const list = () => (Array.isArray(getSettings().schedules) ? getSettings().schedules : []);

  // Puts what's kept here back into the settings, over whatever older copy the page saved.
  function merge() {
    const settings = getSettings();
    if (!Array.isArray(settings.schedules)) return;
    let changed = false;
    settings.schedules = settings.schedules.map((s) => {
      const k = kept.get(s.id);
      if (!k) return s.running ? ((changed = true), { ...s, running: false }) : s;
      const next = { ...s, running: !!k.running };
      if (k.lastRun && (!s.lastRun || s.lastRun < k.lastRun)) next.lastRun = k.lastRun;
      if (k.lastResult) next.lastResult = k.lastResult;
      if (k.lastChat) next.lastChat = k.lastChat;
      if (['lastRun', 'lastResult', 'lastChat', 'running'].some((key) => next[key] !== s[key])) changed = true;
      return next;
    });
    if (changed) saveSettings();
  }

  function update(id, patch) {
    kept.set(id, { ...(kept.get(id) || {}), ...patch });
    merge();
  }

  async function run(s) {
    const k = kept.get(s.id);
    if (k && k.running) return { error: `"${s.title}" is already running.` };
    if (!s.folder || !exists(s.folder)) return { error: `The folder for "${s.title}" isn't on this server.` };
    // Marked as run up front, so a slow start or a crash doesn't run it twice.
    update(s.id, { lastRun: now(), running: true, startedAt: now(), lastResult: 'running' });
    log(`Scheduled task "${s.title}" started.`);
    try {
      const handle = await startRun(s);
      update(s.id, { stop: handle.stop });
      handle.done.then(
        ({ ok, sessionId }) => {
          update(s.id, { running: false, stop: null, lastResult: ok ? 'done' : 'error', lastChat: sessionId || null });
          log(`Scheduled task "${s.title}" ${ok ? 'finished' : 'stopped with an error'}.`);
        },
        (e) => {
          update(s.id, { running: false, stop: null, lastResult: 'error' });
          log(`Scheduled task "${s.title}" failed: ${e.message}`);
        }
      );
      return { started: true };
    } catch (e) {
      update(s.id, { running: false, stop: null, lastResult: 'error' });
      log(`Scheduled task "${s.title}" couldn't start: ${e.message}`);
      return { error: e.message };
    }
  }

  function tick() {
    merge();
    const t = now();
    for (const s of list()) {
      const k = kept.get(s.id) || {};
      if (k.running) {
        if (t - k.startedAt > MAX_RUN) {
          log(`Scheduled task "${s.title}" ran for over ${MAX_RUN / 3600e3} hours: stopping it.`);
          try {
            if (k.stop) k.stop();
          } catch {
            /* already gone */
          }
          update(s.id, { running: false, stop: null, lastResult: 'error' });
        }
        continue;
      }
      if (s.enabled === false) continue;
      const last = Math.max(s.lastRun || 0, k.lastRun || 0) || s.created || t;
      if (nextRun(s, last) <= t) run(s);
    }
  }

  return {
    start() {
      // A run cut off by a restart isn't running any more.
      merge();
      clearInterval(timer);
      timer = setInterval(tick, TICK);
      if (timer.unref) timer.unref();
      setTimeout(tick, 5000).unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    tick,
    merge,
    runNow(id) {
      const s = list().find((x) => x.id === id);
      return s ? run(s) : { error: 'That scheduled task was deleted.' };
    },
  };
}

module.exports = { createScheduler, TICK, MAX_RUN };
