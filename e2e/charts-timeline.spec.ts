import { test, expect } from './fixtures/auth';

/*
 * The shift timeline on the Charts page (8 Dec 2026, the user: "Shift
 * Timeline — I need it on the Charts page, same chart, neat and clean"). The
 * machine, shift and date chosen at the top draw it; All Shifts draws the
 * whole production day with each shift named over its part of the bar. The
 * jobs the machine ran sit under the bar, each with what it made.
 */

const json = (body: unknown) => (r: any) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const at = (day: string, hhmm: string) => Date.parse(`${day}T${hhmm}:00+05:30`);
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const meta = { success: true, data: {
  machines: [{ id: 1, machine_serial_no: 'VMC - 1 - F' }, { id: 2, machine_serial_no: 'HMC - 7 - F' }],
  shifts: [{ id: 5, shift_code: 'S1', shift_name: 'Morning', start_time: '08:00', end_time: '20:00' },
           { id: 6, shift_code: 'S2', shift_name: 'Night', start_time: '20:00', end_time: '08:00' }] } };

/** The API's answer for a machine on a day: the shift asked for, or with none the whole production day. */
function timeline(day: string, shiftId: string | null) {
  const morning = { id: 5, code: 'S1', name: 'Morning', start: at(day, '08:00'), end: at(day, '20:00') };
  const night = { id: 6, code: 'S2', name: 'Night', start: at(day, '20:00'), end: at(dayAfter(day), '08:00') };
  const span = shiftId ? { start: morning.start, end: morning.end } : { start: morning.start, end: night.end };
  const length = span.end - span.start;
  return { success: true, data: {
    shift: shiftId ? morning : null,
    window: { kind: shiftId ? 'shift' : 'day', date: day, ...span },
    shifts: shiftId ? [morning] : [morning, night],
    now: span.end + 3_600_000, live: false, upcoming: false,
    segments: [
      { state: 'RUNNING', from: at(day, '08:00'), to: at(day, '12:00') },
      { state: 'IDLE', from: at(day, '12:00'), to: at(day, '13:00') },
      { state: 'RUNNING', from: at(day, '13:00'), to: at(day, '20:00') }
    ],
    breaks: [{ name: 'Lunch', from: at(day, '12:00'), to: at(day, '12:30') }], breaks_configured: true,
    reasons: [],
    jobs: [
      { id: 41, from: at(day, '08:00'), to: at(day, '13:00'), open: false, part_name: 'Gear Housing', part_number: 'GH-2207',
        operation_number: '10', standard_seconds: 95, parts: 120, run_ms: 14_400_000, avg_cycle_seconds: 120 },
      { id: 42, from: at(day, '13:00'), to: at(day, '20:00'), open: false, part_name: 'Flange', part_number: 'FL-300',
        operation_number: null, standard_seconds: 180, parts: 140, run_ms: 25_200_000, avg_cycle_seconds: 180 }
    ],
    totals: { elapsed: length, RUNNING: 11 * 3_600_000, IDLE: 3_600_000, ALARM: 0, OFF: length - 12 * 3_600_000,
              breaks: 1_800_000, reasons: [], idle_without_reason: 1_800_000, parts: 266, parts_without_job: 6 }
  } };
}

async function open(page: any, asked: URL[]) {
  await page.route('**/api/**', json({ success: true, data: [] }));
  await page.route('**/api/charts/meta*', json(meta));
  await page.route('**/api/charts/data*', json({ success: true, data: { hourlyCount: [], totalProduced: 0 } }));
  await page.route('**/api/charts/parts*', json({ success: true, data: [], totalRunMin: 0, totalIdleMin: 0 }));
  await page.route('**/api/charts/timeline*', (r: any) => {
    const url = new URL(r.request().url());
    asked.push(url);
    return json(timeline(url.searchParams.get('date')!, url.searchParams.get('shift_id')))(r);
  });
  await page.goto('/charts');
}

test('the chosen machine\'s shift: its periods, the jobs it ran and what each made against its standard', async ({ authedPage: page }) => {
  const asked: URL[] = [];
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, asked);

  const card = page.getByRole('region', { name: /Shift Timeline/ });
  await expect(card.getByRole('heading')).toHaveText(/Shift Timeline · Morning, \d{1,2} \w{3} \(8:00 am – 8:00 pm\)/);
  // the filters as they stand: the first machine, the first shift, today
  expect(asked[0].searchParams.get('machine_id')).toBe('1');
  expect(asked[0].searchParams.get('shift_id')).toBe('5');
  expect(asked[0].searchParams.get('date')).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await expect(card).toContainText('Length : 12h 0m 0s');        // a shift that is over: its length, not "elapsed"
  await expect(card).toContainText('Parts : 266');
  await expect(card.locator('.tl-seg')).toHaveCount(3);
  await expect(card.locator('.tl-now')).toHaveCount(0);
  await expect(card.getByTestId('timeline-jobs-lane').locator('.tl-job')).toHaveText(['Gear Housing', 'Flange']);
  const rows = card.getByTestId('timeline-jobs').locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Part GH-2207 · Op 10');
  await expect(rows.nth(0)).toContainText('8:00 am – 1:00 pm');
  await expect(rows.nth(0).locator('td').nth(2)).toHaveText('120');
  await expect(rows.nth(0)).toContainText('25 s slower than standard');
  await expect(rows.nth(1)).toContainText('On standard');
  await expect(rows.nth(2)).toContainText('No job set');
  await expect(rows.nth(2).locator('td').nth(2)).toHaveText('6');
  await card.screenshot({ path: test.info().outputPath('charts-timeline-shift.png') });
  expect(errors).toEqual([]);
});

test('All Shifts draws the whole production day with its shifts named; All Machines asks for one machine', async ({ authedPage: page }) => {
  const asked: URL[] = [];
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, asked);
  await expect(page.getByRole('region', { name: /Shift Timeline/ })).toBeVisible();

  await page.getByLabel('Shift', { exact: true }).selectOption({ label: 'All Shifts' });
  const day = page.getByRole('region', { name: /Day Timeline/ });
  await expect(day.getByRole('heading')).toHaveText(/Day Timeline · \d{1,2} \w{3} \(8:00 am – 8:00 am, next day\)/);
  expect(asked.at(-1)!.searchParams.has('shift_id')).toBe(false);
  await expect(day.getByTestId('timeline-shifts').locator('.tl-shift')).toHaveText(['Morning', 'Night']);
  await expect(day).toContainText('Length : 24h 0m 0s');
  await day.screenshot({ path: test.info().outputPath('charts-timeline-day.png') });

  const before = asked.length;
  await page.getByLabel('Machine', { exact: true }).selectOption({ label: 'All Machines' });
  await expect(page.getByTestId('charts-timeline-pick')).toContainText('choose a machine above');
  await expect(page.locator('app-shift-timeline')).toHaveCount(0);
  expect(asked.length).toBe(before);

  await page.getByLabel('Machine', { exact: true }).selectOption({ label: 'HMC - 7 - F' });
  await expect.poll(() => asked.at(-1)!.searchParams.get('machine_id')).toBe('2');
  await expect(page.getByRole('region', { name: /Day Timeline/ })).toBeVisible();
});

test('on a phone the timeline fits the screen; the jobs table scrolls in its own box', async ({ authedPage: page }) => {
  const asked: URL[] = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, asked);
  const card = page.getByRole('region', { name: /Shift Timeline/ });
  await expect(card.getByTestId('timeline-jobs')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await card.screenshot({ path: test.info().outputPath('charts-timeline-phone.png') });
});
