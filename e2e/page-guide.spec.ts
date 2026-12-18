import { expect, test, localFixtureOrigin } from './fixtures/auth';

test('guided steps respect the current dashboard and close without changing data', async ({ authedPage: page }) => {
  const origin = localFixtureOrigin();
  const writes: string[] = [];
  await page.route('**/*', async r => {
    const url = new URL(r.request().url());
    if (url.pathname.startsWith('/api/')) {
      if (r.request().method() !== 'GET') writes.push(url.pathname);
      return r.fulfill({ json: { success: true, data: [], summary: {}, machines: [], count: 0, status: 'success' } });
    }
    return url.origin === origin ? r.continue() : r.abort();
  });
  await page.goto('/dashboard');
  const info = page.getByRole('button', { name: 'Info and walkthrough' });
  await expect(page.getByRole('button', { name: /Idle/i }).first()).toBeVisible();
  for (const width of [320, 390, 1280, 1366, 1440, 1600, 1920]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(info).toBeInViewport();
    const fits = await page.locator('.header_inner').evaluate(header => {
      const brand = header.querySelector('.app-brand')!.getBoundingClientRect();
      const controls = header.querySelector('app-page-guide')!.getBoundingClientRect();
      const items = [...header.querySelectorAll('.nav-btn')].map(b => b.getBoundingClientRect()).filter(r => r.width);
      return brand.right <= controls.left && items.every(r => r.left >= brand.right && r.right <= controls.left)
        && header.scrollWidth <= header.clientWidth + 1;
    });
    expect(fits, 'Header width ' + width).toBe(true);
  }
  await info.click();
  const guide = page.getByRole('dialog', { name: /Live Dashboard|MEXA/i });
  await expect(guide).toContainText('no recent reading');
  await guide.getByRole('button', { name: 'Next' }).click();
  const controls = page.getByRole('dialog', { name: 'Page controls' });
  await expect(controls).toContainText('Filter to this machine state');
  await controls.getByRole('button', { name: 'Back' }).click();
  await expect(guide).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(guide).toHaveCount(0);
  await expect(info).toBeFocused();
  expect(writes).toEqual([]);
});

test('sign-in help describes recovery and completes on a small screen', async ({ page }) => {
  const origin = localFixtureOrigin();
  await page.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await page.setViewportSize({ width: 360, height: 650 });
  await page.goto('/login');
  await page.getByRole('button', { name: 'Info and walkthrough' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('recovery link');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog).toContainText('Show password');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog).toContainText('Get the desktop app');
  await expect(dialog).toContainText('continue in this browser');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
});
