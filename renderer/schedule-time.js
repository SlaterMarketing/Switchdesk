// When a scheduled task next runs. Shared by the page (schedule.js) and, for Switchdesk on a server,
// the main process (main.js), which runs schedules there whether or not a screen is open.
//
// A schedule: { every: 'day' | 'weekdays' | 'hours', time: 'HH:MM', hours: n,
//   start: 'HH:MM', end: 'HH:MM', weekdaysOnly: bool,   // 'hours' only: a window to run in
//   timeZone: 'America/Cancun' }                         // the clock its times are on
// With no time zone the times are on this computer's clock.
(function (root) {
  'use strict';

  const DAY = 864e5;
  const mins = (hhmm, fallback) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
    return m ? Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]) : fallback;
  };
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

  const formatters = new Map();
  function zoneOk(tz) {
    if (!tz) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }
  function formatter(tz) {
    const key = tz || '';
    if (!formatters.has(key)) {
      formatters.set(
        key,
        new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      );
    }
    return formatters.get(key);
  }
  // The wall clock in `tz` at the moment `ms`.
  function partsAt(ms, tz) {
    const p = {};
    for (const { type, value } of formatter(tz).formatToParts(new Date(ms))) p[type] = +value;
    return { y: p.year, mo: p.month - 1, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
  }
  // How far `tz` is ahead of UTC at `ms`.
  function offsetAt(ms, tz) {
    const p = partsAt(ms, tz);
    return Date.UTC(p.y, p.mo, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
  }
  // The moment the wall clock in `tz` shows that day at `minute` minutes past midnight.
  function momentOf(y, mo, d, minute, tz) {
    const guess = Date.UTC(y, mo, d, 0, minute);
    let t = guess - offsetAt(guess, tz);
    // Across a clock change the offset differs: a time the clock skips runs just after the change.
    const again = guess - offsetAt(t, tz);
    return Math.max(t, again);
  }

  // Each day from the one `from` falls on, in `tz`: its date and weekday (0 is Sunday).
  function* days(from, tz, count) {
    const p = partsAt(from, tz);
    const base = Date.UTC(p.y, p.mo, p.d);
    for (let i = 0; i < count; i++) {
      const day = new Date(base + i * DAY);
      yield { y: day.getUTCFullYear(), mo: day.getUTCMonth(), d: day.getUTCDate(), dow: day.getUTCDay() };
    }
  }
  const weekend = (dow) => dow === 0 || dow === 6;
  const windowed = (s) => s.every === 'hours' && (s.start || s.end || s.weekdaysOnly);

  function nextRun(s, from = s.lastRun || s.created || Date.now()) {
    const tz = zoneOk(s.timeZone) ? s.timeZone : undefined;
    const step = Math.max(1, s.hours || 1);
    if (s.every === 'hours' && !windowed(s)) return from + step * 3600e3;
    if (s.every === 'hours') {
      // Every few hours from the window's start until its end, on the days it runs.
      const first = mins(s.start, 0);
      const last = mins(s.end, 24 * 60 - 1);
      for (const day of days(from, tz, 9)) {
        if (s.weekdaysOnly && weekend(day.dow)) continue;
        for (let m = first; m <= last; m += step * 60) {
          const t = momentOf(day.y, day.mo, day.d, m, tz);
          if (t > from) return t;
        }
      }
      return from + DAY; // not reached: a window always has a time in the next nine days
    }
    const at = mins(s.time, 9 * 60);
    for (const day of days(from, tz, 9)) {
      if (s.every === 'weekdays' && weekend(day.dow)) continue;
      const t = momentOf(day.y, day.mo, day.d, at, tz);
      if (t > from) return t;
    }
    return from + DAY;
  }

  function describeSchedule(s) {
    const zone = zoneOk(s.timeZone) && s.timeZone !== localZone() ? ` (${s.timeZone})` : '';
    if (s.every === 'hours') {
      const every = s.hours > 1 ? `Every ${s.hours} hours` : 'Every hour';
      if (!windowed(s)) return every;
      const span = s.start || s.end ? `, ${hhmm(mins(s.start, 0))} to ${hhmm(mins(s.end, 24 * 60 - 1))}` : '';
      return `${every}${span}${s.weekdaysOnly ? ', weekdays' : ''}${zone}`;
    }
    return `${s.every === 'weekdays' ? 'Weekdays' : 'Every day'} at ${s.time}${zone}`;
  }

  function localZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      return '';
    }
  }

  const api = { nextRun, describeSchedule, localZone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.scheduleTime = api;
})(typeof window !== 'undefined' ? window : this);
