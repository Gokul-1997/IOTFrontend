import { test, expect, seedAuth } from './fixtures/auth';
import type { Page } from '@playwright/test';

async function mock(page: Page) {
  const breakdown: URL[] = [];
  const rules: URL[] = [];
  const schedule: URL[] = [];
  const today = new Date().toISOString();
  await page.route('**/api/**', route => route.fulfill({ json: { status: 'success', success: true, data: [] } }));
  await page.route('**/api/charts/meta*', route => route.fulfill({ json: { success: true, data: {
    machines: [{ id: 1, machine_serial_no: 'CNC-01' }, { id: 2, machine_serial_no: 'CNC-02' }], shifts: []
  } } }));
  await page.route('**/api/dashboard/periodic?*', route => {
    schedule.push(new URL(route.request().url()));
    return route.fulfill({ json: { status: 'success', data: { kpis: { plans: 2 } } } });
  });
  await page.route('**/api/dashboard/preventive?*', route => {
    breakdown.push(new URL(route.request().url()));
    return route.fulfill({ json: { status: 'success', data: {
      kpis: { critical_alarms: 40, pm_open: 5, pm_completed: 20, rules: 1 },
      tickets: { data: [{ ticket_id: 'PM-2026-041', machine_serial_no: 'CNC-02', alarm_name: 'Spindle Overload',
        priority: 'HIGH', status: 'OPEN', age_hours: 6, created_at: today, due_date: today, is_overdue: true }],
        total: 1, page: 1, limit: 10, totalPages: 1 }
    } } });
  });
  await page.route('**/api/dashboard/preventive/thresholds*', route => {
    rules.push(new URL(route.request().url()));
    return route.fulfill({ json: { status: 'success', data: [
      { id: 1, alarm_type: 'SERVO OVERLOAD', threshold_count: 3, window_hours: 24, due_hours: 48, priority: 'HIGH', is_active: true }
    ] } });
  });
  return { breakdown, rules, schedule };
}

test('Schedule loads Breakdown on demand and retains machine, ticket and alarm-rule controls', async ({ authedPage: page }) => {
  const { breakdown, schedule, rules } = await mock(page);
  await page.goto('/periodic-maintenance');
  await expect(page.getByRole('heading', { name: 'Schedule Dashboard' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Charts', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => schedule.length).toBe(1);
  expect(breakdown).toHaveLength(0);
  await page.locator('#peMachine').selectOption({ label: 'CNC-02' });
  await page.getByRole('tab', { name: 'Breakdown', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'PM-2026-041' })).toBeVisible();
  expect(breakdown[0].searchParams.get('part')).toBe('kpis,table');
  expect(breakdown[0].searchParams.get('machine_id')).toBe('2');
  await expect(page.getByRole('heading', { name: 'Critical Alarm Trend' })).toHaveCount(0);
  expect(rules).toHaveLength(0);

  await page.getByRole('button', { name: 'Open tickets: 5' }).click();
  await expect.poll(() => breakdown.at(-1)?.searchParams.get('show')).toBe('open');
  await page.getByRole('button', { name: 'Alarm rules', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'SERVO OVERLOAD' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide alarm rules' }).click();
  await page.getByRole('button', { name: 'Alarm rules', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'SERVO OVERLOAD' })).toBeVisible();
  expect(rules).toHaveLength(1);

  const alarmLink = page.getByRole('link', { name: 'Critical alarms: 40' });
  const query = new URL(await alarmLink.getAttribute('href') ?? '', 'https://fixture.invalid').searchParams;
  expect([query.get('view'), query.get('show'), query.get('machine_id')]).toEqual(['details', 'critical', '2']);
  expect((Date.parse(query.get('to')!) - Date.parse(query.get('from')!)) / 86_400_000).toBe(6);
});

test('legacy Breakdown link works for a Breakdown-only role and fits a phone', async ({ page }) => {
  await seedAuth(page, { user_type: 'company_user', roles: ['SUPERVISOR'], permissions: ['page:analytics-preventive:view'] });
  const { breakdown, schedule } = await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/preventive-maintenance?machine_id=2');
  await expect(page).toHaveURL(/\/periodic-maintenance\?view=breakdown&machine_id=2$/);
  await expect(page.getByRole('heading', { name: 'Breakdown summary' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Alarm rules', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Generate breakdown tickets' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Charts', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /^Critical alarms:/ })).toHaveCount(0);
  expect(breakdown[0].searchParams.get('machine_id')).toBe('2');
  expect(schedule).toHaveLength(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('Schedule editing is independent of manual ticket generation and general Maintenance', async ({ page }) => {
  await seedAuth(page, { user_type: 'company_user', roles: ['SCHEDULE EDITOR'],
    permissions: ['page:analytics-periodic:view', 'page:analytics-periodic:edit'] });
  await mock(page);
  await page.goto('/periodic-maintenance');
  await expect(page.getByRole('button', { name: 'Create Ticket', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Maintenance Details' }).click();
  await expect(page.getByRole('heading', { name: 'Schedule Tickets' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate due tickets' })).toHaveCount(0);
});
