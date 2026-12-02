import { test, expect } from './fixtures/auth';

const operatorList = {
  success: true,
  data: [
    { id: 1, operator_name: 'John Doe',  operator_code: 'OP-001', plant_id: 1, is_active: true },
    { id: 2, operator_name: 'Jane Smith', operator_code: 'OP-002', plant_id: 1, is_active: true }
  ],
  meta: { page: 1, limit: 10, total: 2, totalPages: 1 }
};

const emptyList = {
  success: true,
  data: [],
  meta: { page: 1, limit: 10, total: 0, totalPages: 0 }
};

function stubOperators(page: any, response = operatorList) {
  return page.route('**/api/operators*', r =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) })
  );
}

test.describe('Operators page', () => {
  /* Every API call answered here: the development build's apiUrl is the live
     server, so an unrouted call (the machine list the Current machine filter
     reads) must never leave the test. Routes a test adds take precedence. */
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/**', r => r.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ status: 'success', success: true, data: [] }) }));
  });

  test('TC-OP-01 lists operator names', async ({ authedPage: page }) => {
    await stubOperators(page);
    await page.goto('/operators');

    await expect(page.getByText('John Doe').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Jane Smith').first()).toBeVisible();
  });

  test('TC-OP-02 shows operator code', async ({ authedPage: page }) => {
    await stubOperators(page);
    await page.goto('/operators');

    await expect(page.getByText('OP-001').first()).toBeVisible({ timeout: 10_000 });
  });

  test('TC-OP-03 empty list renders without crash', async ({ authedPage: page }) => {
    await stubOperators(page, emptyList);
    await page.goto('/operators');

    await expect(page.getByText('John Doe')).toHaveCount(0, { timeout: 10_000 });
  });

  /* Add opens the operator form as a dialog on this page, as Machines and
     Shifts do. */
  test('TC-OP-04 Add opens the operator form', async ({ authedPage: page }) => {
    await stubOperators(page);
    await page.goto('/operators');

    await page.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page).toHaveURL(/\/operators$/);
  });

  test('TC-OP-05 handles 500 server error gracefully', async ({ authedPage: page }) => {
    await page.route('**/api/operators*', r =>
      r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Internal error' }) })
    );
    await page.goto('/operators');

    await expect(page).toHaveURL(/\/operators/);
    await expect(page.getByText('John Doe')).toHaveCount(0, { timeout: 10_000 });
  });

  /* Current machine (2 Dec 2026, the user: "a new column for the current
     machine he was assigned"): the machine each operator is on now; one
     starting on a later day says from when; none says so. */
  const thisYear = new Date().getFullYear();
  const withMachines = {
    success: true,
    data: [
      { id: 1, operator_code: '2106', operator_name: 'Saran', shift_name: 'DAY', start_time: '08:30:00', end_time: '20:30:00', machine_count: 1,
        current_machines: [{ id: 10, name: 'VMC - 10 - M', from: '2026-11-01', upcoming: false }] },
      { id: 2, operator_code: '2099', operator_name: 'Sakthivel', shift_name: 'NIGHT', start_time: '20:30:00', end_time: '08:30:00', machine_count: 2,
        current_machines: [{ id: 2, name: 'VMC - 2 - F', from: '2026-11-20', upcoming: false }, { id: 3, name: 'HMC - 1 - F', from: '2026-11-20', upcoming: false }] },
      { id: 3, operator_code: '2095', operator_name: 'Manoj A', shift_name: 'DAY', start_time: '08:30:00', end_time: '20:30:00', machine_count: 1,
        current_machines: [{ id: 4, name: 'VMC - 9 - M', from: `${thisYear}-12-08`, upcoming: true }] },
      { id: 4, operator_code: '2071', operator_name: 'Shoundhar varman', shift_name: 'DAY', start_time: '08:30:00', end_time: '20:30:00', machine_count: 0,
        current_machines: [] }
    ],
    meta: { page: 1, limit: 10, total: 4, totalPages: 1 }
  };
  const machineList = { status: 'success', data: [
    { id: 2, machine_serial_no: 'VMC - 2 - F' }, { id: 4, machine_serial_no: 'VMC - 9 - M' },
    { id: 10, machine_serial_no: 'VMC - 10 - M' }, { id: 3, machine_serial_no: 'HMC - 1 - F' }
  ] };
  const json = (body: any) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

  test('TC-OP-07 Current machine: each operator’s machine now, from when for a later start, or Not assigned', async ({ authedPage: page }) => {
    await page.route('**/api/master/machines*', r => r.fulfill(json(machineList)));
    await stubOperators(page, withMachines as any);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/operators');

    const headers = page.getByRole('columnheader');
    await expect(headers).toContainText(['#', 'Employee Id', 'Name', 'Shift', 'Current machine', 'Machines', 'Actions']);
    const machinesOf = (name: string) => page.getByRole('list', { name: `Machines of ${name}` }).getByRole('listitem');
    await expect(machinesOf('Saran')).toHaveText(['VMC - 10 - M']);
    await expect(machinesOf('Sakthivel')).toHaveText(['VMC - 2 - F', 'HMC - 1 - F']);
    await expect(machinesOf('Manoj A')).toHaveText(['VMC - 9 - M from 8 Dec']);
    await expect(page.getByRole('row', { name: /Shoundhar varman/ })).toContainText('Not assigned');
  });

  test('TC-OP-08 Current machine sorts and filters through the API, by machine', async ({ authedPage: page }) => {
    const asked: URLSearchParams[] = [];
    await page.route('**/api/master/machines*', r => r.fulfill(json(machineList)));
    await page.route('**/api/operators*', r => { asked.push(new URL(r.request().url()).searchParams); return r.fulfill(json(withMachines)); });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/operators');
    await expect(page.getByRole('list', { name: 'Machines of Saran' })).toBeVisible();

    const header = page.getByRole('columnheader', { name: /Current machine/ });
    await header.getByRole('button', { name: 'Current machine', exact: true }).click();
    await expect.poll(() => asked.at(-1)?.get('sort')).toBe('machine');
    expect(asked.at(-1)?.get('dir')).toBe('asc');

    await header.getByRole('button', { name: 'Filter Current machine' }).click();
    const panel = page.getByRole('dialog', { name: 'Filter Current machine' });
    await expect(panel.locator('.mt-option-text')).toHaveText(['VMC - 2 - F', 'VMC - 9 - M', 'VMC - 10 - M', 'HMC - 1 - F', 'Not assigned']);
    await panel.getByRole('checkbox', { name: 'VMC - 9 - M' }).check();
    await panel.getByRole('checkbox', { name: 'Not assigned' }).check();
    await expect.poll(() => asked.at(-1)?.get('f_machine')).toBe('4,__blank__');
    expect(asked.at(-1)?.get('page')).toBe('1');
  });

  test('TC-OP-06 handles 401 unauthorized gracefully', async ({ authedPage: page }) => {
    await page.route('**/api/operators*', r =>
      r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ message: 'Unauthorized' }) })
    );
    await page.goto('/operators');
    // Page should still render (interceptor may redirect, or show empty state)
    await expect(page.getByText('John Doe')).toHaveCount(0, { timeout: 10_000 });
  });
});
