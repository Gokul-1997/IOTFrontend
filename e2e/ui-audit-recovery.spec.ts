import { test, expect, seedAuth, localFixtureOrigin } from './fixtures/auth';
import type { Page, Route } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const { response } = require('../tools/ui-audit/fixtures.cjs');
// Merged from Gokul (Dec 2026). GokulDemo's Foundry pages show a failed lookup
// in one error card (app-state) whose button reads "Try again", where Gokul's
// read "Retry", "Retry filters" and "Retry charts"; the checks are the same.
const failed = (route: Route) => route.fulfill({ status: 503, json: { message: 'Simulated temporary failure' } });

async function isolated(page: Page) {
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = localFixtureOrigin();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.pathname.startsWith('/api/') ? route.fulfill({ json: response(url) }) :
      url.origin === origin ? route.continue() : route.abort();
  });
  return errors;
}

for (const spec of [
  { route: '/assignments', second: 'Machine', secondId: 'asg-machine', submit: 'Assign', endpoint: 'operator-machine', date: 'Assigned from' },
  { route: '/assignments/operator-shift', second: 'Shift', secondId: 'os-shift', submit: 'Assign shift', endpoint: 'operator-shift', date: 'Effective from' }
]) {
  test(`${spec.route}: lookup retry, required feedback and one save while pending`, async ({ page }) => {
    const errors = await isolated(page);
    let available = false, posts = 0;
    let release = () => {};
    await page.route('**/api/operators?*', route => available ? route.fulfill({ json: response(new URL(route.request().url())) }) : failed(route));
    await page.route(`**/api/assignments/${spec.endpoint}`, async route => {
      posts++;
      await new Promise<void>(resolve => { release = resolve; });
      await route.fulfill({ json: { success: true } });
    });
    await page.goto(spec.route);
    await expect(page.getByRole('alert')).toContainText('Could not load operators');
    await expect(page.getByRole('button', { name: spec.submit, exact: true })).toBeDisabled();
    available = true;
    await page.getByRole('alert').getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(page.getByRole('button', { name: spec.submit, exact: true })).toBeEnabled();
    await page.getByRole('button', { name: spec.submit, exact: true }).click();
    await expect(page.getByText('Choose an operator.', { exact: true })).toBeVisible();
    await expect(page.getByText(`Choose a ${spec.second.toLowerCase()}.`, { exact: true })).toBeVisible();
    expect(posts).toBe(0);
    await page.locator('select[formControlName="operator_id"]').selectOption('1');
    await page.locator(`#${spec.secondId}`).selectOption(spec.second === 'Machine' ? '1' : '10');
    await page.getByLabel(spec.date, { exact: true }).fill('2026-12-07');
    await page.getByRole('button', { name: spec.submit, exact: true }).click();
    await expect.poll(() => posts).toBe(1);
    await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled();
    await page.locator('form.asg-form').evaluate(form => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(posts).toBe(1);
    release();
    await expect(page.getByRole('button', { name: spec.submit, exact: true })).toBeEnabled();
    expect(errors).toEqual([]);
  });
}

test('machine-shift choices recover after failure without reloading the page', async ({ page }) => {
  const errors = await isolated(page);
  let available = false;
  await page.route('**/api/shifts*', route => available ? route.fulfill({ json: response(new URL(route.request().url())) }) : failed(route));
  await page.goto('/machine-shifts');
  await expect(page.getByRole('alert')).toContainText('Could not load machines and shifts');
  await expect(page.locator('#ms-machine')).toBeDisabled();
  available = true;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('#ms-machine')).toBeEnabled();
  await expect(page.locator('#ms-machine option', { hasText: 'CNC-01' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('charts recover their filter choices and then fetch readings', async ({ page }) => {
  const errors = await isolated(page);
  let available = false, readings = 0;
  await page.route('**/api/charts/meta', route => available ? route.fulfill({ json: response(new URL(route.request().url())) }) : failed(route));
  await page.route('**/api/charts/data?*', route => { readings++; return route.fulfill({ json: response(new URL(route.request().url())) }); });
  await page.goto('/charts');
  await expect(page.getByRole('alert')).toContainText('Could not load machines and shifts');
  expect(readings).toBe(0);
  available = true;
  const filtersFailed = page.getByRole('alert').filter({ hasText: 'Could not load machines and shifts' });
  await filtersFailed.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => readings).toBeGreaterThan(0);
  await expect(filtersFailed).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('failed hourly production never caps timing to a stale count and can be retried', async ({ page }) => {
  const errors = await isolated(page);
  let available = false, parts = 0;
  await page.route('**/api/charts/data?*', route => available ? route.fulfill({ json: response(new URL(route.request().url())) }) : failed(route));
  await page.route('**/api/charts/parts?*', route => { parts++; return route.fulfill({ json: response(new URL(route.request().url())) }); });
  await page.goto('/charts');
  // Foundry also says, in a second alert, that per-part timing waits for these totals
  const hourlyFailed = page.getByRole('alert').filter({ hasText: 'Could not load hourly production' });
  await expect(hourlyFailed).toBeVisible();
  expect(parts).toBe(0);
  available = true;
  await hourlyFailed.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => parts).toBe(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('report filter and data failures have separate working retries', async ({ page }) => {
  const errors = await isolated(page);
  let available = false, lookups = 0, reports = 0;
  await page.route('**/api/reports/machines', route => { lookups++; return available ? route.fulfill({ json: response(new URL(route.request().url())) }) : failed(route); });
  await page.route('**/api/reports/production-data?*', route => { reports++; return available ? route.fulfill({ json: response(new URL(route.request().url())) }) : failed(route); });
  await page.goto('/reports?tab=production');
  await expect(page.getByRole('button', { name: 'Retry filters' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry report' })).toBeVisible();
  available = true;
  await page.getByRole('button', { name: 'Retry filters' }).click();
  await page.getByRole('button', { name: 'Retry report' }).click();
  await expect(page.getByRole('button', { name: /^Retry (filters|report)$/ })).toHaveCount(0);
  expect(lookups).toBe(2);
  expect(reports).toBe(2);
  expect(errors).toEqual([]);
});

test('maintenance recovers machine choices, upcoming work and each records tab', async ({ page }) => {
  const errors = await isolated(page);
  let available = false;
  await page.route(/\/api\/(?:master\/machines|machines|tickets|maintenance)(?:[/?]|$)/, route => available ?
    route.fulfill({ json: response(new URL(route.request().url())) }) : failed(route));
  await page.goto('/maintenance');
  await expect(page.getByRole('button', { name: /Create ticket/ })).toBeDisabled();
  for (const name of ['Retry choices', 'Retry upcoming', 'Retry records']) await expect(page.getByRole('button', { name })).toBeVisible();
  available = true;
  for (const name of ['Retry choices', 'Retry upcoming', 'Retry records']) await page.getByRole('button', { name }).click();
  await expect(page.getByRole('button', { name: /Create ticket/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /^Retry / })).toHaveCount(0);
  for (const name of ['Schedules', 'Logs', 'MTTR analysis']) {
    available = false;
    await page.getByRole('tab', { name: new RegExp(name) }).click();
    await expect(page.getByRole('button', { name: 'Retry records' })).toBeVisible();
    available = true;
    await page.getByRole('button', { name: 'Retry records' }).click();
    await expect(page.getByRole('button', { name: 'Retry records' })).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('desktop account name matches its visible user and role for voice control', async ({ page }) => {
  await isolated(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/profile');
  await expect(page.locator('button[aria-controls="account-menu"]')).toHaveAccessibleName('test Company Admin Account menu');
  const result = await new AxeBuilder({ page }).withRules(['label-content-name-mismatch']).analyze();
  expect(result.violations).toEqual([]);
});
