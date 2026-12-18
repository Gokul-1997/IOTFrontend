import { test, expect, seedAuth } from './fixtures/auth';
import type { Page } from '@playwright/test';

async function report(page: Page, canResolve: boolean) {
  await seedAuth(page, { user_type: 'company_user', roles: ['TECHNICIAN'],
    permissions: ['page:analytics-alarms:view', ...(canResolve ? ['page:alarms:resolve'] : [])] });
  const writes: unknown[] = [];
  const alarm = { id: '87', machine_serial_no: 'VMC-2', alarm_code: 'EX100', alarm_type: 'ATC blocked',
    severity: 'CRITICAL', started_at: new Date().toISOString(), is_resolved: false, is_open: true };
  await page.route('**/api/**', route => route.fulfill({ json: { status: 'success', data: [] } }));
  await page.route('**/api/dashboard/alarms?*', route => route.fulfill({
    json: { status: 'success', data: { kpis: { total: 2, open: 1 }, alarms: { total: 2, data: [
      alarm, { ...alarm, id: '88', machine_serial_no: 'VMC-3', is_open: false, is_resolved: true }
    ] } } }
  }));
  await page.route('**/api/alarms/87/resolve', route => {
    writes.push({ method: route.request().method(), body: route.request().postDataJSON() });
    if (writes.length === 1) return route.fulfill({ status: 409, json: { message: 'Please retry' } });
    alarm.is_resolved = true;
    return route.fulfill({ json: { success: true, data: alarm } });
  });
  await page.goto('/alarm-report?view=details');
  const table = page.locator('#alDetails table');
  await expect(table.getByText('VMC-2')).toBeVisible();
  return { writes, table };
}

test('Alarms Details resolves once with a note, preserving the controller state and retrying an error', async ({ page }) => {
  const { writes, table } = await report(page, true);
  await expect(table.getByRole('button', { name: 'Resolve' })).toHaveCount(1);
  await table.getByRole('button', { name: 'Resolve' }).click();
  const dialog = page.getByRole('dialog', { name: 'Resolve alarm' });
  await expect(dialog).toContainText('VMC-2 · EX100');
  const note = dialog.getByLabel(/What was done/);
  await note.fill('Cleared the magazine');
  await dialog.getByRole('button', { name: 'Mark resolved' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Please retry');
  await expect(note).toHaveValue('Cleared the magazine');
  await dialog.getByRole('button', { name: 'Mark resolved' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(table.getByText('Resolved', { exact: true })).toHaveCount(2);
  await expect(table.getByRole('row', { name: /VMC-2/ })).toContainText('Open');
  await expect(table.getByRole('button', { name: 'Resolve' })).toHaveCount(0);
  expect(writes).toEqual(Array(2).fill({ method: 'PATCH', body: { resolution_note: 'Cleared the magazine' } }));
});

test('Alarms Details keeps the report read-only without the Resolve grant', async ({ page }) => {
  const { writes, table } = await report(page, false);
  await expect(table.getByText('Unresolved', { exact: true })).toBeVisible();
  await expect(table.getByRole('button', { name: 'Resolve' })).toHaveCount(0);
  expect(writes).toHaveLength(0);
});
