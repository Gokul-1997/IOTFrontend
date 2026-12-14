import { test, expect } from './fixtures/auth';

const reading = {
  machine_id: 19, machine_serial_no: 'VMC - 19 - F', machine_status: 'RUNNING', received_at: new Date().toISOString(),
  spindle_speed: 1800, spindle_load: 40, spindle_motor_temp: 65, spindle_insulation_res: 150,
  servo_load_x: 55, servo_load_y: 60, servo_load_z: 70, fan_status: null, battery_supported: false
};
const health = {
  score: 75, status: 'Good', stale: false, observed_at: new Date().toISOString(), reported_checks: 6,
  basis: 'Mean of reported condition checks; missing readings are excluded.',
  checks: [
    { label: 'Spindle load', score: 100 }, { label: 'Spindle temperature', score: 50 },
    { label: 'Spindle insulation resistance', score: 100 }, { label: 'Servo X load', score: 100 },
    { label: 'Servo Y load', score: 50 }, { label: 'Servo Z load', score: 50 }
  ]
};

async function serve(page: any, score: any = health) {
  const api = { row: { ...reading }, health: score };
  await page.route('**/api/**', (route: any) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/charts/meta') return route.fulfill({ json: { success: true, data: { machines: [{ id: 19, machine_serial_no: 'VMC - 19 - F' }], shifts: [] } } });
    if (path === '/api/dashboard/maintenance') return route.fulfill({ json: { status: 'success', data: {
      filters: { machine_id: 19 }, updated_at: new Date().toISOString(), rows: [api.row], machine_health: api.health,
      machines: { total: 1, running: 1 }, alarms: { total: 0, open: 0 }, health: {}, production: {}, condition_trend: [], unavailable: [], supply: null
    } } });
    return route.fulfill({ json: { success: true, data: [] } });
  });
  await page.goto('/maintenance-dashboard');
  await expect(page.locator('app-machine-health-card')).toBeVisible();
  return api;
}

test('health card clearly shows the score, status, check counts and breakdown at phone and desktop widths', async ({ authedPage: page }, info) => {
  await serve(page);
  const card = page.locator('app-machine-health-card');
  await expect(card.getByRole('img', { name: /health score/ })).toHaveAttribute('aria-label', /75 percent, Good/);
  await expect(card.locator('.mh-status')).toHaveText('Good');
  await expect(card.locator('.mh-legend b')).toHaveText(['3', '3', '0']);
  for (const width of [390, 820, 1280, 1600]) {
    await page.setViewportSize({ width, height: 1000 });
    await card.scrollIntoViewIfNeeded();
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (width === 390) await expect(page.locator('.last-updated-vertical')).toHaveCSS('position', 'static');
    if (width === 390 || width === 1600) await card.screenshot({ path: info.outputPath('health-' + width + '.png') });
  }
  await card.getByRole('button', { name: 'View all 6 checks' }).click();
  await expect(page.getByRole('dialog', { name: 'Score breakdown' }).getByText('Spindle insulation resistance', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await expect(card.locator('.mh-status')).toHaveCSS('color', 'rgb(167, 243, 208)');
});

test('zero is a real bad score; missing health is unavailable; stale results say last recorded', async ({ authedPage: page }) => {
  const api = await serve(page, { ...health, score: 0, status: 'Bad', stale: true });
  const card = page.locator('app-machine-health-card');
  await expect(card.getByRole('img', { name: /health score/ })).toHaveAttribute('aria-label', /0 percent, Bad/);
  await expect(card.locator('.mh-status')).toHaveClass(/is-bad/);
  await expect(card.getByText(/Last recorded/)).toBeVisible();
  api.health = null;
  // GokulDemo's Foundry title bar is the form (form.workspace-heading; Gokul's: form.mexa-titlebar)
  await page.locator('form.workspace-heading').dispatchEvent('submit');
  await expect(card.getByText('Health score unavailable', { exact: true })).toBeVisible();
  await expect(card.getByRole('img')).toHaveCount(0);
});

test('load and spindle temperature share 60/80 bands; IR keeps low resistance critical', async ({ authedPage: page }) => {
  const api = await serve(page);
  const gauges = ['Spindle Load', 'Spindle Temp', 'Servo Load X', 'Servo Load Y', 'Servo Load Z'];
  for (const [value, word, color] of [[59.9, 'Healthy', 'rgb(4, 120, 87)'], [60, 'Normal', 'rgb(180, 83, 9)'], [79.9, 'Normal', 'rgb(180, 83, 9)'], [80, 'Critical', 'rgb(185, 28, 28)'], [100, 'Critical', 'rgb(185, 28, 28)']] as const) {
    Object.assign(api.row, { spindle_load: value, spindle_motor_temp: value, servo_load_x: value, servo_load_y: value, servo_load_z: value });
    await page.locator('form.workspace-heading').dispatchEvent('submit');
    for (const label of gauges) {
      const gauge = page.locator('.mt-gauge').filter({ has: page.getByText(label, { exact: true }) });
      await expect(gauge.locator('.mt-word')).toHaveText(word);
      await expect(gauge.locator('.mt-word')).toHaveCSS('color', color);
    }
  }
  for (const [value, word] of [[5, 'Critical'], [50, 'Normal'], [150, 'Healthy']] as const) {
    api.row.spindle_insulation_res = value;
    await page.locator('form.workspace-heading').dispatchEvent('submit');
    await expect(page.locator('.mt-gauge').filter({ has: page.getByText('Spindle IR', { exact: true }) }).locator('.mt-word')).toHaveText(word);
  }
});

/* 5 Dec 2026, the user: "View score breakdown" opened inside the card and stretched it far below the cards
   beside it. The card keeps one height; the full list opens in the dialog every page uses. */
test('the card stays one height: worst checks on it, the full list in a dialog with filters', async ({ authedPage: page }, info) => {
  await serve(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const card = page.locator('app-machine-health-card');
  const section = page.locator('section[aria-labelledby="mtHealth"]');
  const trend = page.locator('section[aria-labelledby="mtTrend"]');
  // three need a look, worst first then by name; the rest are healthy
  await expect(card.locator('.mh-attn h3')).toHaveText('Needs a look');
  await expect(card.locator('.mh-attn li')).toHaveText([/Servo Y load\s*Normal/, /Servo Z load\s*Normal/, /Spindle temperature\s*Normal/]);
  await expect(card.getByRole('img', { name: '3 healthy, 3 normal, 0 critical' })).toBeVisible();
  const before = (await section.boundingBox())!.height;
  expect(before).toBeLessThanOrEqual((await trend.boundingBox())!.height + 1);     // no taller than the chart beside it

  // how the score is worked out: behind the (i)
  await card.getByRole('button', { name: 'What is Machine Health Score?' }).click();
  await expect(page.getByRole('dialog', { name: 'Machine Health Score' })).toContainText('Each check: Healthy 100 · Normal 50 · Critical 0');
  await page.keyboard.press('Escape');

  // a count opens the list of that band
  await card.getByRole('button', { name: 'Show the 3 normal checks' }).click();
  const dialog = page.getByRole('dialog', { name: 'Score breakdown' });
  await expect(dialog).toContainText('VMC - 19 - F · 75 % Good · observed');
  await expect(dialog.getByRole('button', { name: 'Normal 3' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('.mh-rows li')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'All 6' }).click();
  await expect(dialog.locator('.mh-rows li')).toHaveText([/Servo Y load\s*Normal/, /Servo Z load\s*Normal/, /Spindle temperature\s*Normal/,
    /Servo X load\s*Healthy/, /Spindle insulation resistance\s*Healthy/, /Spindle load\s*Healthy/]);
  await dialog.getByRole('button', { name: 'Critical 0' }).click();
  await expect(dialog).toContainText('No critical checks — nothing here needs action.');
  await expect(dialog).toContainText('Good: 70–100 % · Bad: below 70 %');
  await dialog.screenshot({ path: info.outputPath('breakdown.png') });
  expect((await section.boundingBox())!.height).toBe(before);                      // the card did not grow
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Show the 3 normal checks' })).toBeFocused();

  // a click outside closes it; on a phone it fits the screen
  await card.getByRole('button', { name: /^View all 6 checks$/ }).click();
  await page.mouse.click(10, 10);
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await card.getByRole('button', { name: /^View all 6 checks$/ }).click();
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(391);
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
});

test('all checks healthy: the card says so instead of a list', async ({ authedPage: page }) => {
  await serve(page, { ...health, score: 100, checks: health.checks.map(c => ({ ...c, score: 100 })) });
  const card = page.locator('app-machine-health-card');
  await expect(card.getByText('All 6 checks reported are healthy.')).toBeVisible();
  await expect(card.locator('.mh-attn li')).toHaveCount(0);
  await expect(card.locator('.mh-legend span.mh-count')).toHaveCount(2);           // Normal 0 and Critical 0 open nothing
});

