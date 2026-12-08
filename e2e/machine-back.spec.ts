import { test, expect, seedAuth } from './fixtures/auth';

/*
 * The machine page's Back (8 Dec 2026, the user: "I want back go for history
 * back"): it goes back in the tab's history, as the browser's own Back does,
 * so Forward returns to the machine. A machine page opened from a link or a
 * bookmark has no app page behind it: its Back opens the Live Dashboard.
 * Switching machine replaces the page rather than stacking one per machine.
 */

const ok = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const MACHINES = [{ id: 25, name: 'HMC - 7 - F' }, { id: 30, name: 'VMC - 12 - F' }];
const card = (id: number, name: string) => ({ machine_id: id, machine_serial_no: name, image_url: null, operator_name: '--',
  status: 'IDLE', alarm: false, run_minutes: 60, idle_minutes: 120, run_time: '01:00:00', idle_time: '02:00:00',
  produced_qty: 0, achieved_qty: 0, target_qty: 60, utilization: 0 });

async function stub(page: any) {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await page.route('**/api/**', (r: any) => r.fulfill(ok({ status: 'success', success: true, data: [] })));
  await page.route(/\/api\/dashboard(\?.*)?$/, (r: any) => r.fulfill(ok({
    status: 'success', shift: { shift_code: 'S1', shiftElapsedMinutes: 60, plannedMinutes: 480 },
    summary: { total: 2, running: 0, idle: 2 }, pagination: { page: 1, per_page: 8, total: 2, total_pages: 1 },
    machines: MACHINES.map(m => card(m.id, m.name))
  })));
  // the machine page's list of machines to switch to
  await page.route('**/api/dashboard/live', (r: any) => r.fulfill(ok({ status: 'success',
    data: MACHINES.map(m => ({ machine_id: m.id, machine_serial_no: m.name, status: 'IDLE', alarm: false })) })));
  for (const m of MACHINES) {
    await page.route(`**/api/dashboard/live/${m.id}/*`, (r: any) => r.fulfill({ status: 404, contentType: 'application/json',
      body: JSON.stringify({ status: 'error', message: 'No readings in this fixture' }) }));
    await page.route(`**/api/dashboard/live/${m.id}`, (r: any) => r.fulfill(ok({ status: 'success', data: {
      machine: { id: m.id, machine_serial_no: m.name }, operator: {}, job: {}, oee: {}, shift: { shift_code: 'S1' },
      quality: {}, power: {}, production: { run_time: '01:00:00', idle_time: '02:00:00' },
      live: { machine_status: 'IDLE', mode: 'MEM', spindle_load: 0, feed_rate: 0, parts_count: 0, alarm: false, active_alarms: [] }
    } })));
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function openFromLiveDashboard(page: any, name: string) {
  await page.goto('/dashboard');
  await page.getByRole('link', { name: new RegExp(`^Open ${name}`) }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

test('Back returns to the page the machine was opened from, as the browser\'s Back does', async ({ page }) => {
  await stub(page);
  await openFromLiveDashboard(page, 'HMC - 7 - F');
  await expect(page).toHaveURL(/\/dashboard\/live\/25$/);
  await page.getByTestId('machine-back').click();
  await expect(page).toHaveURL(/\/dashboard$/);
  // it went back in the tab's history: Forward returns to the machine
  await page.goForward();
  await expect(page).toHaveURL(/\/dashboard\/live\/25$/);
  await expect(page.getByRole('heading', { name: 'HMC - 7 - F' })).toBeVisible();
});

test('switching machine takes the page\'s place: Back returns to the Live Dashboard, Forward to the last machine', async ({ page }) => {
  await stub(page);
  await openFromLiveDashboard(page, 'HMC - 7 - F');
  await page.getByTitle('Choose another machine').click();
  await page.getByRole('option', { name: /VMC - 12 - F/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/live\/30$/);
  await expect(page.getByRole('heading', { name: 'VMC - 12 - F' })).toBeVisible();
  await page.getByTestId('machine-back').click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/dashboard\/live\/30$/);
});

test('a machine page opened from a link has no app page behind it: Back opens the Live Dashboard', async ({ page }) => {
  await stub(page);
  await page.goto('/dashboard/live/25');
  await expect(page.getByRole('heading', { name: 'HMC - 7 - F' })).toBeVisible();
  const back = page.getByTestId('machine-back');
  await expect(back).toHaveAttribute('href', '/dashboard');           // a new tab from it still opens the Live Dashboard
  await back.click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('link', { name: /^Open HMC - 7 - F/ })).toBeVisible();
});
