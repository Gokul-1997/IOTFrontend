import { test, expect, seedAuth, localFixtureOrigin } from './fixtures/auth';

test('a large fleet uses bounded pages, server totals and recovers a failed page request', async ({ page }) => {
  const localOrigin = localFixtureOrigin();
  await seedAuth(page, { roles: ['COMPANY_ADMIN'], plant_id: null });
  // No production traffic: all API requests are fixtures, all sockets are closed,
  // and every other nonlocal request is refused.
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { status: 'success', data: [], unread: 0 } });
    if (url.origin !== localOrigin) return route.abort();
    return route.continue();
  });
  const requests: URL[] = [];
  let failPageTwo = true;
  await page.route('**/api/dashboard?*', route => {
    const url = new URL(route.request().url()); requests.push(url);
    const current = Number(url.searchParams.get('page'));
    const size = Number(url.searchParams.get('per_page'));
    const offline = url.searchParams.get('status') === 'offline';
    const total = offline ? 1000 : 10000;
    const firstMachine = (current - 1) * size + (offline ? 9001 : 1);
    expect(url.searchParams.get('paged')).toBe('1');
    expect(size).toBe(6);
    if (current === 2 && failPageTwo) { failPageTwo = false; return route.fulfill({ status: 503, json: { message: 'temporary failure' } }); }
    return route.fulfill({ json: {
      status: 'success', shift: { shift_code: 'DAY', shiftElapsedMinutes: 60, plannedMinutes: 480 },
      summary: { total: 10000, running: 7000, idle: 2000, alarm: 50, offline: 1000 },
      pagination: { page: current, per_page: size, total, total_pages: Math.ceil(total / size) },
      machines: Array.from({ length: 6 }, (_, i) => ({
        machine_id: firstMachine + i, machine_serial_no: `CNC-${firstMachine + i}`,
        status: offline ? 'OFFLINE' : 'RUNNING', alarm: false, run_time: '01:00:00', idle_time: '00:00:00',
        run_minutes: 60, idle_minutes: 0, utilization: 40, target_qty: 100, achieved_qty: 40,
        operator_name: 'Operator', part_name: 'Part', received_at: offline ? null : Math.floor(Date.now() / 1000)
      }))
    } });
  });
  await page.goto('/dashboard');
  await expect(page.getByRole('button', { name: /Total : 10000/ })).toBeVisible();
  await expect(page.locator('.machine-grid > div')).toHaveCount(6);
  await page.getByRole('button', { name: /Pause page rotation/ }).click();
  await page.getByRole('button', { name: 'Next ›' }).click();
  await expect(page.getByRole('status')).toContainText('retrying automatically');
  await page.getByRole('button', { name: '2', exact: true }).click();
  await expect(page.getByText('CNC-7', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.locator('.machine-grid > div')).toHaveCount(6);
  await expect(page.getByText('CNC-1', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /Running : 7000/ }).click();
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('running');
  expect(requests.at(-1)?.searchParams.get('page')).toBe('1');

  const offlineFilter = page.getByRole('button', { name: /Offline : 1000/ });
  await offlineFilter.click();
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('offline');
  expect(requests.at(-1)?.searchParams.get('page')).toBe('1');
  await expect(offlineFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('CNC-9001', { exact: true })).toBeVisible();
  await expect(page.locator('.machine-grid > .gray-full')).toHaveCount(6);
  await expect(page.getByText('CNC-1', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/fleet-desktop.png', fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(offlineFilter).toBeVisible();
  await expect(page.locator('.machine-grid > div')).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/fleet-mobile.png', fullPage: true, animations: 'disabled' });
  await offlineFilter.click();
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('all');
  await expect(offlineFilter).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('CNC-1', { exact: true })).toBeVisible();
});
