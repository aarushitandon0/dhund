import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEMO_DEPARTURE_MIN,
  formatClock12,
  formatIstClock,
  formatIstClockWithZone,
  formatIstIso,
  istMinutesOfDay,
  staleReadingText,
  tripClock,
} from './clock.ts';

test('formatClock12 gives 12-hour times and wraps past midnight', () => {
  assert.equal(formatClock12(0), '12:00 AM');
  assert.equal(formatClock12(360), '6:00 AM');
  assert.equal(formatClock12(374), '6:14 AM');
  assert.equal(formatClock12(12 * 60), '12:00 PM');
  assert.equal(formatClock12(17 * 60 + 31), '5:31 PM');
  assert.equal(formatClock12(23 * 60 + 59), '11:59 PM');
  assert.equal(formatClock12(1440), '12:00 AM');
  // 11:55 PM + 12 min = 12:07 AM the next day
  assert.equal(formatClock12(23 * 60 + 55 + 12), '12:07 AM');
});

test('India time is shown whatever the epoch is, independent of the machine time zone', () => {
  // 2026-12-20 12:01 UTC = 5:31 PM IST
  const ms = Date.UTC(2026, 11, 20, 12, 1, 0);
  assert.equal(istMinutesOfDay(ms), 17 * 60 + 31);
  assert.equal(formatIstClock(ms), '5:31 PM');
  assert.equal(formatIstClockWithZone(ms), '5:31 PM IST');
  // Cross-check against Intl with Asia/Kolkata
  const intl = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms));
  assert.equal(formatIstClock(ms), intl.replace(/ /g, ' '));
  // Just after IST midnight: 2026-12-20 18:31 UTC = 12:01 AM IST on the 21st
  assert.equal(formatIstClock(Date.UTC(2026, 11, 20, 18, 31, 0)), '12:01 AM');
});

test('a browser set to another time zone still shows India time', () => {
  // Run the helper in a child process whose local time zone is New York.
  const clockPath = pathToFileURL(fileURLToPath(new URL('./clock.ts', import.meta.url))).href;
  const script =
    `import { formatIstClock, formatClock12, istMinutesOfDay } from ${JSON.stringify(clockPath)};` +
    `const ms = Date.UTC(2026, 11, 20, 12, 1, 0);` +
    `console.log(JSON.stringify({` +
    `tz: Intl.DateTimeFormat().resolvedOptions().timeZone,` +
    `clock: formatIstClock(ms),` +
    `mins: istMinutesOfDay(ms),` +
    `localHour: new Date(ms).getHours(),` +
    `cross: formatClock12(23 * 60 + 55 + 12)` +
    `}));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, TZ: 'America/New_York' },
    encoding: 'utf8',
  });
  const res = JSON.parse(out.trim()) as {
    tz: string;
    clock: string;
    mins: number;
    localHour: number;
    cross: string;
  };
  assert.equal(res.tz, 'America/New_York');
  assert.equal(res.localHour, 7, 'the browser local clock is 7 AM in New York');
  assert.equal(res.clock, '5:31 PM', 'the app still shows India time');
  assert.equal(res.mins, 17 * 60 + 31);
  assert.equal(res.cross, '12:07 AM');
});

test('demo mode departs 6:00 AM; live mode departs now in India time', () => {
  const ms = Date.UTC(2026, 11, 20, 12, 1, 0); // 5:31 PM IST
  const demo = tripClock('demo', ms);
  assert.equal(demo.mode, 'demo');
  assert.equal(demo.departureMin, DEMO_DEPARTURE_MIN);
  assert.equal(demo.departureLabel, 'Demo · departs 6:00 AM');
  assert.equal(demo.arrivalClock(14.2), '6:14 AM');
  assert.equal(demo.arrivalMin(14.2), 374.2);

  const live = tripClock('live', ms);
  assert.equal(live.mode, 'live');
  assert.equal(live.departureMin, 17 * 60 + 31);
  assert.equal(live.departureLabel, 'Depart now · 5:31 PM');
  assert.equal(live.arrivalClock(14), '5:45 PM');

  // Live arrival past midnight: 11:55 PM + 12 min = 12:07 AM
  const late = tripClock('live', Date.UTC(2026, 11, 20, 18, 25, 0)); // 11:55 PM IST
  assert.equal(late.departureLabel, 'Depart now · 11:55 PM');
  assert.equal(late.arrivalClock(12), '12:07 AM');
});

test('ISO readings are shown in India time and old readings are labelled', () => {
  assert.equal(formatIstIso('2026-12-20T11:30:00Z'), '5:00 PM');
  assert.equal(formatIstIso('not a date'), null);
  assert.equal(formatIstIso(null), null);
  const now = Date.UTC(2026, 11, 20, 15, 0, 0);
  assert.equal(staleReadingText('2026-12-20T13:30:00Z', now), null, '90 minutes old is still fresh');
  assert.equal(staleReadingText('2026-12-20T12:00:00Z', now), 'reading from 3 hours ago');
  assert.equal(staleReadingText('2026-12-20T09:30:00Z', now), 'reading from 5 hours ago');
});
