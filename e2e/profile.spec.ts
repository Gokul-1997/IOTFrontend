import { test, expect, seedAuth } from './fixtures/auth';

/*
 * My Profile (7 Dec 2026, the user: "profile page more professional, high-level
 * industrial standard"): who you are at the top with the sign-in facts, the
 * details as a read-only record saying who manages them, sign-in and security,
 * and the company picture for the company's admin.
 */

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9kAAAAASUVORK5CYII=', 'base64');
const LOGO = '/api/files/companies/4/images/company/1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f.png';

const ADMIN = { id: 7, username: 'Gokul Raj', email: 'gokul.raj@ponni-eng.in', mobile: '9876543210', user_type: 'company_user',
  company_id: 4, plant_id: 2, plant_name: 'Hosur Plant 2', company_name: 'Ponni Engineering', company_logo_url: null,
  last_login_at: new Date().toISOString(), created_at: '2025-08-14T12:00:00.000Z' };
const OPERATOR = { ...ADMIN, id: 9, username: 'Murugan S', email: 'murugan@ponni-eng.in', mobile: null, plant_id: null, plant_name: null };
const SNT = { id: 1, username: 'S&T Admin', email: 'admin@stmcnc.com', mobile: null, user_type: 'snt_super', company_id: null,
  plant_id: null, plant_name: null, company_name: null, company_logo_url: null, last_login_at: new Date().toISOString(), created_at: '2025-01-02T12:00:00.000Z' };

async function stub(page: any, me: object | (() => any)) {
  await page.route('**/socket.io/**', (r: any) => r.abort());
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/files/companies/4/images/**', (r: any) => r.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route('**/api/auth/me', (r: any) => typeof me === 'function' ? me()(r) : r.fulfill(json({ success: true, data: me })));
}

const hero = (page: any, name: string) => page.getByRole('region', { name });
const details = (page: any) => page.getByRole('region', { name: 'Account details' });
const row = (page: any, label: string) => details(page).locator('.pf-row').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('dd');

test.describe('My Profile', () => {
  test('a company admin: who, the sign-in facts, the record, the password and the company picture', async ({ authedPage: page }) => {
    await stub(page, ADMIN);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');

    const who = hero(page, 'Gokul Raj');
    await expect(who.getByRole('heading', { name: 'Gokul Raj' })).toBeVisible();
    await expect(who.locator('.pf-avatar')).toHaveText('GR');
    await expect(who.locator('.pf-role')).toHaveText(/Company Admin$/);          // after its icon
    await expect(who.getByRole('list', { name: 'Company and plant' })).toContainText('Ponni Engineering');
    await expect(who.getByRole('list', { name: 'Company and plant' })).toContainText('Hosur Plant 2');
    await expect(who.locator('.pf-facts')).toContainText(/Last sign-in\s*Today, \d{1,2}:\d{2} (AM|PM)/);
    await expect(who.locator('.pf-facts')).toContainText(/Account created\s*14 Aug 2025/);

    await expect(row(page, 'Username')).toHaveText('Gokul Raj');
    await expect(row(page, 'Email')).toHaveText(/gokul\.raj@ponni-eng\.in\s*Used to sign in/);
    await expect(row(page, 'Mobile')).toHaveText('9876543210');
    await expect(row(page, 'Role')).toHaveText('Company Admin');
    await expect(row(page, 'Company')).toHaveText('Ponni Engineering');
    await expect(row(page, 'Plant')).toHaveText('Hosur Plant 2');
    await expect(details(page)).toContainText('S&T manages company admin accounts. Ask S&T to change your username or email.');

    const security = page.getByRole('region', { name: 'Sign-in & security' });
    await expect(security.getByRole('button', { name: 'Change password' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Company picture' })).toContainText('saved at up to 512 × 512 px');
    // the top bar names the role the same way
    await expect(page.locator('#account-user-role')).toHaveText('Company Admin');
  });

  test('anyone else in a company: "All plants", no empty Mobile row, the company admin manages it, no picture card', async ({ page }) => {
    await seedAuth(page, { roles: ['OPERATOR'], user_type: 'company_user', permissions: ['page:dashboard:view'] });
    await stub(page, { ...OPERATOR, last_login_at: null });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');

    const who = hero(page, 'Murugan S');
    await expect(who.locator('.pf-role')).toHaveText(/Operator$/);
    await expect(who.locator('.pf-facts')).toContainText(/Last sign-in\s*Not recorded/);
    await expect(row(page, 'Plant')).toHaveText('All plants');
    await expect(row(page, 'Role')).toHaveText('Operator');
    await expect(details(page).locator('dt', { hasText: 'Mobile' })).toHaveCount(0);    // no one can add one in the app
    await expect(details(page)).toContainText('Your company admin manages these details. Ask them to change your username, email or role.');
    await expect(page.getByRole('region', { name: 'Company picture' })).toHaveCount(0);
    await expect(page.locator('#account-user-role')).toHaveText('Operator');           // was "OPERATOR"
  });

  test('S&T: no company or plant, and the details cannot be changed in the app', async ({ sntSuperPage: page }) => {
    await stub(page, SNT);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');

    const who = hero(page, 'S&T Admin');
    await expect(who.locator('.pf-role')).toHaveText(/S&T Super Admin$/);
    await expect(who.getByRole('list', { name: 'Company and plant' })).toHaveCount(0);
    await expect(details(page).locator('dt')).toHaveText(['Username', 'Email', 'Role']);
    await expect(details(page)).toContainText('These details cannot be changed in the app.');
    await expect(page.getByRole('region', { name: 'Company picture' })).toHaveCount(0);
  });

  test('the company picture is the avatar, as in the top bar', async ({ authedPage: page }) => {
    await stub(page, { ...ADMIN, company_logo_url: LOGO });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');
    await expect(hero(page, 'Gokul Raj').locator('.pf-avatar.has-picture img')).toHaveAttribute('src', /^blob:/);
    await expect(page.getByRole('region', { name: 'Company picture' }).getByRole('button', { name: 'Remove' })).toBeVisible();
  });

  test('while it loads the page shows its own shape; a failed load says so and Try again loads it', async ({ authedPage: page }) => {
    const held: { answer?: () => void } = {};
    let calls = 0;
    await stub(page, () => (r: any) => {
      calls++;
      if (calls === 1) { held.answer = () => r.fulfill(json({ success: false, message: 'The server could not read your account just now.' }, 500)); return; }
      return r.fulfill(json({ success: true, data: ADMIN }));
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');

    const loading = page.getByRole('status', { name: 'Loading your profile' });
    await expect(loading).toBeVisible();
    await expect(loading.locator('.mexa-skel').first()).toBeVisible();
    await expect(loading).not.toContainText(/\d/);                     // no figures before there are any
    held.answer!();

    await expect(page.getByRole('alert')).toContainText('Your profile could not be loaded');
    await expect(page.getByRole('alert')).toContainText('The server could not read your account just now.');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(hero(page, 'Gokul Raj')).toBeVisible();
    expect(calls).toBe(2);
  });

  test('change password: problems by their field, the checks follow the typing, Show reveals one field, a wrong current password is marked on it', async ({ authedPage: page }) => {
    await stub(page, ADMIN);
    const sent: any[] = [];
    const held: { release?: () => void } = {};
    await page.route('**/api/auth/change-password', async (r: any) => {
      sent.push(r.request().postDataJSON());
      if (sent.length === 1) return r.fulfill(json({ success: false, message: 'Current password is incorrect' }, 400));
      await new Promise<void>(done => { held.release = done; });
      return r.fulfill(json({ success: true, message: 'Password changed' }));
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');
    await page.getByRole('region', { name: 'Sign-in & security' }).getByRole('button', { name: 'Change password' }).click();

    const pw = page.getByRole('dialog', { name: 'Change password' });
    const current = pw.getByLabel('Current password');
    const fresh = pw.getByLabel(/^New password/);
    const again = pw.getByLabel('Confirm new password');
    await expect(current).toBeFocused();
    // a password manager can tell which account the new password is for
    await expect(pw.locator('input[autocomplete="username"]')).toHaveValue('gokul.raj@ponni-eng.in');
    await expect(pw.locator('input[autocomplete="username"]')).toBeHidden();

    // nothing filled in: each field says what it needs, and focus goes to the first
    await pw.getByRole('button', { name: 'Change password' }).click();
    await expect(pw.getByRole('alert')).toHaveText(['Enter your current password.', 'Enter a new password.', 'Enter the new password again.']);
    await expect(current).toBeFocused();
    await expect(current).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toHaveLength(0);

    await current.fill('Old-pass-1');
    await expect(current).not.toHaveAttribute('aria-invalid', 'true');
    await fresh.fill('short');
    // the password rules (16 Dec 2026): what is still missing, and the four levels
    await expect(pw.getByText('New password needs at least 8 characters, an uppercase letter (A-Z), a number (0-9) and a special character (such as ! @ # $ %).')).toBeVisible();
    await expect(pw.locator('app-password-strength .pws-level')).toHaveText('Strength: Weak');
    await expect(pw.locator('app-password-strength li.is-met')).toHaveCount(2);   // a lowercase letter; not the current one
    await fresh.fill('Old-pass-1');
    await expect(pw.getByText('Choose a password different from your current one.')).toBeVisible();
    await fresh.fill('Spindle#2026');
    await expect(pw.locator('app-password-strength .pws-level')).toHaveText('Strength: Strong');
    await expect(pw.locator('app-password-strength li.is-met')).toHaveCount(6);   // the five rules, and not the current one

    // Show reveals that one field only
    const show = pw.getByRole('button', { name: 'Show password' });
    await show.nth(1).click();
    await expect(fresh).toHaveAttribute('type', 'text');
    await expect(show.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(current).toHaveAttribute('type', 'password');
    await show.nth(1).click();
    await expect(fresh).toHaveAttribute('type', 'password');

    await again.fill('Spindle#2025');
    await expect(pw.getByText('The two new passwords do not match.')).toBeVisible();
    await again.fill('Spindle#2026');
    await expect(pw.getByRole('alert')).toHaveCount(0);

    // the server: the current password is wrong — said on that field; the session stays
    await pw.getByRole('button', { name: 'Change password' }).click();
    await expect(pw.getByRole('alert')).toHaveText('Your current password is not correct. Check it and try again.');
    await expect(current).toBeFocused();
    await expect(page).toHaveURL(/\/profile$/);
    await current.fill('old-pass-2');
    await expect(pw.getByRole('alert')).toHaveCount(0);

    // saving: nothing closes the dialog until the answer comes
    await pw.getByRole('button', { name: 'Change password' }).click();
    await expect(pw.getByRole('button', { name: 'Changing…' })).toBeDisabled();
    await expect(pw.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await expect(pw.getByRole('button', { name: 'Close without saving' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(pw).toBeVisible();
    held.release!();
    await expect(pw).toHaveCount(0);
    await expect(page.getByText('Password changed. Use the new one the next time you sign in.')).toBeVisible();
    expect(sent).toEqual([
      { current_password: 'Old-pass-1', new_password: 'Spindle#2026' },
      { current_password: 'old-pass-2', new_password: 'Spindle#2026' }
    ]);

    // opened again: empty, hidden, no old problems
    await page.getByRole('region', { name: 'Sign-in & security' }).getByRole('button', { name: 'Change password' }).click();
    await expect(pw.getByLabel('Current password')).toHaveValue('');
    await expect(pw.getByRole('alert')).toHaveCount(0);
    await expect(pw.locator('app-password-strength li.is-met')).toHaveCount(0);
  });

  test('it fits: no sideways scroll from phone to wide screen; on a phone the facts go under the name', async ({ authedPage: page }) => {
    await stub(page, { ...ADMIN, company_logo_url: LOGO });
    for (const width of [360, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/profile');
      await expect(hero(page, 'Gokul Raj')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${width}px`).toBeLessThanOrEqual(0);
      const name = await page.locator('.pf-name').boundingBox();
      const facts = await page.locator('.pf-facts').boundingBox();
      const avatar = await page.locator('.pf-avatar').boundingBox();
      expect(avatar!.y, `${width}px: the avatar beside the name`).toBeLessThan(name!.y + name!.height);
      if (width < 900) expect(facts!.y, `${width}px: facts under the name`).toBeGreaterThan(name!.y + name!.height);
      else expect(facts!.y, `${width}px: facts beside the name`).toBeLessThan(name!.y + name!.height);
      // two columns from 1024 px, one below
      const detailsBox = await details(page).boundingBox();
      const securityBox = await page.getByRole('region', { name: 'Sign-in & security' }).boundingBox();
      if (width >= 1024) expect(Math.abs(detailsBox!.y - securityBox!.y), `${width}px`).toBeLessThan(2);
      else expect(securityBox!.y, `${width}px`).toBeGreaterThan(detailsBox!.y + detailsBox!.height);
    }
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`every text on the page reads at 4.5 : 1 or better (${theme})`, async ({ authedPage: page }) => {
      await page.addInitScript((t: string) => localStorage.setItem('theme', t), theme);
      await stub(page, ADMIN);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/profile');
      await expect(hero(page, 'Gokul Raj')).toBeVisible();
      if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/);
      const worst = await page.evaluate(() => {
        const rgba = (s: string) => { const m = s.match(/[\d.]+/g)!.map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
        const over = (top: number[], under: number[]) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
        const lum = (c: number[]) => { const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
        const ground = (el: Element) => {
          const chain: number[][] = [];
          for (let e: Element | null = el; e; e = e.parentElement) {
            const c = rgba(getComputedStyle(e).backgroundColor);
            if (c[3] > 0) chain.push(c);
            if (c[3] === 1) break;
          }
          return chain.reverse().reduce((under, top) => over(top, under), [255, 255, 255, 1]);
        };
        const sel = '.pf-name, .pf-role, .pf-meta li, .pf-facts dt, .pf-facts dd, .pf-card-head h2, .pf-readonly, .pf-row dt, .pf-row dd, .pf-row dd small, .pf-note, .pf-setting-text h3, .pf-setting-text p';
        return [...document.querySelectorAll(sel)].map(el => {
          const fg = over(rgba(getComputedStyle(el).color), ground(el));
          const [a, b] = [lum(fg), lum(ground(el))].sort((x, y) => y - x);
          return { text: (el.textContent || '').trim().slice(0, 30), ratio: +((a + .05) / (b + .05)).toFixed(2) };
        }).sort((x, y) => x.ratio - y.ratio).slice(0, 3);
      });
      expect(worst[0].ratio, JSON.stringify(worst)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
