import { test, expect } from './fixtures/auth';

const machines = [{ id: 81, machine_serial_no: 'VMC - 19 - F' }];
const shifts = [{ id: 5, shift_name: 'Morning', shift_code: 'A', start_time: '08:00', end_time: '16:00' }];
const ok = (data: any) => ({ status: 'success', success: true, data });
async function base(page: any) {
  await page.route('**/api/**', (r: any) => r.fulfill({ json: ok([]) }));
  await page.route('**/api/charts/meta*', (r: any) => r.fulfill({ json: ok({ machines, shifts }) }));
  await page.route('**/api/master/machines*', (r: any) => r.fulfill({ json: ok(machines) }));
  await page.route('**/api/master/shifts*', (r: any) => r.fulfill({ json: ok(shifts) }));
}

/* 8 Dec 2026, the user: "every 1 or 2 count a reason — of 10, 2 rejected, the
   hole was big; again 1 rejected, not fit — save 3; rework the same". Each
   reason is its own line with its own quantity. Later that day: "Reject and
   Rework separate popups" — each kind is edited and saved in its own dialog. */
test('quality: each reject and rework reason has its own quantity — several lines, each kind in its own dialog', async ({ authedPage: page }) => {
  await base(page);
  let lines: any[] = [{ kind: 'REJECT', qty: 2, reason: 'Hole was big' }, { kind: 'REWORK', qty: 1, reason: 'Burr removal' }];
  const saves: any[] = [];
  const total = (kind: string) => lines.filter(l => l.kind === kind).reduce((n, l) => n + l.qty, 0);
  await page.route('**/api/quality*', r => r.fulfill({ json: ok({
    machine: { machine_serial_no: machines[0].machine_serial_no },
    production: { produced: 10, reject: total('REJECT'), rework: total('REWORK'),
                  accepted: 10 - total('REJECT') - total('REWORK'), quality_percent: 70 },
    quality_lines: lines, reason_suggestions: { rejection: ['Not fit', 'Hole was big'], rework: ['Burr removal'] },
    oee: {}, hourly: []
  }) }));
  await page.route('**/api/quality/entry', async r => {
    const body = r.request().postDataJSON();
    saves.push(body);
    lines = body.lines;
    await r.fulfill({ json: { success: true } });
  });
  await page.goto('/quality');
  const table = page.getByTestId('quality-reasons');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table).toContainText('Hole was big');
  await expect(table).toContainText('Burr removal');

  await page.getByRole('button', { name: 'Edit rejected quantity', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Rejected parts' });
  const field = (label: string) => d.getByLabel(label, { exact: true });
  await expect(field('Rejected parts, line 1')).toBeFocused();
  await expect(field('Rejected parts, line 1')).toHaveValue('2');
  await expect(field('Rejection reason, line 1')).toHaveValue('Hole was big');
  // the Rejected dialog holds the rejects alone
  await expect(d.getByLabel(/^Rework/)).toHaveCount(0);

  // a second reject reason, with its own count
  await d.getByRole('button', { name: 'Add a reject reason' }).click();
  await expect(field('Rejected parts, line 2')).toBeFocused();
  await field('Rejection reason, line 2').fill('Not fit');
  await d.getByRole('button', { name: 'Save counts' }).click();
  // a reason without its count is stopped there, and said beside it
  await expect(d.getByText('Enter how many parts: a whole number, 1 or more.')).toBeVisible();
  await expect(field('Rejected parts, line 2')).toBeFocused();
  expect(saves).toEqual([]);
  await field('Rejected parts, line 2').fill('1');
  await expect(d.getByTestId('qe-REJECT')).toContainText('Total 3');
  // the rework saved (1) counts against the 10 made
  await expect(d).toContainText('Good parts after this: 6 of 10');
  await d.getByRole('button', { name: 'Save counts' }).click();
  await expect(d).toHaveCount(0);
  expect(saves[0]).toMatchObject({ machine_id: 81, shift_id: 5, kind: 'REJECT', reject_qty: 3, rework_qty: 1,
    lines: [
      { kind: 'REJECT', qty: 2, reason: 'Hole was big' }, { kind: 'REJECT', qty: 1, reason: 'Not fit' },
      { kind: 'REWORK', qty: 1, reason: 'Burr removal' }
    ] });

  // rework the same way, in its own dialog
  await page.getByRole('button', { name: 'Edit rework quantity', exact: true }).click();
  const w = page.getByRole('dialog', { name: 'Rework parts' });
  const wf = (label: string) => w.getByLabel(label, { exact: true });
  await expect(wf('Rework parts, line 1')).toHaveValue('1');
  await expect(w.getByLabel(/^Rejected/)).toHaveCount(0);
  await w.getByRole('button', { name: 'Add a rework reason' }).click();
  await wf('Rework parts, line 2').fill('2');
  await wf('Rework reason, line 2').fill('Thread not fit');
  await expect(w).toContainText('Good parts after this: 4 of 10');
  await w.getByRole('button', { name: 'Save counts' }).click();
  await expect(w).toHaveCount(0);

  expect(saves[1]).toMatchObject({ kind: 'REWORK', reject_qty: 3, rework_qty: 3,
    rejection_reason: 'Hole was big; Not fit', rework_reason: 'Burr removal; Thread not fit',
    lines: [
      { kind: 'REJECT', qty: 2, reason: 'Hole was big' }, { kind: 'REJECT', qty: 1, reason: 'Not fit' },
      { kind: 'REWORK', qty: 1, reason: 'Burr removal' }, { kind: 'REWORK', qty: 2, reason: 'Thread not fit' }
    ] });
  await expect(table.locator('tbody tr')).toHaveCount(4);
  await expect(table).toContainText('Not fit');
  await expect(table).toContainText('Thread not fit');
});

test('maintenance shows the machine condition score and no cycle chart on desktop and phone', async ({ authedPage: page }) => {
  await base(page);
  await page.route('**/api/dashboard/maintenance*', r => r.fulfill({ json: ok({
    filters: { machine_id: 81 }, updated_at: new Date().toISOString(),
    machines: { total: 1, running: 1, idle: 0, breakdown: 0, offline: 0 },
    health: { percent: 100 }, machine_health: { score: 75, status: 'Good', stale: false,
      observed_at: new Date().toISOString(), reported_checks: 2, basis: 'Mean of reported checks', checks: [] },
    alarms: {}, oee: {}, production: {}, condition_trend: [],
    rows: [{ machine_id: 81, machine_serial_no: machines[0].machine_serial_no, machine_status: 'RUNNING',
      received_at: new Date().toISOString(), servo_temp_x: 25, servo_temp_y: 65 }]
  }) }));
  await page.goto('/maintenance-dashboard');
  const card = page.locator('section[aria-labelledby="mtHealth"]');
  await expect(card).toContainText('75');
  await expect(card.getByRole('button', { name: 'What is Machine Health Score?' })).toBeVisible();   // Good 70–100 % is behind the (i)
  await expect(page.getByRole('heading', { name: /Cycle Time/ })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await card.screenshot({ path: test.info().outputPath('machine-health.png') });
});

test('production live: parts and cycle time by hour against the standard, an hour without output a gap', async ({ authedPage: page }) => {
  await base(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  // Unrelated live panels receive a normal unavailable response, rather than
  // a successful response with the wrong data shape from the generic fallback.
  await page.route('**/api/dashboard/live/81/*', r => r.fulfill({ status: 404,
    json: { status: 'error', message: 'No readings in this fixture' } }));
  await page.route('**/api/dashboard/live/81', r => r.fulfill({ json: ok({
    machine: { id: 81, machine_serial_no: machines[0].machine_serial_no }, live: { machine_status: 'RUNNING' }, kpis: {}, production: {}, oee: {}
  }) }));
  // 9 am and 11 am made parts; 10 am sent no row at all (7 Dec 2026: the card shows parts, not only a line)
  await page.route('**/api/dashboard/live/81/cycle-time*', r => r.fulfill({ json: ok({ points: [
    { hour_start: '2026-11-24T03:30:00Z', produced: 20, run_seconds: 2400, cycle_seconds: 120 },
    { hour_start: '2026-11-24T05:30:00Z', produced: 10, run_seconds: 1800, cycle_seconds: 180 }
  ], standard: { seconds: 130, part_name: 'Gear Housing', part_number: 'GH-2207' } }) }));
  await page.goto('/dashboard/live/81');
  const panel = page.locator('app-cycle-time-panel');
  await expect(panel.getByRole('heading', { name: 'Cycle Time', exact: true })).toBeVisible();
  const stats = panel.getByTestId('cycle-stats');
  await expect(stats.locator('.ct-parts dd')).toHaveText(/^30\s*parts$/);
  await expect(stats.locator('.ct-parts')).toContainText('in 2 hours with output');
  await expect(stats.locator('.ct-avg dd')).toHaveText('140 s');                    // 4,200 s ÷ 30 parts
  await expect(stats.locator('.ct-avg')).toContainText('10 s slower than standard');
  await expect(stats.locator('.ct-std dd')).toHaveText('130 s');
  await expect(stats.locator('.ct-std')).toContainText('Gear Housing · GH-2207');
  await expect(stats.locator('.ct-last dd')).toHaveText('180 s');
  await expect(stats.locator('.ct-last')).toContainText('10 parts at 11 am');
  await panel.scrollIntoViewIfNeeded();
  await expect(panel.locator('.apexcharts-canvas')).toBeVisible();
  await expect(panel.locator('.apexcharts-bar-area')).toHaveCount(3);              // 9, 10 and 11 am
  // each bar carries its count (ApexCharts draws a mixed chart's labels in the line group); the empty hour none
  await expect(panel.locator('.apexcharts-datalabel').filter({ hasText: /\S/ })).toHaveText(['20', '10']);
  await expect(panel.locator('.apexcharts-yaxis-annotations')).toContainText('Standard 130 s');
  await expect(panel.getByRole('img', { name: /9 am: 20 parts, 120 s per part; 11 am: 10 parts, 180 s per part/ })).toBeVisible();
  await panel.screenshot({ path: test.info().outputPath('cycle-time.png') });
  expect(errors).toEqual([]);
});

test('alarm Pareto draws occurrence bars and cumulative percentage from the filtered response', async ({ authedPage: page }) => {
  await base(page);
  await page.route('**/api/dashboard/alarms?*', r => r.fulfill({ json: ok({
    kpis: { total: 10 }, by_severity: {}, by_machine: [], by_shift: [], trend: [],
    pareto: [{ alarm_type: 'EX', alarm_code: '1071', total: 6, cumulative_pct: 60 },
      { alarm_type: 'SV', alarm_code: '401', total: 4, cumulative_pct: 100 }]
  }) }));
  await page.goto('/alarm-report');
  const card = page.locator('section[aria-labelledby="alParetoTitle"]');
  await expect(card.getByRole('heading', { name: 'Alarm-wise Pareto' })).toBeVisible();
  await expect(card.locator('.apexcharts-canvas')).toBeVisible();
  await expect(card).toContainText('Cumulative %');
  await expect(card).toContainText('1071');
  await card.screenshot({ path: test.info().outputPath('alarm-pareto.png') });
});

test('operator estimate and report PDF action are visible; renamed dashboards keep their routes', async ({ authedPage: page }) => {
  await base(page);
  await page.route('**/api/dashboard/operators?*', r => r.fulfill({ json: ok({
    kpis: { estimated_production: 120, missing_cycle_machines: 0 }, top: [], bottom: [], operator_list: [],
    operators: { data: [], total: 0 }
  }) }));
  await page.goto('/operator-performance');
  await expect(page.getByRole('heading', { name: 'Estimated Production' })).toBeVisible();
  await expect(page.locator('.mexa-card').filter({ has: page.getByRole('heading', { name: 'Estimated Production' }) })).toContainText('120');
  await page.goto('/reports?tab=production');
  await expect(page.getByRole('button', { name: 'Export PDF: Production', exact: true })).toBeVisible();
  await page.goto('/preventive-maintenance');
  await expect(page.getByRole('tab', { name: 'Breakdown', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.goto('/periodic-maintenance');
  await expect(page.getByRole('heading', { name: 'Schedule Dashboard', exact: true })).toBeVisible();
});
