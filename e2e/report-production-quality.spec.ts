import { test, expect, seedAuth } from './fixtures/auth';
import type { Page } from '@playwright/test';

const machine = { id: 2, machine_serial_no: 'CNC-02' };
const shift = { id: 10, shift_name: 'Night Shift', shift_code: 'N1' };
const operator = { id: 4, name: 'Fixture Operator' };
const defect = { machine: 'CNC-02', shift: 'Night Shift', operator: operator.name, part_name: 'Valve body',
  operation_number: 'OP20', rejections: 3, reworks: 2 };

async function mock(page: Page) {
  const requests: URL[] = [];
  await page.route('**/api/**', route => route.fulfill({ json: { success: true, status: 'success', data: [] } }));
  await page.route('**/api/reports/**', route => {
    const url = new URL(route.request().url());
    requests.push(url);
    const name = url.pathname.split('/').at(-1);
    if (name === 'quality' && url.searchParams.get('format') === 'pdf') {
      return route.fulfill({ contentType: 'application/pdf', headers: { 'Content-Disposition': 'attachment; filename="quality.pdf"' }, body: '%PDF-fixture' });
    }
    const rows = [{ ...defect, date: '2026-12-10', recorded_by: 'quality-reviewer',
      rejection_reason: 'Diameter out of tolerance', rework_reason: 'Deburr' }];
    const data = name === 'machines' ? [machine] : name === 'shifts' ? [shift] : name === 'operators' ? [operator] :
      { rows, summary: { rejections: 3, reworks: 2 } };
    return route.fulfill({ json: { success: true, status: 'success', data } });
  });
  return requests;
}

test('Production shows stored job fields and the shift defect quantities', async ({ authedPage: page }) => {
  await mock(page);
  await page.goto('/reports?tab=production');
  for (const column of ['Part Name', 'Operation No.', 'Operator Name', 'Shift Rejections', 'Shift Reworks']) {
    await expect(page.getByRole('columnheader', { name: column, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('row', { name: /CNC-02.*Valve body.*OP20/ })).toContainText(operator.name);
});

test('the Quality entry page has no Quality Report button; the report opens from Reports in the menu', async ({ page }) => {
  await seedAuth(page, { user_type: 'company_user', roles: ['SUPERVISOR'],
    permissions: ['page:quality:view', 'page:quality-report:view'] });
  await mock(page);
  await page.route('**/api/master/machines*', route => route.fulfill({ json: { success: true, data: [machine] } }));
  await page.route('**/api/master/shifts*', route => route.fulfill({ json: { success: true, data: [shift] } }));
  await page.setViewportSize({ width: 1500, height: 950 });
  await page.goto('/quality');
  // The button stood in the title bar beside this heading, drawn with it; the user
  // had it taken off (11 Dec 2026). The report stays one menu step away.
  await expect(page.getByRole('heading', { name: 'Quality', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /Quality Report/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Quality Report/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  await page.getByRole('link', { name: 'Reports', exact: true }).click();
  await expect(page).toHaveURL(/\/reports$/);
  const tabs = page.getByRole('tablist', { name: 'Report type' }).getByRole('tab');
  await expect(tabs).toHaveCount(1);
  await expect(tabs.first()).toContainText('Quality');
  const row = page.getByRole('row', { name: /Diameter out of tolerance/ });
  for (const value of ['CNC-02', operator.name, 'quality-reviewer', 'Valve body', 'OP20', 'Deburr']) {
    await expect(row).toContainText(value);
  }
  await expect(page.getByRole('button', { name: /Export PDF/ })).toHaveCount(0);
});

test('a report-only user lands on Quality Report and cannot open the entry page', async ({ page }) => {
  const view = 'page:quality-report:view';
  await seedAuth(page, { user_type: 'company_user', roles: ['REPORT VIEWER'], permissions: [view], company_permissions: [view] });
  const requests = await mock(page);
  await page.setViewportSize({ width: 1500, height: 950 });
  await page.goto('/');
  await expect(page).toHaveURL(/\/reports$/);
  const tabs = page.getByRole('tablist', { name: 'Report type' }).getByRole('tab');
  await expect(tabs).toHaveCount(1);
  await expect(tabs.first()).toContainText('Quality');
  await expect(page.getByRole('cell', { name: 'Fixture Operator', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Export PDF/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Analytics', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Reports', exact: true })).toBeVisible();
  expect(requests.some(url => url.pathname.endsWith('/production-data'))).toBe(false);
  await page.goto('/quality');
  await expect(page).toHaveURL(/\/no-access$/);
});

test('a Shift OEE user opens its own tab and general report export gives no download', async ({ page }) => {
  const grants = ['page:shift-oee-report:view', 'page:reports:export'];
  await seedAuth(page, { user_type: 'company_user', roles: ['SHIFT REPORT VIEWER'], permissions: grants, company_permissions: grants });
  const requests = await mock(page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/reports$/);
  const tabs = page.getByRole('tablist', { name: 'Report type' }).getByRole('tab');
  await expect(tabs).toHaveCount(1);
  await expect(tabs.first()).toContainText('Shift OEE');
  await expect.poll(() => requests.some(url => url.pathname.endsWith('/shift-oee-data'))).toBe(true);
  expect(requests.some(url => url.pathname.endsWith('/production-data'))).toBe(false);
  await expect(page.getByRole('button', { name: /Export PDF/ })).toHaveCount(0);
});

test('independent Quality PDF export uses the selected machine, shift, and report fields', async ({ page }) => {
  const grants = ['page:quality-report:view', 'page:quality-report:export'];
  await seedAuth(page, { user_type: 'company_user', roles: ['REPORT EXPORTER'], permissions: grants, company_permissions: grants });
  const requests = await mock(page);
  await page.goto('/reports?tab=quality&machine_id=2&shift_id=10');
  await expect(page.getByRole('cell', { name: 'Deburr', exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PDF: Quality', exact: true }).click();
  await download;
  const query = requests.find(url => url.pathname.endsWith('/quality') && url.searchParams.get('format') === 'pdf')!.searchParams;
  expect([query.get('machine_id'), query.get('shift_id')]).toEqual(['2', '10']);
  expect(query.get('columns')).toContain('rejection_reason');
});
