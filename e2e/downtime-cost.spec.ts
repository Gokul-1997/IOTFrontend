import { test, expect, seedAuth } from './fixtures/auth';

/*
 * Downtime in rupees (8 Dec 2026). The user: "Machine hour rate, ₹ per hour:
 * from the rates the user adds, a chart on the Downtime page. Loading for 2
 * hours on a machine at ₹200 an hour is a ₹400 loss. Every reason and every
 * machine, a correct chart." Each machine's stops are priced at its own rate
 * (Master → Machine Hour Rates). A machine with no rate is named, never
 * counted as ₹0. A company S&T has not given Machine Hour Rates sees no
 * rupees at all (8 Dec 2026).
 */

const json = (body: any) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const meta = { success: true, data: { machines: [
  { id: 7, machine_serial_no: 'VMC - 1 - F' }, { id: 25, machine_serial_no: 'HMC - 7 - F' }, { id: 30, machine_serial_no: 'VMC - 9 - M' }
], shifts: [] } };

const loading = { reason_id: 3, reason: 'Loading', category: 'PLANNED' };
const tool = { reason_id: 4, reason: 'Tool change', category: 'CHANGEOVER' };
const noOperator = { reason_id: 5, reason: 'No operator', category: 'UNPLANNED' };

const kpis = (k: any) => ({
  open_events: 0, run_seconds: 36000, idle_seconds: 36000, alarm_seconds: 0, availability_pct: 50,
  unaccounted_seconds: 0, reason_coverage_pct: 100, idle_cost: null, alarm_cost: null, cost_machines: { priced: 0, of: 0 }, ...k
});

const event = (id: number, machine: string, r: any, seconds: number, hour_rate: number | null) => ({
  id, started_at: '2026-12-08T03:30:00Z', ended_at: new Date(Date.parse('2026-12-08T03:30:00Z') + seconds * 1000).toISOString(),
  duration_seconds: seconds, machine_serial_no: machine, shift_name: 'Morning', reason: r.reason, category: r.category,
  sub_reason: null, operator_name: null, is_open: false, hour_rate, cost: hour_rate === null ? null : Math.round(seconds * hour_rate / 3600)
});

/** The user's example, alone: Loading, 2 hours, on VMC - 1 - F at ₹200 an hour. */
const example = {
  updated_at: new Date().toISOString(),
  kpis: kpis({ total_downtime_seconds: 7200, downtime_events: 1, downtime_cost: 400,
               downtime_cost_machines: { priced: 1, of: 1 }, downtime_unpriced_seconds: 0 }),
  by_reason: [{ ...loading, events: 1, seconds: 7200, share_pct: 100, cumulative_pct: 100, cost: 400, unpriced_seconds: 0, machines: 1, priced_machines: 1 }],
  by_machine: [{ machine_id: 7, machine: 'VMC - 1 - F', hour_rate: 200, events: 1, seconds: 7200, cost: 400,
                 reasons: [{ ...loading, events: 1, seconds: 7200, cost: 400 }] }],
  top_reasons: [], by_category: [], by_shift: [], hourly: [],
  events: { data: [event(1, 'VMC - 1 - F', loading, 7200, 200)], total: 1, page: 1, limit: 20, totalPages: 1 }
};

/*
 * Three machines: VMC - 1 - F at ₹200/h (Tool change 5h = ₹1,000, Loading 2h
 * = ₹400), HMC - 7 - F at ₹500/h (Loading 1h = ₹500), VMC - 9 - M with no rate
 * (Tool change 30m, No operator 30m).
 */
const plant = {
  updated_at: new Date().toISOString(),
  kpis: kpis({ total_downtime_seconds: 32400, downtime_events: 5, downtime_cost: 1900,
               downtime_cost_machines: { priced: 2, of: 3 }, downtime_unpriced_seconds: 3600 }),
  by_reason: [
    { ...tool, events: 2, seconds: 19800, share_pct: 61.1, cumulative_pct: 61.1, cost: 1000, unpriced_seconds: 1800, machines: 2, priced_machines: 1 },
    { ...loading, events: 2, seconds: 10800, share_pct: 33.3, cumulative_pct: 94.4, cost: 900, unpriced_seconds: 0, machines: 2, priced_machines: 2 },
    { ...noOperator, events: 1, seconds: 1800, share_pct: 5.6, cumulative_pct: 100, cost: null, unpriced_seconds: 1800, machines: 1, priced_machines: 0 }
  ],
  by_machine: [
    { machine_id: 7, machine: 'VMC - 1 - F', hour_rate: 200, events: 2, seconds: 25200, cost: 1400,
      reasons: [{ ...tool, events: 1, seconds: 18000, cost: 1000 }, { ...loading, events: 1, seconds: 7200, cost: 400 }] },
    { machine_id: 25, machine: 'HMC - 7 - F', hour_rate: 500, events: 1, seconds: 3600, cost: 500,
      reasons: [{ ...loading, events: 1, seconds: 3600, cost: 500 }] },
    { machine_id: 30, machine: 'VMC - 9 - M', hour_rate: null, events: 2, seconds: 3600, cost: null,
      reasons: [{ ...tool, events: 1, seconds: 1800, cost: null }, { ...noOperator, events: 1, seconds: 1800, cost: null }] }
  ],
  top_reasons: [], by_category: [], by_shift: [], hourly: [],
  events: { data: [event(1, 'VMC - 1 - F', loading, 7200, 200), event(2, 'VMC - 9 - M', noOperator, 1800, null)],
            total: 2, page: 1, limit: 20, totalPages: 1 }
};

/** No machine has a rate yet. */
const noRates = {
  ...plant,
  kpis: kpis({ total_downtime_seconds: 32400, downtime_events: 5, downtime_cost: null,
               downtime_cost_machines: { priced: 0, of: 3 }, downtime_unpriced_seconds: 32400 }),
  by_reason: plant.by_reason.map(r => ({ ...r, cost: null, unpriced_seconds: r.seconds, priced_machines: 0 })),
  by_machine: plant.by_machine.map(m => ({ ...m, hour_rate: null, cost: null, reasons: m.reasons.map(r => ({ ...r, cost: null })) })),
  events: { ...plant.events, data: plant.events.data.map(e => ({ ...e, hour_rate: null, cost: null })) }
};

/** The page on `data`; returns how many times it asked the API for downtime. */
async function open(page: any, data: any, { width = 1440, view = '', company_permissions = [] as string[] } = {}) {
  const asked = { n: 0 };
  // no company grants: a fresh company, unrestricted — Machine Hour Rates included
  await seedAuth(page, { roles: ['COMPANY_ADMIN'], company_permissions });
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/charts/meta*', (r: any) => r.fulfill(json(meta)));
  await page.route('**/api/dashboard/downtime*', (r: any) => { asked.n++; return r.fulfill(json({ status: 'success', data })); });
  await page.setViewportSize({ width, height: 1000 });
  await page.goto(`/downtime-analysis${view ? `?view=${view}` : ''}`);
  return asked;
}

const tile = (page: any) => page.getByTestId('downtime-cost-tile');
const byReason = (page: any) => page.getByTestId('cost-by-reason');
const byMachine = (page: any) => page.getByTestId('cost-by-machine');
const bars = (card: any) => card.locator('.apexcharts-bar-area');
/** The bar names down the axis, as drawn (each label also holds a hidden <title>). */
const axisNames = (card: any): Promise<string[]> => card.locator('.apexcharts-yaxis-label').evaluateAll(
  (els: Element[]) => els.map(e => [...e.querySelectorAll('tspan')].map(t => t.textContent).join(' ').trim()));

/** Let the bars finish growing in before a picture is taken. */
async function drawn(page: any): Promise<void> {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1200);
}

/** Hover a bar and read its tooltip, once it is this bar's (a hidden tooltip keeps the last one's words). */
async function tip(page: any, card: any, i: number): Promise<string> {
  const name = (await axisNames(card))[i];
  await bars(card).nth(i).hover();
  const t = card.locator('.apexcharts-tooltip');
  const read = async () => (await t.innerText()).replace(/\s+/g, ' ').trim();
  await expect.poll(read).toMatch(new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `));
  return read();
}

test('the user\'s example: Loading for 2 hours on a ₹200-an-hour machine is ₹400 — on the tile, both charts and the tables', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  await open(page, example);

  await expect(tile(page).locator('.mexa-kpi-value')).toHaveText('₹400');
  await expect(tile(page).locator('.mexa-kpi-sub')).toHaveText('For 2h 0m recorded');

  await expect.poll(() => axisNames(byReason(page))).toEqual(['Loading']);
  await expect(byReason(page).locator('.apexcharts-datalabel')).toHaveText(['₹400']);
  expect(await tip(page, byReason(page), 0)).toBe('Loading ₹400 · 2h 0m on 1 machine');

  await expect.poll(() => axisNames(byMachine(page))).toEqual(['VMC - 1 - F']);
  expect(await tip(page, byMachine(page), 0)).toBe('VMC - 1 - F ₹400 · 2h 0m at ₹200/h');
  // one reason only: nothing to pick between
  await expect(byMachine(page).getByLabel('Reason')).toHaveCount(0);
  await drawn(page);
  await byReason(page).screenshot({ path: test.info().outputPath('cost-example-reason.png') });

  // the tile opens what each machine's downtime cost
  await tile(page).locator('.mexa-kpi-open').click();
  const machines = page.getByTestId('cost-machines');
  await expect(machines.locator('tbody tr').first().locator('td')).toHaveText(['VMC - 1 - F', '₹200/h', '2h 0m', '₹400', 'Loading ₹400']);
  // and each stop its own: its duration at its machine's rate
  const stop = page.locator('#dtEvents tbody tr').first();
  await expect(stop).toContainText('₹400');
  await expect(stop).toContainText('at ₹200/h');
  // the reason summary prices the reason
  await expect(page.locator('#dtReasons tbody tr').first()).toContainText('₹400');
  expect(errors).toEqual([]);
});

test('every reason and every machine, each machine at its own rate; picking a reason narrows the machines without asking the API', async ({ page }) => {
  const asked = await open(page, plant);

  await expect(tile(page).locator('.mexa-kpi-value')).toHaveText('₹1,900');
  await expect(tile(page).locator('.mexa-kpi-sub')).toHaveText('2 of 3 machines priced');

  // costliest first; No operator only happened on a machine with no rate, so it has no bar
  await expect.poll(() => axisNames(byReason(page))).toEqual(['Tool change', 'Loading']);
  expect(await tip(page, byReason(page), 0)).toBe('Tool change ₹1,000 · 5h 30m on 2 machines · 30m not priced');
  expect(await tip(page, byReason(page), 1)).toBe('Loading ₹900 · 3h 0m on 2 machines');

  await expect.poll(() => axisNames(byMachine(page))).toEqual(['VMC - 1 - F', 'HMC - 7 - F']);
  expect(await tip(page, byMachine(page), 0)).toBe('VMC - 1 - F ₹1,400 · 7h 0m at ₹200/h');
  expect(await tip(page, byMachine(page), 1)).toBe('HMC - 7 - F ₹500 · 1h 0m at ₹500/h');

  const before = asked.n;
  const pick = byMachine(page).getByLabel('Reason');
  await expect(pick.locator('option')).toHaveText(['All reasons', 'Tool change', 'Loading']);
  await pick.selectOption({ label: 'Loading' });
  // HMC - 7 - F: 1h at ₹500 beats VMC - 1 - F: 2h at ₹200
  await expect.poll(() => axisNames(byMachine(page))).toEqual(['HMC - 7 - F', 'VMC - 1 - F']);
  expect(await tip(page, byMachine(page), 1)).toBe('VMC - 1 - F ₹400 · Loading: 2h 0m at ₹200/h');
  await pick.selectOption({ label: 'Tool change' });
  await expect.poll(() => axisNames(byMachine(page))).toEqual(['VMC - 1 - F']);
  await pick.selectOption({ label: 'All reasons' });
  await expect.poll(() => axisNames(byMachine(page))).toEqual(['VMC - 1 - F', 'HMC - 7 - F']);
  expect(asked.n).toBe(before);

  // the machine with no rate is named, with where to set one
  const note = page.getByTestId('cost-unpriced');
  await expect(note).toHaveText(/No hour rate for VMC - 9 - M — 1h 0m of downtime not priced\.\s*Set hour rates/);
  await expect(note.getByRole('link', { name: 'Set hour rates' })).toHaveAttribute('href', '/hour-rates');
  await drawn(page);
  await page.locator('.mexa-grid', { has: byReason(page) }).screenshot({ path: test.info().outputPath('cost-charts.png') });

  // Downtime Details: every machine, the one with no rate last and never ₹0
  await page.getByRole('tab', { name: /Downtime Details/ }).click();
  const rows = page.getByTestId('cost-machines').locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).locator('td')).toHaveText(['VMC - 1 - F', '₹200/h', '7h 0m', '₹1,400', 'Tool change ₹1,000 · Loading ₹400']);
  await expect(rows.nth(1).locator('td')).toHaveText(['HMC - 7 - F', '₹500/h', '1h 0m', '₹500', 'Loading ₹500']);
  await expect(rows.nth(2).locator('td')).toHaveText(['VMC - 9 - M', 'Not set', '1h 0m', 'Not priced', 'Tool change 30m · No operator 30m']);
  await expect(page.locator('#dtEvents tbody tr').nth(1)).toContainText('Not priced');
  await drawn(page);
  await page.getByTestId('cost-machines').screenshot({ path: test.info().outputPath('cost-machines-table.png') });
});

test('no machine has an hour rate: it says so and where to set them — never ₹0', async ({ page }) => {
  await open(page, noRates);
  await expect(tile(page).locator('.mexa-kpi-value')).toHaveText('Not set');
  await expect(tile(page).locator('.mexa-kpi-sub')).toHaveText('No hour rates set');
  await expect(byReason(page).getByTestId('cost-empty')).toHaveText('No hour rates set for these machines, so their downtime cannot be priced.');
  await expect(byMachine(page)).toContainText('No hour rates set for these machines');
  await expect(page.getByTestId('cost-unpriced')).toContainText('No hour rate for VMC - 1 - F, HMC - 7 - F and VMC - 9 - M');
  await expect(page.getByText('₹0')).toHaveCount(0);
});

/* S&T shows or hides Machine Hour Rates for each company, apart from Energy (8 Dec 2026). */
test('a company without Machine Hour Rates sees no rupees: no tile, charts, columns or "not priced" notes', async ({ page }) => {
  await open(page, plant, { company_permissions: ['page:analytics-downtime:view', 'page:analytics-energy:view', 'page:analytics-energy:settings'] });
  await expect(page.getByRole('heading', { name: 'Downtime by Reason (Pareto)' })).toBeVisible();
  await expect(tile(page)).toHaveCount(0);
  await expect(byReason(page)).toHaveCount(0);
  await expect(byMachine(page)).toHaveCount(0);
  await expect(page.getByTestId('cost-unpriced')).toHaveCount(0);
  await expect(page.locator('.mexa-kpi-cost')).toHaveCount(0);
  await expect(page.locator('.mexa-kpi')).toHaveCount(6);
  await page.getByRole('tab', { name: /Downtime Details/ }).click();
  await expect(page.locator('#dtEvents')).toBeVisible();
  await expect(page.getByTestId('cost-machines')).toHaveCount(0);
  await expect(page.locator('#dtEvents thead')).not.toContainText('Cost');
  await expect(page.getByText(/₹/)).toHaveCount(0);
});

test('a company with Machine Hour Rates and no Energy prices its downtime all the same', async ({ page }) => {
  await open(page, example, { company_permissions: ['page:analytics-downtime:view', 'page:hour-rates:view', 'page:hour-rates:edit'] });
  await expect(tile(page).locator('.mexa-kpi-value')).toHaveText('₹400');
  await expect.poll(() => axisNames(byReason(page))).toEqual(['Loading']);
});

test('an API that does not price downtime yet: no cost tile or charts, the rest of the page as before', async ({ page }) => {
  const old = { ...plant, kpis: { ...plant.kpis }, by_machine: undefined, by_reason: plant.by_reason.map(({ cost, unpriced_seconds, machines, priced_machines, ...r }) => r) };
  delete (old.kpis as any).downtime_cost;
  await open(page, old);
  await expect(page.getByRole('heading', { name: 'Downtime by Reason (Pareto)' })).toBeVisible();
  await expect(tile(page)).toHaveCount(0);
  await expect(byReason(page)).toHaveCount(0);
  await expect(page.locator('.mexa-kpi')).toHaveCount(6);
});

test('on a phone the cost charts stack and the page never scrolls sideways', async ({ page }) => {
  await open(page, plant, { width: 390 });
  // seven tiles two by two: the last one takes the whole row rather than half of it
  const tiles = page.locator('.mexa-kpi');
  await expect(tiles).toHaveCount(7);
  const first = await tiles.nth(0).boundingBox(), last = await tiles.nth(6).boundingBox();
  expect(last!.width).toBeGreaterThan(first!.width * 1.8);
  await byMachine(page).scrollIntoViewIfNeeded();
  await expect.poll(() => axisNames(byMachine(page))).toEqual(['VMC - 1 - F', 'HMC - 7 - F']);
  const a = await byReason(page).boundingBox(), b = await byMachine(page).boundingBox();
  expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await drawn(page);
  await byMachine(page).screenshot({ path: test.info().outputPath('cost-phone.png') });
  await page.getByRole('tab', { name: /Downtime Details/ }).click();
  await expect(page.getByTestId('cost-machines')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('dark mode: the bars take a lighter ink that reads on the dark card', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  await open(page, plant);
  await expect.poll(() => axisNames(byReason(page))).toEqual(['Tool change', 'Loading']);
  await expect(bars(byReason(page)).first()).toHaveAttribute('fill', /#8b88f0|rgba\(139,\s*136,\s*240/i);
  // and the figure on it near-black, not the light ink the dark theme gives other charts' figures
  expect(await byReason(page).locator('.apexcharts-datalabel').first().evaluate((e: Element) => getComputedStyle(e).fill))
    .toBe('rgb(20, 18, 58)');
  await drawn(page);
  await page.locator('.mexa-grid', { has: byReason(page) }).screenshot({ path: test.info().outputPath('cost-dark.png') });
});
