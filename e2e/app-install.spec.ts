import type { Page } from '@playwright/test';
import { expect, test, localFixtureOrigin } from './fixtures/auth';

const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36';
const desktop = 'Get the desktop app';
const manifest = {
  file: 'STM MEXA Setup 1.0.1 x64.exe', channel: 'test',
  version: '1.0.1', bytes: 12, sha256: 'a'.repeat(64),
};

async function isolate(page: Page, ua = windows, valid = true) {
  const origin = localFixtureOrigin();
  const requests: string[] = [];
  await page.addInitScript(value => Object.defineProperty(navigator, 'userAgent', { value }), ua);
  await page.route('**/*', r => {
    const url = new URL(r.request().url());
    if (url.pathname.startsWith('/api/')) {
      return r.fulfill({json: { success: true, data: [], summary: {}, machines: [], count: 0, status: 'success' }});
    }
    if (url.origin !== origin) return r.abort();
    if (url.pathname.startsWith('/downloads/')) {
      const verb = r.request().method();
      requests.push(verb + ' ' + decodeURIComponent(url.pathname));
      if (url.pathname.endsWith('windows.json')) return r.fulfill({ json: manifest });
      if (verb === 'HEAD') return r.fulfill({
        headers: { 'Content-Length':'12', 'Content-Type': valid ? 'application/octet-stream' : 'text/html' }
      });
      return r.fulfill({ contentType: 'application/octet-stream', body: 'test fixture' });
    }
    return r.continue();
  });
  return requests;
}

test('web login by default, download only on demand, continue without losing input', async ({ page }) => {
  const requests = await isolate(page);
  await page.goto('/login');
  const email = page.getByLabel('Email', { exact:true });
  await expect(page).toHaveTitle('STM MEXA');
  await email.fill('test@example.com');
  expect(requests).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const launch = page.getByRole('button', { name: desktop });
  await launch.click();
  const link = page.getByRole('link', { name: /Download for Windows/ });
  await expect(link).toBeVisible();
  expect(requests).toEqual(['GET /downloads/windows.json', 'HEAD /downloads/' + manifest.file]);
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  expect(download.suggestedFilename()).toBe(manifest.file);
  await page.getByRole('button', { name: 'Continue in browser' }).click();
  await expect(email).toHaveValue('test@example.com');
  await expect(launch).toBeFocused();
  await expect(page).toHaveURL(/\/login$/);
});

test('Angular fallback never becomes a Windows installer', async ({ page }) => {
  const requests = await isolate(page, windows, false);
  await page.goto('/login');
  await page.getByRole('button', { name:desktop }).click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(page.getByRole('link', { name: /Download for Windows/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a cancelled install remains optional, an installed app hides the offer', async ({ page }) => {
  await isolate(page);
  await page.goto('/login');
  const launch = page.getByRole('button', { name: desktop });
  await expect(launch).toBeVisible();
  await page.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => { document.body.dataset['prompted'] = 'yes'; },
      userChoice: Promise.resolve({outcome: 'dismissed'}),
    });
    window.dispatchEvent(event);
  });
  await launch.click();
  expect(await page.locator('body').getAttribute('data-prompted')).toBeNull();
  await page.getByRole('button', { name:'Install MEXA' }).click();
  await expect(page.getByRole('status')).toContainText('Installation cancelled');
  await expect(page.getByRole('button', { name:'Install MEXA' })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(page.getByRole('status')).toContainText('MEXA is installed');
  await page.keyboard.press('Escape');
  await expect(launch).toHaveCount(0);
});

test('account menu opens options without leaving the dashboard', async ({ authedPage: page }) => {
  await isolate(page);
  await page.setViewportSize({ width:1440, height:900 });
  await page.goto('/dashboard');
  const account = page.getByRole('button', { name:/Account menu/i });
  await account.click();
  await page.getByRole('button', { name:desktop }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(account).toBeFocused();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.setViewportSize({ width:1024, height:720 });
  await page.getByRole('button', { name:'Open menu' }).click();
  await page.getByRole('button', { name:desktop }).click();
  await page.getByRole('button', { name:'Continue in browser' }).click();
  await expect(page.getByRole('button', { name:'Open menu' })).toBeFocused();
});

test('mobile home screen instructions fit without Windows downloads', async ({ page }) => {
  const requests = await isolate(page, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1');
  await page.setViewportSize({ width:320, height:568 });
  await page.goto('/login');
  await page.getByRole('button', { name:'Add to Home Screen' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Safari');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(requests).toEqual([]);
});

test('no install prompt inside the existing desktop client', async ({ page }) => {
  await isolate(page, windows + ' Electron/43.8.3');
  await page.goto('/login');
  await expect(page.getByLabel('Email', {exact:true})).toBeVisible();
  await expect(page.getByRole('button', {name:desktop})).toHaveCount(0);
});
