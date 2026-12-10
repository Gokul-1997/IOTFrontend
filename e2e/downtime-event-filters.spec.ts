import { test, expect } from './fixtures/auth';

test('downtime filters combine, reset paging and clear from an empty result on a phone', async ({ authedPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/**', route => route.fulfill({ json: { success: true, data: [] } }));
  await page.route('**/api/master/machines', route => route.fulfill({ json: { data: [
    { id: 8, machine_serial_no: 'VMC-8' }, { id: 9, machine_serial_no: 'VMC-9' }
  ] } }));
  await page.route('**/api/master/shifts', route => route.fulfill({ json: { data: [
    { id: 2, shift_name: 'Morning Shift' }, { id: 3, shift_code: 'NIGHT' }
  ] } }));

  const requests: URLSearchParams[] = [];
  await page.route('**/api/downtime/events?*', route => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    const id = params.get('machine_id');
    const shift = params.get('shift_id');
    const p = Number(params.get('page'));
    const data = shift === '3' ? [] : [{
      machine_serial_no: id ? 'VMC-' + id : 'VMC-8',
      reason_name: shift ? 'Loading' : 'Cleaning',
      category: 'UNPLANNED',
      started_at: '2026-12-09T03:00:00Z',
      duration_seconds: 15
    }];
    return route.fulfill({ json: { data, pagination: { page: p, total: data.length ? 21 : 0, totalPages: data.length ? 2 : 0 } } });
  });

  await page.goto('/downtime');
  const filters = page.getByRole('group', { name: 'Downtime event filters' });
  const machine = filters.getByLabel('Machine', { exact: true });
  const shift = filters.getByLabel('Shift', { exact: true });
  const table = page.getByRole('region', { name: 'Downtime events' });
  await expect(table.getByText('Cleaning')).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page');

  await machine.selectOption({ label: 'VMC-9' });
  await expect(table.getByText('VMC-9', { exact: true })).toBeVisible();
  expect(requests.at(-1)?.get('page')).toBe('1');
  await shift.selectOption({ label: 'Morning Shift' });
  await expect(table.getByText('Loading', { exact: true })).toBeVisible();
  expect(requests.at(-1)?.get('machine_id')).toBe('9');
  expect(requests.at(-1)?.get('shift_id')).toBe('2');

  await shift.selectOption({ label: 'NIGHT' });
  await expect(table.getByText('No events match these filters')).toBeVisible();
  await table.getByRole('button', { name: 'Clear filters' }).click();
  await expect(table.getByText('Cleaning')).toBeVisible();
  expect(requests.at(-1)?.has('machine_id')).toBe(false);
  expect(requests.at(-1)?.has('shift_id')).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
