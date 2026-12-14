import { test, expect, seedAuth } from './fixtures/auth';

// Contract checks for the new workspace. All HTTP and sockets stay on fixtures.
const routes = [
  '/dashboard', '/factory', '/maintenance-dashboard', '/preventive-maintenance',
  '/periodic-maintenance', '/alarm-report', '/downtime-analysis', '/operator-performance',
  '/oee-dashboard', '/energy-dashboard', '/energy-tariff', '/maintenance-report',
  '/machines', '/component', '/job', '/programs', '/shifts', '/operators', '/plants', '/lines',
  '/machine-shifts', '/assignments', '/assignments/operator-shift', '/reports', '/charts',
  '/quality', '/alarms', '/downtime', '/maintenance', '/profile', '/settings', '/notifications',
  '/admin/users', '/admin/roles'
];

for (const width of [1440, 1024, 390]) {
  test(`all company workspaces fit ${width}px with working navigation`, async ({ authedPage: page }, info) => {
    test.setTimeout(150_000);
    await seedAuth(page, { roles: ['COMPANY_ADMIN'], user_type: 'COMPANY_ADMIN' });
    await page.setViewportSize({ width, height: 960 });
    await page.route('**/api/**', r => r.fulfill({ json: {
      success: true, status: 'success', data: [], count: 0,
      pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
      meta: { total: 0, page: 1, limit: 20, totalPages: 1 }
    } }));
    // Model an unavailable analytics service with its real HTTP failure contract.
    // Data-rich analytics are separately exercised with full fixtures.
    await page.route('**/api/dashboard/**', r => r.fulfill({ status: 503, json: { message: 'Service unavailable' } }));
    await page.route(/\/api\/(users|roles)(\/|\?|$)/, r => r.fulfill({ json: [] }));
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    for (const path of routes) {
      await page.goto(path);
      await expect(page.locator('main h1').first(), path).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), { message: `${path} must scroll wide data inside its panel` }).toBeLessThanOrEqual(1);
      expect(errors, `${path} must render without an uncaught error`).toEqual([]);
    }
    await page.goto('/settings');
    await page.screenshot({ path: info.outputPath(`workspace-${width}.png`), fullPage: true });
  });
}

test('new sign-in supports desktop and phone without losing validation', async ({ page }, info) => {
  await page.route('**/api/**', r => r.fulfill({ status: 401, json: { message: 'Invalid email or password.' } }));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 960 });
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in to workspace' }).click();
    await expect(page.getByText('Email is required.')).toBeVisible();
    await expect(page.getByText('Password is required.')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await page.screenshot({ path: info.outputPath(`sign-in-${width}.png`), fullPage: true });
  }
});
