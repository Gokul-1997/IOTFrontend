import { test, expect, seedAuth, localFixtureOrigin } from './fixtures/auth';

/*
 * The Live Dashboard card and the machine page show the same Part No for a
 * machine (25 Oct 2026, the user: the card's "Comp. ID" and the page's
 * "Component ID" were different values — "simply show Part No on both").
 */

const ok = (body: any) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const PART_NO = 'PN-45-1002-TURBINE-HOUSING-REV-C';

const card = (m: any) => ({ operator_name: '--', status: 'IDLE', alarm: false, run_minutes: 60, idle_minutes: 120,
  run_time: '01:00:00', idle_time: '02:00:00', produced_qty: 0, achieved_qty: 0, target_qty: 60, utilization: 0, ...m });

async function stub(page: any, partNumber = () => PART_NO, target = { target_qty: 60, target_basis: 'configured' }) {
  const origin = localFixtureOrigin();
  await page.route('**/*', (r: any) => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await page.routeWebSocket(/.*/, (ws: any) => ws.close());
  await page.route('**/api/**', (r: any) => r.fulfill(ok({ status: 'success', data: [] })));
  await page.route(/\/api\/dashboard(\?.*)?$/, (r: any) => r.fulfill(ok({
    status: 'success',
    shift: { shift_code: 'S1', shiftElapsedMinutes: 60, plannedMinutes: 480 },
    summary: { total: 2, running: 0, idle: 2 },
    pagination: { page: 1, per_page: 8, total: 2, total_pages: 1 },
    machines: [
      card({ machine_id: 25, machine_serial_no: 'HMC - 7 - F', part_name: 'Turbine housing', component_id: 7, part_number: partNumber(), ...target }),
      card({ machine_id: 30, machine_serial_no: 'VMC - 12 - F', part_name: null, component_id: null, part_number: null })
    ]
  })));
  await page.route('**/api/dashboard/live/25', (r: any) => r.fulfill(ok({ status: 'success', data: {
    machine: { id: 25, machine_serial_no: 'HMC - 7 - F' },
    operator: {}, job: { part_name: 'Turbine housing', component_id: PART_NO, part_number: PART_NO, ...target },
    oee: {}, shift: { shift_code: 'S1' }, quality: {}, power: {},
    production: { run_time: '01:00:00', idle_time: '02:00:00' },
    live: { machine_status: 'IDLE', mode: 'MEM', spindle_load: 0, feed_rate: 0, parts_count: 0, alarm: false, active_alarms: [] }
  } })));
}

test('Live marks the first verified cycle target as an estimate on both views', async ({ page }) => {
  await stub(page, () => PART_NO, { target_qty: 45, target_basis: 'first_cycle_after_setting' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  await expect(page.getByText('45', { exact: true })).toBeVisible();
  await expect(page.getByTitle('Based on the first completed cycle after Setting')).toHaveText('Estimated');
  await page.getByRole('link', { name: /Open HMC - 7 - F/ }).click();
  // Foundry's output tile gives the plan in a sentence: "of 45 planned · …"
  await expect(page.getByText(/of 45 planned/)).toBeVisible();
  // Foundry's output tile says "· Estimated" and gives the basis on hover
  await expect(page.getByTitle('Estimated from the first cycle after Setting')).toContainText('Estimated');
});

test('the card and the machine page both say Part No, with the same part number', async ({ page }) => {
  await stub(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');

  await expect(page.getByText('Part No', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Comp. ID')).toHaveCount(0);
  await expect(page.getByTitle(PART_NO)).toHaveText(PART_NO);           // whole on hover when cut short
  // The part number keeps its full title while fitting the machine card.
  const box = (await page.getByTitle(PART_NO).boundingBox())!;
  const card = (await page.locator('.ops-machine-card').filter({ has: page.getByTitle(PART_NO) }).boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);

  await page.getByRole('link', { name: /Open HMC - 7 - F/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/live\/25$/);
  await expect(page.getByText('Part No', { exact: true })).toBeVisible();
  await expect(page.getByText('Component ID')).toHaveCount(0);
  await expect(page.getByTitle(PART_NO)).toHaveText(PART_NO);
});

test('a new part number reaches an already open Live Dashboard card', async ({ page }) => {
  let currentPart = PART_NO;
  await stub(page, () => currentPart);
  await page.clock.install();
  await page.goto('/dashboard');
  await expect(page.getByTitle(PART_NO)).toBeVisible();
  currentPart = '00452-A';
  await page.clock.runFor(37_000);
  await expect(page.getByTitle(currentPart)).toHaveText(currentPart);
  await expect(page.getByTitle(PART_NO)).toHaveCount(0);
});

test('an unavailable part number keeps the empty mark', async ({ page }) => {
  await stub(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  await expect(page.getByTitle(PART_NO)).toBeVisible();
  // the second card's Part No is the empty mark, never the component's internal id
  // GokulDemo's empty mark is "—" (Gokul: "--")
  await expect(page.locator('.ops-machine-card dd[title="—"]').filter({ hasText: '—' }).first()).toBeVisible();
});
