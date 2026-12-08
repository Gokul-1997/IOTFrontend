import { test, expect, seedAuth } from './fixtures/auth';

/*
 * Master → Machine Hour Rates and Master → Energy Tariff: two pages since
 * 8 Dec 2026. They were one ("Tariff & Rates"), opened by the Energy grant,
 * so a company without Energy could not price its downtime. The user: "not
 * every customer needs Energy — only those who need it; on the super admin
 * side Machine hour rate and Energy are separate pages, each shown or hidden,
 * and taking one away must not affect the other."
 */

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ok = (data: unknown) => json({ status: 'success', success: true, data });

const MACHINES = [
  { id: 19, machine_serial_no: 'VMC - 2 - F', model: 'STM VL1000', hour_rate: 380 },
  { id: 35, machine_serial_no: 'VMC - 10 - M', model: 'STM VL850', hour_rate: null },
  { id: 25, machine_serial_no: 'HMC - 7 - F', model: 'STM HMC500', hour_rate: null }
];

/** Every API answered empty, the hour rates as `list`; PUTs are recorded and answered as the API does. */
async function stub(page: any, { list = MACHINES, refuse = null as null | { status: number; message: string } } = {}) {
  const state = { list: list.map(m => ({ ...m })), puts: [] as any[] };
  await page.route('**/socket.io/**', (r: any) => r.abort());
  await page.route('**/api/**', (r: any) => r.fulfill(ok([])));
  await page.route('**/api/hour-rates', (r: any) => {
    if (r.request().method() !== 'PUT') return r.fulfill(json({ status: 'success', data: state.list }));
    const body = r.request().postDataJSON();
    state.puts.push(body);
    if (refuse) return r.fulfill(json({ success: false, message: refuse.message }, refuse.status));
    for (const { id, hour_rate } of body.rates) state.list.find(m => m.id === id)!.hour_rate = hour_rate;
    const saved = state.list.filter(m => body.rates.some((x: any) => x.id === m.id));
    return r.fulfill(json({ status: 'success', data: saved,
      message: saved.length === 1 ? 'Hour rate saved' : `${saved.length} hour rates saved` }));
  });
  return state;
}

const table = (page: any) => page.getByRole('region', { name: 'Machine hour rates' });
const masterMenu = async (page: any) => {
  await page.getByRole('button', { name: 'Master' }).click();
  return page.locator('.nav-dropdown');
};

test('Master → Machine Hour Rates: every machine at its ₹ per hour, set in one dialog and saved in one request', async ({ page }) => {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  const api = await stub(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  await (await masterMenu(page)).getByRole('link', { name: 'Machine Hour Rates' }).click();
  await expect(page).toHaveURL(/\/hour-rates$/);
  await expect(page.getByRole('heading', { name: 'Machine Hour Rates', level: 1 })).toBeVisible();

  // in the order the API gives them, the plant's own (VMC - 2 before VMC - 10)
  await expect(table(page).locator('tbody th')).toHaveText(['VMC - 2 - F', 'VMC - 10 - M', 'HMC - 7 - F']);
  await expect(table(page).locator('tbody td.qty')).toHaveText(['380', 'Not set', 'Not set']);
  const unset = page.getByTestId('hr-unset');
  await expect(unset).toContainText('No hour rate for VMC - 10 - M and HMC - 7 - F — their downtime is not priced.');
  await page.screenshot({ path: test.info().outputPath('hour-rates-page.png'), fullPage: true });

  await unset.getByRole('button', { name: 'Set hour rates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit hour rates' });
  await expect(dialog.getByLabel('Hour rate of VMC - 2 - F, rupees per hour')).toHaveValue('380');
  const save = dialog.getByRole('button', { name: 'Save hour rates' });
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Hour rate of HMC - 7 - F, rupees per hour').fill('1000');
  await dialog.getByLabel('Hour rate of VMC - 10 - M, rupees per hour').fill('200');
  await expect(dialog.getByText('2 changed, not saved yet')).toBeVisible();
  await dialog.screenshot({ path: test.info().outputPath('hour-rates-dialog.png') });
  await save.click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('2 hour rates saved')).toBeVisible();
  // one request, only the machines changed
  expect(api.puts).toEqual([{ rates: [{ id: 35, hour_rate: 200 }, { id: 25, hour_rate: 1000 }] }]);
  await expect(table(page).locator('tbody td.qty')).toHaveText(['380', '200', '1,000']);
  await expect(unset).toHaveCount(0);
});

test('a rate out of range is named and refused before anything is sent; Cancel drops what was typed', async ({ page }) => {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  const api = await stub(page);
  await page.goto('/hour-rates');
  await page.getByRole('button', { name: 'Edit hour rates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit hour rates' });
  const hmc = dialog.getByLabel('Hour rate of HMC - 7 - F, rupees per hour');
  await hmc.fill('-5');
  await dialog.getByRole('button', { name: 'Save hour rates' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('HMC - 7 - F: an hour rate must be from 0 to 10,00,000 rupees.');
  await expect(hmc).toBeFocused();
  await expect(hmc).toHaveAttribute('aria-invalid', 'true');
  expect(api.puts).toEqual([]);

  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit hour rates' }).click();
  await expect(page.getByLabel('Hour rate of HMC - 7 - F, rupees per hour')).toHaveValue('');
  // Escape closes it too, through Cancel
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('all or none: a save the API refuses keeps the dialog open with what was typed, and says why', async ({ page }) => {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await stub(page, { refuse: { status: 404, message: 'A machine was not found: it may have been removed. Reload the page and try again.' } });
  await page.goto('/hour-rates');
  await page.getByRole('button', { name: 'Edit hour rates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit hour rates' });
  await dialog.getByLabel('Hour rate of HMC - 7 - F, rupees per hour').fill('900');
  await dialog.getByRole('button', { name: 'Save hour rates' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('A machine was not found: it may have been removed. Reload the page and try again.');
  await expect(dialog.getByLabel('Hour rate of HMC - 7 - F, rupees per hour')).toHaveValue('900');
  await expect(dialog.getByText('1 changed, not saved yet')).toBeVisible();
});

test('a role with View only: the rates show, nothing offers to change them', async ({ page }) => {
  await seedAuth(page, { roles: ['SUPERVISOR'], permissions: ['page:hour-rates:view'], company_permissions: [] });
  await stub(page);
  await page.goto('/hour-rates');
  await expect(table(page).locator('tbody td.qty')).toHaveText(['380', 'Not set', 'Not set']);
  await expect(page.getByRole('button', { name: 'Edit hour rates' })).toHaveCount(0);
  await expect(page.getByTestId('hr-unset').getByRole('button')).toHaveCount(0);
});

test('a company with Machine Hour Rates and no Energy: its rates and downtime cost, and no Energy anywhere', async ({ page }) => {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'], company_permissions: [
    'page:dashboard:view', 'page:analytics-downtime:view', 'page:machines:view', 'page:machines:edit',
    'page:hour-rates:view', 'page:hour-rates:edit'] });
  await stub(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  const master = await masterMenu(page);
  await expect(master.getByRole('link', { name: 'Machine Hour Rates' })).toBeVisible();
  await expect(master.getByRole('link', { name: 'Energy Tariff' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Dashboards' }).first().click();
  await expect(page.locator('.nav-dropdown').getByRole('link', { name: 'Energy', exact: true })).toHaveCount(0);

  await page.goto('/energy-tariff');
  await expect(page).toHaveURL(/\/no-access$/);
  await page.goto('/hour-rates');
  await expect(table(page).locator('tbody th')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Edit hour rates' })).toBeVisible();
});

test('a company with Energy and no Machine Hour Rates: the Energy Tariff alone, no rupees for lost time', async ({ page }) => {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'], company_permissions: [
    'page:dashboard:view', 'page:analytics-energy:view', 'page:analytics-energy:settings', 'page:analytics-oee:view',
    'page:machines:view', 'page:machines:edit'] });
  const api = await stub(page);
  await page.route('**/api/dashboard/energy/settings*', (r: any) => r.fulfill(json({ status: 'success',
    data: [{ machine_id: null, machine_serial_no: null, cost_per_kwh: 10.95, currency: 'INR', overload_kw: null }] })));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');
  const master = await masterMenu(page);
  await expect(master.getByRole('link', { name: 'Energy Tariff' })).toBeVisible();
  await expect(master.getByRole('link', { name: 'Machine Hour Rates' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.goto('/hour-rates');
  await expect(page).toHaveURL(/\/no-access$/);

  await page.goto('/energy-tariff');
  await expect(page.getByRole('heading', { name: 'Energy Tariff', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Configured tariffs' })).toContainText('Company default');
  await expect(page.getByRole('heading', { name: /Machine hour rate/ })).toHaveCount(0);
  await expect(page.getByTestId('tf-rates-moved')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('energy-tariff-page.png'), fullPage: true });

  // OEE: no rupees for idle time
  await page.route('**/api/dashboard/oee*', (r: any) => r.fulfill(json({ status: 'success', data: {
    updated_at: new Date().toISOString(), thresholds: { good: 85, fair: 60 },
    kpis: { availability_pct: 89, performance_pct: 88, quality_pct: 96, oee_pct: 82, band: 'FAIR', produced: 1360, good: 1306,
            rejected: 54, run_seconds: 475200, idle_seconds: 30000, downtime_seconds: 0, alarm_count: 6,
            machines_measurable: 1, machines_total: 1, idle_cost: 6100, machines_priced: 1 },
    coverage: { machines: 1, with_cycle_time: 1, oee_computable: 1, note: '' },
    status_counts: { RUNNING: 1, IDLE: 0, ALARM: 0, OFFLINE: 0 }, top_machines: [], bottom_machines: [], trend: [],
    machines: { data: [{ machine_id: 25, machine_serial_no: 'HMC - 7 - F', model: 'STM HMC500', status: 'RUNNING', band: 'GOOD',
      availability_pct: 92, performance_pct: 90, quality_pct: 97, oee_pct: 86, produced: 680, good: 660, rejected: 20,
      alarm_count: 4, downtime_seconds: 0, idle_seconds: 3600, has_cycle_time: true, hour_rate: 500, idle_cost: 500 }],
      total: 1, page: 1, limit: 20, totalPages: 1 } } })));
  await page.goto('/oee-dashboard');
  await expect(page.locator('.mexa-oeecard').filter({ hasText: 'HMC - 7 - F' })).toBeVisible();
  await expect(page.locator('.mexa-kpi-cost')).toHaveCount(0);
  await expect(page.locator('.mexa-oeecard')).not.toContainText('₹');
  expect(api.puts).toEqual([]);
});

test('the machine form keeps its Cost section for whoever may set rates, and never sends a rate otherwise', async ({ page }) => {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'], company_permissions: ['page:machines:view', 'page:machines:edit', 'page:hour-rates:view'] });
  await stub(page);
  let put: any = null;
  await page.route('**/api/lines*', (r: any) => r.fulfill(ok([{ id: 1, plant_id: 1, name: 'Line 1' }])));
  await page.route('**/api/master/plants*', (r: any) => r.fulfill(ok([{ id: 1, plant_name: 'Main plant' }])));
  await page.route('**/api/machines?*', (r: any) => r.fulfill(json({ status: 'success', total: 1, data: [
    { id: 25, plant_id: 1, controller_type: null, machine_serial_no: 'HMC - 7 - F', line_id: 1, name: 'Line 1', image_url: null,
      x_axis: null, y_axis: null, z_axis: null, fourth_axis: null, fifth_axis: null, twin_spindle: false, twin_table: false,
      atc_tool_capacity: null, model: 'STM HMC500', mmc_no: null, controller: null, spindle_rpm: null, ip_address: null,
      program_path: null, hour_rate: '500.00', api_key: 'k', is_active: true, created_at: '2026-01-01T00:00:00Z' }] })));
  await page.route('**/api/machines/25', (r: any) => {
    put = r.request().postDataJSON();
    return r.fulfill(json({ status: 'success', data: {} }));
  });
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.goto('/machines');
  await page.getByRole('button', { name: 'Edit HMC - 7 - F' }).click();
  await expect(page.locator('#mfModel')).toHaveValue('STM HMC500');
  await expect(page.getByLabel('Hour rate')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Cost' })).toHaveCount(0);
  await page.locator('#mfModel').fill('STM HMC630');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => put).not.toBeNull();
  expect(put).toEqual({ model: 'STM HMC630' });
});

test('Energy Tariff points to Machine Hour Rates for whoever may open it', async ({ page }) => {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await stub(page);
  await page.goto('/energy-tariff');
  await expect(page.getByRole('heading', { name: 'Energy Tariff', level: 1 })).toBeVisible();
  await page.getByTestId('tf-rates-moved').getByRole('link', { name: 'Machine Hour Rates' }).click();
  await expect(page).toHaveURL(/\/hour-rates$/);
  await expect(table(page).locator('tbody th')).toHaveCount(3);
});

test('on a phone the page and its dialog fit: nothing scrolls sideways', async ({ page }) => {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await stub(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/hour-rates');
  await expect(table(page).locator('tbody th')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: test.info().outputPath('hour-rates-phone.png'), fullPage: true });
  await page.getByRole('button', { name: 'Edit hour rates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit hour rates' });
  await expect(dialog.getByLabel('Hour rate of VMC - 2 - F, rupees per hour')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

/* ── S&T: Manage Access shows the two apart ── */

const companies = [
  { id: 4, company_code: 'SANDT', company_name: 'S AND T', contact_email: 'ops@sandt.example', is_active: true,
    plan_id: 1, plan_name: 'Gold', tier: 3, max_users: 50, max_plants: 5, max_machines: 100 }
];
let nextId = 200;
const mod = (module: string, label: string, group: string, actions: [string, string][]) => ({
  module, label, group,
  permissions: actions.map(([action, actionLabel]) => ({ id: nextId++, permission_key: `page:${module}:${action}`, action, actionLabel }))
});
const catalogue = [
  mod('analytics-downtime', 'Downtime Analysis', 'Analytics', [['view', 'View Page'], ['export', 'Export (CSV/Excel)']]),
  mod('analytics-energy', 'Energy Dashboard', 'Analytics', [['view', 'View Page'], ['export', 'Export (CSV/Excel)'], ['settings', 'Tariff Settings']]),
  mod('machines', 'Machines', 'Master', [['view', 'View Page'], ['create', 'Create'], ['edit', 'Edit'], ['delete', 'Delete']]),
  mod('hour-rates', 'Machine Hour Rates', 'Master', [['view', 'View Page'], ['edit', 'Edit rates']])
];
const all = catalogue.flatMap(m => m.permissions);
const idOf = (key: string) => all.find(p => p.permission_key === key)!.id;

test('Manage Access (S&T): Machine Hour Rates is its own module under Master; taking Energy away leaves it', async ({ sntSuperPage: page }) => {
  const puts: any[] = [];
  await page.route('**/api/**', (r: any) => r.fulfill(ok([])));
  await page.route('**/api/companies', (r: any) => r.fulfill(json(companies)));
  await page.route('**/api/plans', (r: any) => r.fulfill(json([{ id: 1, plan_name: 'Gold', tier: 3, max_users: 50, max_plants: 5, max_machines: 100, is_active: true }])));
  await page.route('**/api/plans/permissions', (r: any) => r.fulfill(json(catalogue)));
  await page.route('**/api/companies/4/permissions', (r: any) => {
    if (r.request().method() === 'PUT') {
      puts.push(r.request().postDataJSON());
      return r.fulfill(json({ company_id: 4, permission_count: 8, granted: 0, revoked: 3, revoked_from_roles: 0 }));
    }
    return r.fulfill(json(all.map(p => ({ id: p.id, permission_key: p.permission_key }))));
  });
  await page.setViewportSize({ width: 1400, height: 1200 });
  await page.goto('/admin/companies');
  await page.getByRole('row', { name: /S AND T/ }).getByRole('button', { name: 'Access' }).click();

  const dialog = page.locator('.ui-dialog-lg');
  const box = (label: string) => dialog.locator('.border', { has: page.getByText(label, { exact: true }) }).last();
  await expect(box('Machine Hour Rates').getByText('Edit rates', { exact: true })).toBeVisible();
  await expect(box('Energy Dashboard').getByText('Tariff Settings', { exact: true })).toBeVisible();
  await box('Machine Hour Rates').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('manage-access-hour-rates.png'), fullPage: true });

  // take Energy away — its page, export and tariff — and nothing else
  for (const action of ['View Page', 'Export (CSV/Excel)', 'Tariff Settings']) {
    await box('Energy Dashboard').getByText(action, { exact: true }).click();
  }
  await expect(page.getByText(/Removing 3/)).toBeVisible();
  await page.getByRole('button', { name: 'Save Access' }).click();
  await expect.poll(() => puts.length).toBe(1);
  const sent = puts[0].permission_ids as number[];
  for (const key of ['page:analytics-energy:view', 'page:analytics-energy:export', 'page:analytics-energy:settings']) {
    expect(sent).not.toContain(idOf(key));
  }
  expect(sent).toContain(idOf('page:hour-rates:view'));
  expect(sent).toContain(idOf('page:hour-rates:edit'));
  expect(sent).toContain(idOf('page:analytics-downtime:view'));
});
