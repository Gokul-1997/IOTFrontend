import { test, expect } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

/*
 * Forgot password says what happened (17 Dec 2026). It used to answer "If the
 * account exists, a reset link has been sent" to every address — even one with
 * no account, and even when the email was never sent. Every answer here is a
 * local fixture: no email is sent and no real account is looked up.
 */

const NO_ACCOUNT = 'No account uses this email. Check the spelling, or ask your company admin to add you.';

async function open(page: Page, answer: (route: Route, body: any) => Promise<void> | void) {
  const sent: any[] = [];
  await page.route('**/api/**', r => r.fulfill({ json: { success: true, data: [] } }));
  await page.route('**/api/auth/forgot-password', async r => {
    const body = r.request().postDataJSON();
    sent.push(body);
    await answer(r, body);
  });
  await page.goto('/forgot-password');
  return sent;
}
const email = (page: Page) => page.getByLabel('Email', { exact: true });
/** the words of a message, without its icon's ligature name */
const words = (page: Page, sel: string) => page.locator(`${sel} span:not(.material-icons)`);
const send = (page: Page) => page.getByRole('button', { name: 'Send Reset Link' });

test('the email is sent: where it went, for how long, and Send again / Use a different email', async ({ page }) => {
  const sent = await open(page, (r, body) => r.fulfill({ json: {
    success: true, email: 'setter1@ponni-eng.in', delivery: 'sent',
    message: `We sent a password reset link to setter1@ponni-eng.in. It works for 15 minutes. If it is not in your inbox, check the spam folder.` } }));
  await email(page).fill('  Setter1@Ponni-Eng.in ');
  await send(page).click();

  const status = page.getByRole('status');
  await expect(status.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  // the address on the account, as the API found it
  await expect(status).toContainText('We sent a password reset link to setter1@ponni-eng.in. It works for 15 minutes. If it is not in your inbox, check the spam folder.');
  await expect(page.getByText(/If the account exists/)).toHaveCount(0);
  expect(sent).toEqual([{ email: 'Setter1@Ponni-Eng.in' }]);

  await status.getByRole('button', { name: 'Send again' }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual({ email: 'Setter1@Ponni-Eng.in' });

  await status.getByRole('button', { name: 'Use a different email' }).click();
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(email(page)).toBeFocused();
  await expect(email(page)).toHaveValue('Setter1@Ponni-Eng.in');
});

test('no account with that email: said on the field, and gone once the address is changed', async ({ page }) => {
  const sent = await open(page, (r, body) => body.email === 'gokul@ponni-eng.in'
    ? r.fulfill({ json: { success: true, email: 'gokul@ponni-eng.in', delivery: 'sent', message: 'sent' } })
    : r.fulfill({ status: 404, json: { success: false, code: 'NO_ACCOUNT', message: NO_ACCOUNT } }));
  await email(page).fill('dummy-person@nowhere.test');
  await send(page).click();

  const problem = page.locator('#reset-email-error');
  await expect(words(page, '#reset-email-error')).toHaveText(NO_ACCOUNT);
  await expect(problem).toHaveAttribute('role', 'alert');
  await expect(email(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(email(page)).toHaveAttribute('aria-describedby', 'reset-email-error');
  await expect(email(page)).toBeFocused();
  // nothing says a link is on its way
  await expect(page.getByRole('status')).toHaveCount(0);

  await email(page).fill('gokul@ponni-eng.in');
  await expect(problem).toHaveCount(0);
  await expect(email(page)).not.toHaveAttribute('aria-invalid', 'true');
  await send(page).click();
  await expect(page.getByRole('status')).toContainText('We sent a password reset link to gokul@ponni-eng.in');
  expect(sent.map(b => b.email)).toEqual(['dummy-person@nowhere.test', 'gokul@ponni-eng.in']);
});

for (const [what, status, code, message] of [
  ['a turned-off account', 403, 'ACCOUNT_INACTIVE', 'This account is turned off, so its password cannot be reset. Ask your company admin to turn it back on.'],
  ['a disabled company', 403, 'COMPANY_DISABLED', "Your company's access has been turned off. Contact S&T to turn it back on."],
  ['an email the mail server refused', 503, 'EMAIL_NOT_SENT', 'The reset email could not be sent right now. Try again in a few minutes. If it keeps failing, ask your company admin to set a new password for you.'],
  ['too many requests', 429, 'TOO_MANY', 'Too many reset requests for this email. Use the newest email you received, or wait 15 minutes and try again.']
] as const) {
  test(`${what}: the reason above the button, and the form stays to try again`, async ({ page }) => {
    await open(page, r => r.fulfill({ status, json: { success: false, code, message } }));
    await email(page).fill('setter1@ponni-eng.in');
    await send(page).click();
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(words(page, '[role="alert"]')).toHaveText(message);
    await expect(page.getByRole('status')).toHaveCount(0);
    await expect(send(page)).toBeEnabled();
    await expect(email(page)).not.toHaveAttribute('aria-invalid', 'true');
  });
}

test('no connection: says so, rather than that a link was sent', async ({ page }) => {
  await open(page, r => r.abort('internetdisconnected'));
  await email(page).fill('setter1@ponni-eng.in');
  await send(page).click();
  await expect(words(page, '[role="alert"]')).toHaveText('Cannot reach the server. Check your internet connection and try again.');
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('a slow mail server: the email is on its way, and when to try again', async ({ page }) => {
  await open(page, r => r.fulfill({ json: { success: true, email: 'setter1@ponni-eng.in', delivery: 'slow', message: 'slow' } }));
  await email(page).fill('setter1@ponni-eng.in');
  await send(page).click();
  const status = page.getByRole('status');
  await expect(status.getByRole('heading', { name: 'Your email is on its way' })).toBeVisible();
  await expect(status).toContainText('A reset link is on its way to setter1@ponni-eng.in, but the mail server is slow. If it has not arrived in 10 minutes, try again.');
});

/* WCAG 1.4.3: every answer reads at 4.5:1 or better, light and dark. */
for (const theme of ['light', 'dark'] as const) {
  test(`every answer is readable in ${theme} mode`, async ({ page }) => {
    await page.addInitScript((t: string) => localStorage.setItem('theme', t), theme);
    let answer = 0;
    const answers = [
      { status: 404, json: { success: false, code: 'NO_ACCOUNT', message: NO_ACCOUNT } },
      { status: 503, json: { success: false, code: 'EMAIL_NOT_SENT', message: 'The reset email could not be sent right now.' } },
      { status: 200, json: { success: true, email: 'a@b.in', delivery: 'sent' } },
      { status: 200, json: { success: true, email: 'a@b.in', delivery: 'slow' } }
    ];
    await open(page, r => r.fulfill(answers[answer++]));
    if (theme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/);
    const worst = (sel: string) => page.locator(sel).first().evaluate(root => {
      // any CSS colour (Tailwind's are oklch) to sRGB 0–255 and alpha 0–1, by painting it
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      const rgb = (c: string) => {
        ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
      };
      const lum = ([r, g, b]: number[]) => {
        const ch = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
      };
      // the colour behind, blending see-through layers over the page
      const behind = (el: Element | null): number[] => {
        const layers: number[][] = [];
        for (; el; el = el.parentElement) {
          const c = rgb(getComputedStyle(el).backgroundColor);
          if (c[3] > 0) { layers.push(c); if (c[3] >= 0.999) break; }
        }
        let out = [255, 255, 255];
        for (const c of layers.reverse()) { const a = c[3]; out = out.map((v, i) => v * (1 - a) + c[i] * a); }
        return out;
      };
      const texts = [root, ...root.querySelectorAll('*')].filter(el =>
        [...el.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()) && !el.classList.contains('material-icons')
        && !el.closest('button'));   // the app's own buttons, painted with a gradient, checked elsewhere
      return Math.min(...texts.map(el => {
        const [a, b] = [lum(rgb(getComputedStyle(el).color)), lum(behind(el))].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      }));
    });
    await email(page).fill('a@b.in');
    await send(page).click();
    expect(await worst('#reset-email-error'), 'no account').toBeGreaterThanOrEqual(4.5);
    await send(page).click();
    expect(await worst('form [role="alert"]'), 'not sent').toBeGreaterThanOrEqual(4.5);
    await send(page).click();
    expect(await worst('[role="status"]'), 'sent').toBeGreaterThanOrEqual(4.5);
    await page.getByRole('button', { name: 'Use a different email' }).click();
    await send(page).click();
    expect(await worst('[role="status"]'), 'slow').toBeGreaterThanOrEqual(4.5);
  });
}

/* On a phone the message wraps beside its icon: the icon keeps its full width
   (it was squeezed to a sliver, the error circle showing as "("). */
test('on a phone, every message icon keeps its full size beside wrapped text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let answer = 0;
  const answers = [
    { status: 404, json: { success: false, code: 'NO_ACCOUNT', message: NO_ACCOUNT } },
    { status: 503, json: { success: false, code: 'EMAIL_NOT_SENT', message: 'The reset email could not be sent right now. Try again in a few minutes. If it keeps failing, ask your company admin to set a new password for you.' } },
    { status: 200, json: { success: true, email: 'setter1@ponni-eng.in', delivery: 'sent' } }
  ];
  await open(page, r => r.fulfill(answers[answer++]));
  const fullSize = async (sel: string) => {
    const icon = page.locator(`${sel} .material-icons`).first();
    await expect(icon).toBeVisible();
    const { w, size } = await icon.evaluate(el => ({ w: el.getBoundingClientRect().width, size: parseFloat(getComputedStyle(el).fontSize) }));
    expect(w, `${sel} icon width`).toBeGreaterThanOrEqual(size - 0.5);
  };
  await email(page).fill('setter1@ponni-eng.in');
  await send(page).click();
  await fullSize('#reset-email-error');
  await send(page).click();
  await fullSize('form [role="alert"]');
  await send(page).click();
  await fullSize('[role="status"]');
});
