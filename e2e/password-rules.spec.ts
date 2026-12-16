import { test, expect, seedAuth } from './fixtures/auth';
import type { Locator, Page } from '@playwright/test';

/*
 * The password rules (16 Dec 2026): 8+ characters with an uppercase letter, a
 * lowercase letter, a number and a special character, shown as four levels —
 * Weak, Fair, Good, Strong — under every new-password field. Only Strong is
 * sent. Every answer here is a local fixture: no real account is touched.
 */

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

const roles = [
  { id: 51, role_name: 'SETTER', is_system: false, company_id: 4, description: 'Setter', permissions: [] }
];
const setter = { id: 31, username: 'setter1', email: 'setter1@ponni-eng.in', company_id: 4, is_active: true,
  roles: [{ id: 51, role_name: 'SETTER' }] };

async function openUsers(page: Page, theme: 'light' | 'dark' = 'light') {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'], user_type: 'COMPANY_ADMIN', company_id: 4, company_permissions: [] });
  if (theme === 'dark') await page.addInitScript(() => localStorage.setItem('theme', 'dark'));
  const sent: { method: string; url: string; body: any }[] = [];
  await page.route('**/api/**', r => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/roles', r => r.fulfill(json(roles)));
  await page.route('**/api/users**', r => {
    const req = r.request();
    if (req.method() === 'GET') return r.fulfill(json([setter]));
    sent.push({ method: req.method(), url: req.url(), body: req.postDataJSON() });
    return r.fulfill(json({ id: 31 }));
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/admin/users');
  return sent;
}

const level = (dialog: Locator) => dialog.locator('app-password-strength .pws-level');
const ticked = (dialog: Locator) => dialog.locator('app-password-strength li.is-met');

test('Users → Create User: the meter climbs Weak → Strong, and a weak password is refused on the field', async ({ page }) => {
  const sent = await openUsers(page);
  await page.getByRole('button', { name: /create user/i }).click();
  const dialog = page.locator('.ui-dialog');
  const password = dialog.locator('#um-password');   // labelled "Password", with the required mark

  // before typing: the four levels and the five rules, nothing met
  await expect(level(dialog)).toHaveText('4 levels: Weak · Fair · Good · Strong');
  await expect(dialog.locator('app-password-strength li')).toHaveText([
    /At least 8 characters/, /An uppercase letter \(A–Z\)/, /A lowercase letter \(a–z\)/, /A number \(0–9\)/, /A special character/
  ]);
  await expect(password).toHaveAttribute('aria-describedby', 'um-password-rules');
  await expect(password).toHaveAttribute('autocomplete', 'new-password');

  for (const [typed, word, bars] of [
    ['setter', 'Weak', 1], ['setter12', 'Fair', 2], ['Setter12', 'Good', 3], ['Setter#12', 'Strong', 4]
  ] as const) {
    await password.fill(typed);
    await expect(level(dialog)).toHaveText(`Strength: ${word}`);
    await expect(dialog.locator('.pws-bar.is-on')).toHaveCount(bars);
  }

  await dialog.locator('#um-username').fill('setter2');
  await dialog.locator('#um-email').fill('setter2@ponni-eng.in');
  await dialog.locator('#createFormRole').selectOption({ label: 'SETTER' });

  // 8+ characters and a number, but no uppercase or special character: refused here, nothing sent
  await password.fill('setter12');
  await dialog.getByRole('button', { name: 'Create User' }).click();
  const problem = dialog.getByRole('alert');
  await expect(problem).toHaveText('Password needs an uppercase letter (A-Z) and a special character (such as ! @ # $ %).');
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(password).toHaveAttribute('aria-describedby', 'um-password-err um-password-rules');
  expect(sent).toHaveLength(0);

  // the message follows the typing, and goes once every rule is met
  await password.fill('Setter12');
  await expect(problem).toHaveText('Password needs a special character (such as ! @ # $ %).');
  await password.fill('Setter#12');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(ticked(dialog)).toHaveCount(5);
  await dialog.getByRole('button', { name: 'Create User' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ method: 'POST', body: { username: 'setter2', password: 'Setter#12', role_ids: [51] } });
});

test('Users → Edit: blank keeps the password; a typed one must be Strong before it is saved', async ({ page }) => {
  const sent = await openUsers(page);
  await page.getByRole('row', { name: /setter1/ }).getByRole('button', { name: 'Edit' }).click();
  const dialog = page.locator('.ui-dialog');
  const password = dialog.getByLabel(/New Password/);

  // nothing typed: no meter, and the save carries no password
  await expect(dialog.locator('app-password-strength')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(Object.keys(sent[0].body)).not.toContain('password');

  await page.getByRole('row', { name: /setter1/ }).getByRole('button', { name: 'Edit' }).click();
  await password.fill('newpass');
  await expect(level(dialog)).toHaveText('Strength: Weak');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect(dialog.getByRole('alert'))
    .toHaveText('New password needs at least 8 characters, an uppercase letter (A-Z), a number (0-9) and a special character (such as ! @ # $ %).');
  await expect(password).toBeFocused();
  expect(sent).toHaveLength(1);

  // clearing it again means "keep the current one": the problem goes
  await password.fill('');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.locator('app-password-strength')).toHaveCount(0);

  await password.fill('Setter#2027');
  await expect(level(dialog)).toHaveText('Strength: Strong');
  await dialog.getByRole('button', { name: 'Save Changes' }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toMatchObject({ method: 'PUT', body: { password: 'Setter#2027' } });
});

test('the reset / setup link: a weak password is refused before it is sent, a strong one is saved', async ({ page }) => {
  let body: any = null;
  await page.route('**/api/**', r => r.fulfill(json({ success: true, data: [] })));
  await page.route('**/api/auth/reset-password', r => { body = r.request().postDataJSON(); return r.fulfill(json({ success: true })); });
  await page.goto('/reset-password/setup-test-token?mode=setup');
  const fresh = page.getByLabel('New password', { exact: true });
  await expect(fresh).toHaveAttribute('aria-describedby', 'new-password-rules');

  await fresh.fill('password1');
  await page.getByLabel('Confirm password', { exact: true }).fill('password1');
  await expect(page.locator('app-password-strength .pws-level')).toHaveText('Strength: Fair');
  await page.getByRole('button', { name: 'Set password', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Password needs an uppercase letter (A-Z) and a special character (such as ! @ # $ %).');
  await expect(fresh).toHaveAttribute('aria-invalid', 'true');
  expect(body).toBeNull();

  await fresh.fill('Password#1');
  await page.getByLabel('Confirm password', { exact: true }).fill('Password#1');
  await expect(page.locator('app-password-strength .pws-level')).toHaveText('Strength: Strong');
  await page.getByRole('button', { name: 'Set password', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Your password is set');
  expect(body).toEqual({ token: 'setup-test-token', password: 'Password#1' });
});

/* WCAG 1.4.3: the level word and every rule line read at 4.5:1 or better, light and dark. */
for (const theme of ['light', 'dark'] as const) {
  test(`the meter's words are readable in ${theme} mode at every level`, async ({ page }) => {
    await openUsers(page, theme);
    await page.getByRole('button', { name: /create user/i }).click();
    const dialog = page.locator('.ui-dialog');
    for (const typed of ['a', 'abcdefg1', 'Abcdefg1', 'Abcdef1!']) {
      await dialog.locator('#um-password').fill(typed);
      const worst = await dialog.locator('app-password-strength').evaluate(host => {
        const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number);
        const lum = ([r, g, b]: number[]) => {
          const ch = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
        };
        // the dialog surface behind the meter
        let el: Element | null = host;
        let bg = [255, 255, 255];
        while (el) {
          const c = rgb(getComputedStyle(el).backgroundColor);
          if (c.length >= 3 && (c[3] ?? 1) > 0.9) { bg = c.slice(0, 3); break; }
          el = el.parentElement;
        }
        const ratio = (fg: number[]) => {
          const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
          return (a + 0.05) / (b + 0.05);
        };
        const texts = [...host.querySelectorAll('.pws-level strong, .pws-level, .pws-rules li')];
        return Math.min(...texts.map(t => ratio(rgb(getComputedStyle(t).color))));
      });
      expect(worst, `${theme}, "${typed}"`).toBeGreaterThanOrEqual(4.5);
    }
  });
}
