import { test, expect, seedAuth } from './fixtures/auth';

/*
 * One machine, two or three components in a day (8 Dec 2026, the user: "same
 * day one machine 2 or 3 components also run — show the full flow"). The
 * machine page's shift timeline gets a lane of the jobs it ran and a line for
 * each — its parts, and its running time per part against that job's own
 * standard — and the Cycle Time card (always today now: its date picker is
 * gone) measures each hour against the standard of the job that ran in it.
 */

const ok = (body: any) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const T = (hhmm: string) => Date.parse(`2026-09-24T${hhmm}:00+05:30`);
const iso = (hhmm: string) => new Date(T(hhmm)).toISOString();

const detail = { status: 'success', data: {
  machine: { id: 25, machine_serial_no: 'HMC - 7 - F' }, operator: {}, job: {}, oee: {}, shift: { shift_code: 'S1' },
  quality: {}, power: {}, production: { run_time: '03:40:00', idle_time: '00:20:00' },
  live: { machine_status: 'RUNNING', mode: 'MEM', spindle_load: 0, feed_rate: 0, parts_count: 0, alarm: false, active_alarms: [] }
} };

const gear = { part_name: 'Gear Housing', part_number: 'GH-2207', operation_number: '10' };
const flange = { part_name: 'Flange', part_number: 'FL-300', operation_number: '20' };

const timeline = { status: 'success', data: {
  shift: { id: 5, code: 'S1', name: 'Morning', start: T('08:00'), end: T('20:00') },
  window: { kind: 'shift', date: '2026-09-24', start: T('08:00'), end: T('20:00') },
  shifts: [{ id: 5, code: 'S1', name: 'Morning', start: T('08:00'), end: T('20:00') }],
  now: T('12:00'), live: true, upcoming: false,
  segments: [
    { state: 'RUNNING', from: T('08:00'), to: T('10:00') },
    { state: 'IDLE', from: T('10:00'), to: T('10:20') },
    { state: 'RUNNING', from: T('10:20'), to: T('12:00') }
  ],
  breaks: [], breaks_configured: true, reasons: [],
  jobs: [
    { id: 41, from: T('08:00'), to: T('10:00'), open: false, ...gear, standard_seconds: 95, parts: 58, run_ms: 6_080_000, avg_cycle_seconds: 104.8 },
    { id: 42, from: T('10:00'), to: T('12:00'), open: true, ...flange, standard_seconds: 180, parts: 39, run_ms: 6_820_000, avg_cycle_seconds: 174.9 }
  ],
  totals: { elapsed: 4 * 3600e3, RUNNING: 220 * 60e3, IDLE: 20 * 60e3, ALARM: 0, OFF: 0, breaks: 0,
            reasons: [], idle_without_reason: 20 * 60e3, parts: 97, parts_without_job: 0 }
} };

const cycle = { status: 'success', data: {
  points: [
    { hour_start: iso('08:00'), produced: 30, run_seconds: 3000, cycle_seconds: 100, standard_seconds: 95, ...gear },
    { hour_start: iso('09:00'), produced: 28, run_seconds: 3080, cycle_seconds: 110, standard_seconds: 95, ...gear },
    { hour_start: iso('10:00'), produced: 20, run_seconds: 3400, cycle_seconds: 170, standard_seconds: 180, ...flange },
    { hour_start: iso('11:00'), produced: 19, run_seconds: 3420, cycle_seconds: 180, standard_seconds: 180, ...flange }
  ],
  standard: { seconds: 180, part_name: 'Flange', part_number: 'FL-300' },
  jobs: [
    { from: T('08:00'), to: T('10:00'), open: false, ...gear, standard_seconds: 95 },
    { from: T('10:00'), to: T('12:00'), open: true, ...flange, standard_seconds: 180 }
  ]
} };

async function open(page: any, width = 1440) {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await page.route('**/api/**', (r: any) => r.fulfill(ok({ status: 'success', data: [] })));
  // panels this check is not about answer "no readings", not a wrong shape
  await page.route('**/api/dashboard/live/25/*', (r: any) => r.fulfill({ status: 404, contentType: 'application/json',
    body: JSON.stringify({ status: 'error', message: 'No readings in this fixture' }) }));
  await page.route('**/api/dashboard/live/25', (r: any) => r.fulfill(ok(detail)));
  await page.route('**/api/dashboard/live/25/timeline', (r: any) => r.fulfill(ok(timeline)));
  await page.route('**/api/dashboard/live/25/cycle-time*', (r: any) => r.fulfill(ok(cycle)));
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('/dashboard/live/25');
  await expect(page.getByRole('heading', { name: 'HMC - 7 - F' })).toBeVisible();
}

test('two components in one shift: a block each on the timeline, and what each made against its own standard', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await open(page);
  const card = page.getByRole('region', { name: /Shift Timeline/ });
  await expect(card).toContainText('Parts : 97');
  await expect(card).toContainText('Job');                           // in the legend
  const lane = card.getByTestId('timeline-jobs-lane');
  await expect(lane.locator('.tl-job')).toHaveText(['Gear Housing', 'Flange']);

  const rows = card.getByTestId('timeline-jobs').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Part GH-2207 · Op 10');
  await expect(rows.nth(0)).toContainText('8:00 am – 10:00 am');
  await expect(rows.nth(0)).toContainText('10 s slower than standard');
  await expect(rows.nth(0).locator('td').nth(4)).toHaveText('95 s');
  await expect(rows.nth(1)).toContainText('10:00 am – now');        // still on the machine
  await expect(rows.nth(1)).toContainText('5 s faster than standard');
  await expect(rows.nth(1).locator('td').nth(2)).toHaveText('39');

  // hover the second job: its name, its parts and its pace
  const box = (await lane.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);     // 11 am of an 8 am – 8 pm shift
  const tip = card.locator('.tl-tip');
  await expect(tip).toContainText('Flange');
  await expect(tip).toContainText('39 parts, 175 s a part (standard 180 s)');
  await page.mouse.move(0, 0);
  await card.screenshot({ path: test.info().outputPath('machine-jobs-timeline.png') });
  expect(errors).toEqual([]);
});

test('the Cycle Time card is always today, and steps its standard with the job', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await open(page);
  const panel = page.locator('app-cycle-time-panel');
  await expect(panel.getByRole('heading', { name: 'Cycle Time', exact: true })).toBeVisible();
  await expect(panel.locator('input[type="date"]')).toHaveCount(0);
  await expect(panel).toContainText('Parts made each hour today');
  const std = panel.getByTestId('cycle-standard');
  await expect(std.locator('dd')).toHaveText('95 s – 180 s');
  await expect(std).toContainText('2 jobs today');
  // the day's running time per part against each hour's own standard, weighted by its parts
  await expect(panel.locator('.ct-avg dd')).toHaveText('133 s');
  await expect(panel.locator('.ct-avg')).toContainText('4 s slower than standard');
  await panel.scrollIntoViewIfNeeded();
  await expect(panel.locator('.apexcharts-legend')).toContainText('Standard (by job)');
  await expect(panel).toContainText('dashed: the standard cycle time of the job that ran in each hour');
  await panel.screenshot({ path: test.info().outputPath('machine-jobs-cycle.png') });
  expect(errors).toEqual([]);
});

test('on a phone the jobs fit: the table scrolls in its own box, the page never sideways', async ({ page }) => {
  await open(page, 390);
  const card = page.getByRole('region', { name: /Shift Timeline/ });
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByTestId('timeline-jobs')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await card.screenshot({ path: test.info().outputPath('machine-jobs-phone.png') });
});

test('dark mode: the jobs lane and table read on the dark card', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await open(page);
  const card = page.getByRole('region', { name: /Shift Timeline/ });
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: test.info().outputPath('machine-jobs-dark.png') });
});
