import { Page } from '@playwright/test';
import { test, expect, seedAuth } from './fixtures/auth';

/*
 * 10 Dec 2026, the user: "Settings page also look better, very professional
 * feel". Settings is built like My Profile: each section a card with its
 * head (title, and its reach as a chip), and every setting one row (icon
 * tile, what it is and does, its switch or link) on one grid. What happens to
 * a row is said under its words: saved, saving, failed, a change waiting for
 * its Save.
 */

async function mock(page: Page, o: { receive?: boolean; preferenceFails?: boolean; companyFails?: boolean } = {}) {
  const state = { enabled: false, version: 1, receive: o.receive ?? true };
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.route('**/api/**', route => route.fulfill({ json: { success: true, status: 'success', data: [] } }));
  await page.route('**/api/notifications/unread-count', route => route.fulfill({ json: { success: true, count: 0 } }));
  await page.route('**/api/notifications/preferences', route => {
    if (o.preferenceFails) return route.fulfill({ status: 503, json: { success: false, message: 'Could not load your alarm notification preference.' } });
    if (route.request().method() === 'PUT') state.receive = route.request().postDataJSON().notify_alarm;
    return route.fulfill({ json: { success: true, data: { notify_alarm: state.receive } } });
  });
  await page.route('**/api/alarms/notification-policy', route => {
    if (o.companyFails) return route.fulfill({ status: 503, json: { success: false, message: 'Company setting unavailable.' } });
    if (route.request().method() === 'PUT') { state.enabled = route.request().postDataJSON().enabled; state.version++; }
    return route.fulfill({ json: { success: true, data: { enabled: state.enabled, version: state.version, counts: { machines: 12 } } } });
  });
}

async function openAsAdmin(page: Page, theme: 'light' | 'dark', width: number, o: Parameters<typeof mock>[1] = {}) {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await mock(page, o);
  await page.addInitScript((t: string) => localStorage.setItem('theme', t), theme);
  await page.setViewportSize({ width, height: 1000 });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
}

const companySwitch = (page: Page) => page.getByRole('switch', { name: 'Company critical alarm alerts', exact: true });

/** Every icon name shown resolves in the self-hosted Material Icons font: a ligature that does is about 1em wide. */
async function unresolvedIcons(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    await (document as any).fonts.ready;
    const names = [...new Set([...document.querySelectorAll('app-settings .material-icons')].map(e => e.textContent!.trim()))];
    return names.filter(name => {
      const probe = document.createElement('span');
      probe.className = 'material-icons';
      probe.style.cssText = 'width:auto;overflow:visible;font-size:24px;position:absolute;visibility:hidden';
      probe.textContent = name;
      document.body.appendChild(probe);
      const wide = probe.getBoundingClientRect().width > 30;
      probe.remove();
      return wide;
    });
  });
}

test('every setting is one row on one grid: the words, the switches and the links line up from card to card', async ({ page }) => {
  await openAsAdmin(page, 'light', 1440);
  await expect(companySwitch(page)).toBeEnabled();

  for (const [name, chip] of [['Appearance', 'On this device'], ['Alarm notifications', 'Critical alarms only'], ['Administration', 'Company admin']]) {
    const card = page.getByRole('region', { name });
    await expect(card.getByRole('heading', { level: 2, name })).toBeVisible();
    await expect(card.locator('.set-chip')).toHaveText(new RegExp(`${chip}$`));   // after its icon
  }
  await expect(page.getByRole('group', { name: 'For the whole company' })).toContainText('Company critical alarm alerts');

  const lefts = await page.locator('app-settings .set-label').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
  expect(lefts).toHaveLength(5);                                   // dark mode, inbox, company, users, roles
  expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
  const rights = await page.locator('app-settings .set-row .mexa-switch, app-settings .set-chevron')
    .evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().right)));
  expect(rights).toHaveLength(5);
  expect(Math.max(...rights) - Math.min(...rights)).toBeLessThanOrEqual(1);

  await expect(page.locator('.set-foot').getByRole('link', { name: 'My Profile' })).toHaveAttribute('href', '/profile');
  expect(await unresolvedIcons(page)).toEqual([]);
});

test('a company change waits in its own bar under the row; saved says so with a tick', async ({ page }, info) => {
  await openAsAdmin(page, 'light', 1440, { receive: false });
  const card = page.getByRole('region', { name: 'Alarm notifications' });
  await companySwitch(page).click();

  const pending = card.locator('.set-pending');
  await expect(pending).toContainText('Change not saved');
  await expect(pending.getByRole('button', { name: 'Save company setting' })).toBeEnabled();
  await expect(card.locator('.set-note.is-info')).toHaveText(/Your inbox is off\. Turn on Receive alarm notifications to receive these alerts\.$/);
  // under the row's words, not under its tile
  const label = (await card.getByText('Company critical alarm alerts', { exact: true }).boundingBox())!;
  expect(Math.abs((await pending.boundingBox())!.x - label.x)).toBeLessThanOrEqual(1);
  expect(await unresolvedIcons(page)).toEqual([]);                 // edit_note, info, campaign …
  await card.screenshot({ path: info.outputPath('settings-alarms-pending.png'), animations: 'disabled' });

  await pending.getByRole('button', { name: 'Save company setting' }).click();
  await expect(card.locator('.set-status.is-ok')).toHaveText(/Critical alarm alerts enabled for all company machines\./);
  await expect(pending).toHaveCount(0);
});

test('a setting that cannot load says why under its row, with the way to try again', async ({ page }, info) => {
  await openAsAdmin(page, 'light', 1440, { preferenceFails: true, companyFails: true });
  const card = page.getByRole('region', { name: 'Alarm notifications' });
  await expect(card.locator('.set-alert')).toHaveCount(2);
  await expect(card.getByRole('alert')).toHaveCount(2);
  await expect(card.getByRole('button', { name: 'Retry preference' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Reload company setting' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Receive alarm notifications' })).toBeDisabled();
  await expect(companySwitch(page)).toBeDisabled();
  expect(await unresolvedIcons(page)).toEqual([]);                 // error_outline
  await card.screenshot({ path: info.outputPath('settings-alarms-failed.png'), animations: 'disabled' });
});

test('on a 360 px phone nothing runs off the screen: chips stay in their heads, the Save button takes the bar', async ({ page }, info) => {
  await openAsAdmin(page, 'dark', 360, { receive: false });
  await companySwitch(page).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const card of await page.locator('app-settings .set-card').all()) {
    const c = (await card.boundingBox())!;
    for (const el of await card.locator('.set-chip, .mexa-switch, .set-chevron').all()) {
      const b = (await el.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(c.x);
      expect(b.x + b.width).toBeLessThanOrEqual(c.x + c.width);
    }
  }
  const bar = (await page.locator('.set-pending').boundingBox())!;
  const save = (await page.getByRole('button', { name: 'Save company setting' }).boundingBox())!;
  expect(save.width).toBeGreaterThan(bar.width - 40);
  await page.screenshot({ path: info.outputPath('settings-phone-dark.png'), fullPage: true, animations: 'disabled' });
});

/* WCAG 1.4.3: every word on the page at 4.5:1 or more against what is behind it, in both themes. */
for (const theme of ['light', 'dark'] as const) {
  test(`chips, hints, notes and states are readable in ${theme} mode`, async ({ page }) => {
    await openAsAdmin(page, theme, 1440, { receive: false });
    await companySwitch(page).click();                               // the note and the waiting change show
    await expect(page.locator('.set-pending')).toBeVisible();
    const low = await page.evaluate(() => {
      const parse = (c: string) => {
        const p = (c.match(/rgba?\(([^)]+)\)/) || ['', '0 0 0 0'])[1].split(/[\s,/]+/).filter(Boolean).map(Number);
        return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
      };
      const over = (top: any, under: any) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a),
                                                b: top.b * top.a + under.b * (1 - top.a), a: 1 });
      const behind = (el: Element) => {
        const layers: any[] = [];
        for (let e: Element | null = el; e; e = e.parentElement) {
          const c = parse(getComputedStyle(e).backgroundColor);
          if (c.a > 0) { layers.push(c); if (c.a >= 1) break; }
        }
        return layers.reduceRight((under, top) => over(top, under), { r: 255, g: 255, b: 255, a: 1 });
      };
      const lum = (c: any) => [c.r, c.g, c.b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
        .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const out: string[] = [];
      for (const el of document.querySelectorAll('app-settings .set-head h2, app-settings .set-chip, app-settings .set-label, app-settings .set-hint, '
        + 'app-settings .set-overline, app-settings .set-note, app-settings .set-pending p, app-settings .set-status')) {
        const bg = behind(el);
        const fg = over(parse(getComputedStyle(el).color), bg);
        const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
        const ratio = (hi + 0.05) / (lo + 0.05);
        if (ratio < 4.5) out.push(`${el.className} "${el.textContent!.trim().slice(0, 30)}" ${ratio.toFixed(2)}`);
      }
      return out;
    });
    expect(low).toEqual([]);
  });
}
