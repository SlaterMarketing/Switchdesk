// Scheduled tasks: when they next run (renderer/schedule-time.js) and the server's runner
// (src/server-schedules.js), with a fake clock and a fake chat.
const test = require('node:test');
const assert = require('node:assert');
const { nextRun, describeSchedule } = require('../renderer/schedule-time');
const { createScheduler, MAX_RUN } = require('../src/server-schedules');

const iso = (t) => new Date(t).toISOString();
const at = (s) => Date.parse(s);

test('every hour in a window, weekdays only, on another clock', () => {
  const s = { every: 'hours', hours: 1, start: '06:43', end: '17:43', weekdaysOnly: true, timeZone: 'America/Cancun' };
  // Wednesday 06:40 in Cancun (UTC-5): the first run is 06:43.
  assert.strictEqual(iso(nextRun(s, at('2026-12-16T11:40:00Z'))), '2026-12-16T11:43:00.000Z');
  assert.strictEqual(iso(nextRun(s, at('2026-12-16T11:43:00Z'))), '2026-12-16T12:43:00.000Z');
  // After the 17:43 run, the next is 06:43 the next morning.
  assert.strictEqual(iso(nextRun(s, at('2026-12-16T22:43:00Z'))), '2026-12-17T11:43:00.000Z');
  // After Friday's last run, Monday morning.
  assert.strictEqual(iso(nextRun(s, at('2026-12-18T22:43:00Z'))), '2026-12-21T11:43:00.000Z');
  assert.strictEqual(describeSchedule(s), 'Every hour, 06:43 to 17:43, weekdays (America/Cancun)');
});

test('every few hours with no window counts from the last run', () => {
  assert.strictEqual(nextRun({ every: 'hours', hours: 3 }, 1000), 1000 + 3 * 3600e3);
});

test('daily and weekday times keep to their clock, across a clock change', () => {
  assert.strictEqual(iso(nextRun({ every: 'weekdays', time: '09:00', timeZone: 'Europe/London' }, at('2026-12-19T10:00:00Z'))), '2026-12-21T09:00:00.000Z');
  assert.strictEqual(iso(nextRun({ every: 'day', time: '09:00', timeZone: 'America/New_York' }, at('2026-03-08T00:00:00Z'))), '2026-03-08T13:00:00.000Z');
  // 02:30 doesn't exist that night in New York: it runs as the clock goes forward.
  assert.strictEqual(iso(nextRun({ every: 'day', time: '02:30', timeZone: 'America/New_York' }, at('2026-03-08T00:00:00Z'))), '2026-03-08T07:30:00.000Z');
});

function rig(schedules) {
  let clock = at('2026-12-16T11:44:00Z');
  const settings = { schedules };
  const runs = [];
  let saves = 0;
  const scheduler = createScheduler({
    getSettings: () => settings,
    saveSettings: () => saves++,
    now: () => clock,
    exists: () => true,
    startRun: async (s) => {
      let finish;
      const done = new Promise((r) => (finish = r));
      const run = { s, finish, stopped: false };
      runs.push(run);
      return { done, stop: () => (run.stopped = true) };
    },
  });
  return { settings, runs, scheduler, tick: () => scheduler.tick(), advance: (ms) => (clock += ms), saves: () => saves };
}

const flush = () => new Promise((r) => setImmediate(r));

test('the server runs what is due, once, and records the run', async () => {
  const s = { id: 'a', title: 'Inbox', prompt: 'Check', folder: '/p', every: 'hours', hours: 1, start: '06:43', end: '17:43', weekdaysOnly: true, timeZone: 'America/Cancun', lastRun: at('2026-12-16T11:00:00Z') };
  const r = rig([s]);
  r.tick();
  await flush();
  assert.strictEqual(r.runs.length, 1);
  assert.strictEqual(r.settings.schedules[0].running, true);
  // Still running: not started again.
  r.tick();
  await flush();
  assert.strictEqual(r.runs.length, 1);
  r.runs[0].finish({ ok: true, sessionId: 'sess-1' });
  await flush();
  const saved = r.settings.schedules[0];
  assert.strictEqual(saved.running, false);
  assert.strictEqual(saved.lastResult, 'done');
  assert.strictEqual(saved.lastChat, 'sess-1');
  // Not due again until 07:43.
  r.tick();
  await flush();
  assert.strictEqual(r.runs.length, 1);
  r.advance(3600e3);
  r.tick();
  await flush();
  assert.strictEqual(r.runs.length, 2);
});

test("a page saving an older copy doesn't set a run off again", async () => {
  const s = { id: 'a', title: 'Inbox', prompt: 'Check', folder: '/p', every: 'hours', hours: 1, lastRun: at('2026-12-16T10:00:00Z') };
  const r = rig([s]);
  r.tick();
  await flush();
  r.runs[0].finish({ ok: true });
  await flush();
  // The page writes back the list it read before the run.
  r.settings.schedules = [{ ...s }];
  r.scheduler.merge();
  assert.strictEqual(r.settings.schedules[0].lastRun, at('2026-12-16T11:44:00Z'));
  r.tick();
  await flush();
  assert.strictEqual(r.runs.length, 1);
});

test('paused tasks wait, Run now runs them, and a stuck run is stopped', async () => {
  const s = { id: 'a', title: 'Inbox', prompt: 'Check', folder: '/p', every: 'hours', hours: 1, enabled: false, lastRun: 0 };
  const r = rig([s]);
  r.tick();
  await flush();
  assert.strictEqual(r.runs.length, 0);
  assert.deepStrictEqual(await r.scheduler.runNow('a'), { started: true });
  assert.match((await r.scheduler.runNow('a')).error, /already running/);
  r.advance(MAX_RUN + 1000);
  r.tick();
  assert.strictEqual(r.runs[0].stopped, true);
  assert.strictEqual(r.settings.schedules[0].running, false);
  assert.strictEqual(r.settings.schedules[0].lastResult, 'error');
});
