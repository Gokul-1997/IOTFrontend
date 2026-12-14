import { test, expect, seedAuth } from './fixtures/auth';

/*
 * The machine page beside its status (7 Dec 2026, the user: "last downtime
 * reason idle near show … small view"): a stopped machine says why — the
 * reason its controller reports now, else the last one booked this shift —
 * and the shift is named, never coded ("all pages … Shift Name").
 */

const ok = (body: any) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const at = (hhmm: string) => new Date(`2026-12-07T${hhmm}:00+05:30`).toISOString();

function detail({ live = {}, last = null, shift = { id: 2, shift_code: 'SHIFT-B', shift_name: 'Second Shift' } }: any = {}) {
  return { status: 'success', data: {
    machine: { id: 25, machine_serial_no: 'VMC - 12' }, operator: {}, job: {}, oee: {}, shift,
    quality: {}, power: { shift_kwh: 41.27, total_kwh: 18420.551 }, production: { run_time: '01:00:00', idle_time: '00:30:00' },
    live: { machine_status: 'IDLE', mode: 'MEM', spindle_load: 0, feed_rate: 0, parts_count: 0, alarm: false, active_alarms: [], ...live },
    last_downtime: last
  } };
}

const qualityCheck = { reason: { code: '31', name: 'Quality check', category: 'QUALITY' },
  started_at: at('18:52'), ended_at: null, source: 'controller', entered_by: null };

async function open(page: any, body: any) {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await page.route('**/api/**', (r: any) => r.fulfill(ok({ status: 'success', data: [] })));
  await page.route('**/api/dashboard/live/25', (r: any) => r.fulfill(ok(body)));
  // the panels below the header are not under test: each says it could not load
  await page.route(/\/api\/dashboard\/live\/\d+\/(timeline|spindle|cycle-time)/,
    (r: any) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"status":"error"}' }));
  await page.goto('/dashboard/live/25');
  await expect(page.getByRole('heading', { name: 'VMC - 12' })).toBeVisible();
}

const chip = (page: any) => page.getByTestId('live-stop-reason');
// GokulDemo's Foundry machine page: the state sits in .detail-heading and the
// shift in the job strip under it, where Gokul's page had one title bar.
const heading = (page: any) => page.locator('.detail-heading');
const shiftStrip = (page: any) => page.locator('.detail-job-strip');

test('a stopped machine names the reason booked for it, and since when', async ({ authedPage: page }) => {
  await open(page, detail({ last: qualityCheck }));
  await expect(chip(page)).toContainText('Quality check');
  await expect(chip(page)).toContainText('since 6:52 pm');
  await expect(chip(page)).toHaveAttribute('title', 'Quality · from the machine, code 31');
});

test('the reason the controller reports now comes first, with no banner for a code that has a reason', async ({ authedPage: page }) => {
  const observed = Math.floor(Date.now() / 1000);
  await open(page, detail({
    live: { controller_downtime_value: 31, controller_downtime_observed_at: observed,
            controller_downtime_reason: { id: 9, code: '31', name: 'Quality check', category: 'QUALITY' } },
    last: { ...qualityCheck, started_at: new Date(Date.now() - 10 * 60e3).toISOString() }
  }));
  await expect(chip(page)).toContainText('Quality check');
  await expect(chip(page)).toContainText('since');
  await expect(page.getByText(/has no reason set up/)).toHaveCount(0);
});

test('a reason that has ended reads as the last one, with its times and who entered it', async ({ authedPage: page }) => {
  await open(page, detail({ last: { reason: { code: '21', name: 'Waiting for material', category: 'UNPLANNED' },
    started_at: at('17:12'), ended_at: at('17:40'), source: 'manual', entered_by: 'Murugan S' } }));
  await expect(chip(page)).toContainText('Last:');
  await expect(chip(page)).toContainText('Waiting for material');
  await expect(chip(page)).toContainText('5:12 pm – 5:40 pm');
  await expect(chip(page)).toHaveAttribute('title', 'Unplanned · entered by Murugan S · 5:12 pm – 5:40 pm');
});

test('a running machine shows no reason, and none booked shows nothing', async ({ authedPage: page }) => {
  await open(page, detail({ live: { machine_status: 'RUNNING' }, last: qualityCheck }));
  await expect(heading(page)).toContainText('RUNNING');
  await expect(chip(page)).toHaveCount(0);
  await open(page, detail({ last: null }));
  await expect(heading(page)).toContainText('IDLE');
  await expect(chip(page)).toHaveCount(0);
});

test('a code with no reason set up is a note saying how to fix it', async ({ authedPage: page }) => {
  await open(page, detail({ live: { controller_downtime_value: 44, controller_downtime_observed_at: Math.floor(Date.now() / 1000) } }));
  const note = page.getByText('The machine reports downtime code 44, which has no reason set up.');
  await expect(note).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add the reason code' })).toHaveAttribute('href', '/downtime');
  await expect(chip(page)).toHaveCount(0);
});

test('the shift is named in the header and on the power tile, never coded', async ({ authedPage: page }) => {
  await open(page, detail());
  await expect(shiftStrip(page)).toContainText('Second Shift');
  await expect(page.locator('body')).not.toContainText('SHIFT-B');
  // a shift saved before names were required is called by its code
  await open(page, detail({ shift: { id: 2, shift_code: 'SHIFT-B', shift_name: null } }));
  await expect(shiftStrip(page)).toContainText('SHIFT-B');
});

test('on a phone the reason wraps under the machine, without widening the page', async ({ authedPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, detail({ last: { ...qualityCheck, reason: { ...qualityCheck.reason, name: 'Waiting for the quality inspector to sign off' } } }));
  await expect(chip(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
