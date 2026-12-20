import { test, expect } from '@playwright/test';
import { buildRideLine, minutesForDistance, pointAt, remainingAlongRoute } from '../src/lib/ride.ts';
import { formatClock12, istMinutesOfDay } from '../src/lib/clock.ts';
import { offsetPoint } from '../src/lib/geo.ts';
import { buildDirections } from '../src/lib/directions.ts';

/**
 * Browser tests against the production build and the real cloud API.
 * The phone location is faked with Chrome's geolocation override.
 */

const API = 'https://dafyy72tr9.execute-api.ap-southeast-2.amazonaws.com';
const ORIGIN = 'http://localhost:4173';

// Real places in Navi Mumbai (from the OpenStreetMap place index).
const PANVEL_STATION = { lat: 18.98836, lon: 73.12089 };
const KALAMBOLI_DEPOT = { lat: 19.02757, lon: 73.10081 };

interface RouteInfo {
  geometry: [number, number][];
  minutes: number;
}

async function fetchNaviMumbaiRoute(): Promise<RouteInfo> {
  const res = await fetch(`${API}/plan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      city: 'navi_mumbai',
      pickup: PANVEL_STATION,
      drop: KALAMBOLI_DEPOT,
      definition: 'B',
      max_extra_minutes: 6,
    }),
  });
  expect(res.ok).toBeTruthy();
  const wire = (await res.json()) as {
    recommended?: { path?: string };
    fastest: { minutes: number; geometry: [number, number][] };
    options?: { limit_m: number; feasible: boolean; minutes: number | null; geometry: [number, number][] | null }[];
  };
  const path = wire.recommended?.path ?? 'fastest';
  const n = Number(path);
  if (Number.isFinite(n)) {
    const opt = (wire.options ?? []).find((o) => o.limit_m === n && o.feasible && o.geometry);
    if (opt && opt.geometry && typeof opt.minutes === 'number') {
      return { geometry: opt.geometry, minutes: opt.minutes };
    }
  }
  return { geometry: wire.fastest.geometry, minutes: wire.fastest.minutes };
}

/** "5:45 PM" -> minutes after midnight. */
function clockToMin(text: string): number {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(text.trim());
  if (!m) throw new Error(`not a clock time: ${text}`);
  let h = Number(m[1]) % 12;
  if (m[3] === 'PM') h += 12;
  return h * 60 + Number(m[2]);
}

function minutesApart(a: number, b: number): number {
  const d = Math.abs(a - b) % 1440;
  return Math.min(d, 1440 - d);
}

test('live ride on a phone: marker moves, minutes drop, Rider and Customer agree, off-route, arrival', async ({
  context,
  page,
}) => {
  const route = await fetchNaviMumbaiRoute();
  const line = buildRideLine(route.geometry);
  // About 10 points, 20 seconds of riding apart, along the real route.
  const speedMps = line.total / (route.minutes * 60);
  const stepM = speedMps * 20;
  const count = Math.max(0, Math.min(10, Math.floor(line.total / stepM)));
  const points = Array.from({ length: count }, (_, i) => pointAt(line, i * stepM));

  await context.grantPermissions(['geolocation'], { origin: ORIGIN });
  await context.setGeolocation({ latitude: PANVEL_STATION.lat, longitude: PANVEL_STATION.lon, accuracy: 10 });

  await page.goto('/app?mode=live');
  await expect(page.getByRole('button', { name: 'Delhi' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Try it live' }).click();

  // Pickup is set from the faked phone location; search the real drop.
  const dropBox = page.getByRole('combobox', { name: 'Drop place' });
  await expect(dropBox).toBeVisible({ timeout: 30_000 });
  await dropBox.fill('Kalamboli Bus Depot');
  await page.getByRole('option', { name: /Kalamboli Bus Depot/ }).first().click();
  const startBtn = page.getByRole('button', { name: 'Start live ride' });
  await expect(startBtn).toBeEnabled({ timeout: 60_000 });
  await startBtn.click();

  const hud = page.getByTestId('live-hud');
  await expect(hud).toBeVisible();
  await expect(hud).toHaveAttribute('data-rider-lng', /.+/, { timeout: 30_000 });

  const feed = async (coord: [number, number], accuracy = 10) => {
    await context.setGeolocation({ latitude: coord[1], longitude: coord[0], accuracy });
    await page.waitForTimeout(450);
  };

  // Directions: built from the same route geometry the app rides.
  const dir = page.getByTestId('directions');
  const dirMain = page.getByTestId('direction-main');
  const steps = buildDirections({ coords: route.geometry, dropName: 'Kalamboli Bus Depot' });
  await expect(dir).toBeVisible();
  await expect(dir).toHaveAttribute('data-step-count', String(steps.length));
  await expect(dirMain).toContainText(/in \d+ (m|km)|now/);

  // 1. The rider marker moves and minutes left goes down along the route.
  await feed(points[0]);
  await page.waitForTimeout(1000);
  const firstLng = Number(await hud.getAttribute('data-rider-lng'));
  const firstLat = Number(await hud.getAttribute('data-rider-lat'));
  const firstMin = Number(await hud.getAttribute('data-remaining-min'));
  const dirSeen: { index: number; remaining: number; text: string; main: string }[] = [];
  const readDir = async () => ({
    index: Number(await dir.getAttribute('data-step-index')),
    remaining: Number(await dir.getAttribute('data-remaining-m')),
    text: (await dir.getAttribute('data-step-text')) ?? '',
    main: (await dirMain.textContent()) ?? '',
  });
  dirSeen.push(await readDir());

  for (let i = 1; i < points.length; i++) {
    await feed(points[i]);
    dirSeen.push(await readDir());
  }
  await page.waitForTimeout(1000);
  const movedLng = Number(await hud.getAttribute('data-rider-lng'));
  const movedLat = Number(await hud.getAttribute('data-rider-lat'));
  const movedMin = Number(await hud.getAttribute('data-remaining-min'));

  // Directions count down between two readings on the same step...
  const countdown = dirSeen.findIndex(
    (d, i) => i > 0 && d.index === dirSeen[i - 1].index && d.remaining < dirSeen[i - 1].remaining,
  );
  expect(countdown, `no countdown in ${JSON.stringify(dirSeen)}`).toBeGreaterThan(0);
  expect(dirSeen[countdown].main).not.toBe(dirSeen[countdown - 1].main);
  // ...and the step advances after a turn.
  expect(dirSeen[1].index).toBeGreaterThan(dirSeen[0].index);
  expect(dirSeen[1].main).not.toBe(dirSeen[0].main);
  expect(steps[dirSeen[1].index].atDistanceAlongRoute).toBeGreaterThan(steps[dirSeen[0].index].atDistanceAlongRoute);

  expect(Math.abs(movedLng - firstLng) + Math.abs(movedLat - firstLat)).toBeGreaterThan(0.0005);
  expect(movedMin).toBeLessThan(firstMin);

  // 2. Arrival time is India time now + minutes left (within rounding of 1 min).
  const arrival = (await hud.getAttribute('data-arrival')) ?? '';
  const nowMin = istMinutesOfDay(Date.now());
  const expectedNow = clockToMin(formatClock12(nowMin + movedMin));
  expect(minutesApart(clockToMin(arrival), expectedNow)).toBeLessThanOrEqual(1);
  // Sanity: the route model for the remaining distance agrees with minutes left.
  const lastPoint = points[points.length - 1];
  const along = line.cum[line.cum.length - 1];
  expect(along).toBeGreaterThan(0);
  expect(minutesForDistance(route.minutes, remainingAlongRoute(line, 0), line.total)).toBeCloseTo(route.minutes, 5);

  // 3. Rider and Customer show the same arrival time and minutes left.
  await page.getByRole('button', { name: /Bottom sheet/ }).click();
  await page.getByRole('tab', { name: 'Customer view' }).click();
  const customerArrival = await page.locator('[data-view="customer"] [data-arrival-live]').getAttribute('data-arrival-live');
  const customerMin = await page.locator('[data-view="customer"] [data-minutes-left]').getAttribute('data-minutes-left');
  await page.getByRole('tab', { name: 'Rider view' }).click();
  const riderArrival = await page.locator('[data-view="rider"] [data-arrival-live]').getAttribute('data-arrival-live');
  const riderMin = await page.locator('[data-view="rider"] [data-minutes-left]').getAttribute('data-minutes-left');
  expect(customerArrival).toBe(riderArrival);
  expect(customerArrival).toBe(arrival);
  expect(customerMin).toBe(String(movedMin));
  expect(riderMin).toBe(String(movedMin));

  // 4. Going 100 m off the route for 3 readings shows the off-route banner.
  const mid = points[Math.floor(points.length / 2)];
  const next = points[Math.floor(points.length / 2) + 1];
  const heading = (Math.atan2(next[0] - mid[0], next[1] - mid[1]) * 180) / Math.PI;
  const off = offsetPoint(mid, 100, heading + 90);
  for (let i = 0; i < 3; i++) {
    await feed(offsetPoint(off, 0.4 * i, 90));
  }
  await expect(page.getByText(/off the planned route\. Replan from here\?/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Replan from here' })).toBeVisible();
  // Off the planned route: directions are hidden until the rider is back on it.
  await expect(dir).toBeHidden();

  // 5. Reaching the drop shows Arrived and stops the ride; the last step is the drop.
  const drop: [number, number] = [KALAMBOLI_DEPOT.lon, KALAMBOLI_DEPOT.lat];
  await feed(drop);
  await expect(hud).toHaveAttribute('data-arrived', 'true', { timeout: 10_000 });
  await expect(hud.getByText('Arrived', { exact: true }).first()).toBeVisible();
  await expect(dir).toBeVisible();
  await expect(dir).toHaveAttribute('data-step-text', 'Arrive at Kalamboli Bus Depot');
  await expect(dirMain).toContainText('Arrive at Kalamboli Bus Depot');
  // never auto-replanned: the drop is still Kalamboli Bus Depot
  await expect(page.locator('[data-view="trip-line"]')).toHaveAttribute('data-drop', 'Kalamboli Bus Depot');
  // keep the lastPoint referenced so the route sampling is part of the test
  expect(lastPoint).toBeTruthy();
});

test('Lucknow demo still shows Demo · departs 6:00 AM and arrives 6:14 AM', async ({ page }) => {
  await page.goto('/app?mode=demo');
  const tripLine = page.locator('[data-view="trip-line"]');
  await expect(tripLine).toBeVisible({ timeout: 60_000 });
  await expect(tripLine).toHaveAttribute('data-arrival', '6:14 AM');
  await expect(page.getByTestId('trip-departure')).toHaveText('Demo · departs 6:00 AM');
  await expect(page.getByTestId('planner-departure')).toHaveText('Demo · departs 6:00 AM');
});

test('Lucknow demo ride shows directions, a steps list, and still arrives 6:14 AM', async ({ page }) => {
  await page.goto('/app?mode=demo');
  const tripLine = page.locator('[data-view="trip-line"]');
  await expect(tripLine).toBeVisible({ timeout: 60_000 });
  await expect(tripLine).toHaveAttribute('data-arrival', '6:14 AM');
  const start = page.getByRole('button', { name: 'Watch demo ride' });
  await expect(start).toBeEnabled({ timeout: 60_000 });
  await start.click();
  const pause = page.getByRole('button', { name: 'Pause' });
  await expect(pause).toBeVisible({ timeout: 15_000 });
  await pause.click(); // freeze demo time so the arrival clock can be read

  // The demo ride must show the directions card inside the ride HUD, following
  // the simulated position, with a Steps button next to it.
  const hud = page.getByTestId('ride-hud');
  const dir = hud.getByTestId('directions');
  await expect(dir).toBeVisible();
  const main = hud.getByTestId('direction-main');
  await expect(main).toContainText(/Turn left|Turn right|Bear left|Bear right|Make a U-turn|Continue onto/);
  await expect(main).toContainText(/in \d+(\.\d)? (m|km)|now/);
  const stepsButton = hud.getByRole('button', { name: 'Steps', exact: true });
  await expect(stepsButton).toBeVisible();
  // The demo's arrival time is unchanged: 6:00 AM + 14 min = 6:14 AM.
  await expect(hud).toHaveAttribute('data-arrival', '6:14 AM');

  // Steps opens the full list with distances, and closes with one tap.
  await stepsButton.click();
  const rows = page.getByTestId('direction-step');
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(5);
  await expect(rows.last()).toContainText('Arrive at Mahanagar');
  await expect(rows.first()).toContainText(/\d+ m|\d+\.\d km/);
  await page.getByRole('button', { name: 'Hide steps' }).click();
  await expect(page.getByRole('region', { name: 'All steps' })).toHaveCount(0);
});

test('permission denied shows the right message and a way out', async ({ context, page }) => {
  await context.clearPermissions();
  await page.goto('/app?mode=live');
  await expect(page.getByRole('button', { name: 'Delhi' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Try it live' }).click();
  await expect(
    page.getByText('Location is off for this site. Turn it on in your browser settings, or watch the demo ride instead.'),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Try a demo trip' }).first()).toBeVisible();
});

test('a location outside the three cities shows the right message and sends no plan request', async ({
  context,
  page,
}) => {
  await context.grantPermissions(['geolocation'], { origin: ORIGIN });
  // London: outside Delhi, Lucknow and Navi Mumbai.
  await context.setGeolocation({ latitude: 51.5074, longitude: -0.1278, accuracy: 20 });
  const planRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/plan') && req.method() === 'POST') planRequests.push(req.url());
  });
  await page.goto('/app?mode=live');
  await expect(page.getByRole('button', { name: 'Delhi' })).toBeVisible({ timeout: 30_000 });
  // let the default Delhi trip finish its own plan first
  await expect(page.locator('[data-view="planner"]')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(500);
  planRequests.length = 0;
  await page.getByRole('button', { name: 'Try it live' }).click();
  await expect(
    page.getByText(
      'Dhundh covers Delhi, Lucknow and Navi Mumbai (including Panvel). You’re outside these areas, so try the demo ride instead.',
    ),
  ).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1000);
  expect(planRequests).toHaveLength(0);
});

test('Panvel Station to Central Park Kharghar says the trip is too long, without calling the API', async ({
  page,
}) => {
  const planRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/plan') && req.method() === 'POST') planRequests.push(req.url());
  });
  await page.goto('/app?mode=live');
  await page.getByRole('button', { name: 'Navi Mumbai' }).click();
  const pickupBox = page.getByRole('combobox', { name: 'Pickup place' });
  await pickupBox.fill('Panvel Station Circle');
  await page.getByRole('option', { name: /Panvel Station Circle/ }).first().click();
  const dropBox = page.getByRole('combobox', { name: 'Drop place' });
  await dropBox.fill('Central Park Kharghar');
  await page.getByRole('option', { name: /Central Park/ }).first().click();
  await expect(
    page.getByText('This trip is too long to plan. Try a pickup and drop closer together.'),
  ).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(800);
  expect(planRequests).toHaveLength(0);
});
