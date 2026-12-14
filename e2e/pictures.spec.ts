import { test, expect, seedAuth } from './fixtures/auth';

/*
 * Operator photos and the company's picture (3 Dec 2026, the user: "operator
 * photo needs to be in the software", "profile picture of the customer
 * company"). A picture is uploaded at once, kept privately on the server, and
 * its reference saved on the operator or the company; the browser fetches it
 * with the person's sign-in and shows it — in the Operators list and form, and
 * in the top bar for everyone of the company.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9kAAAAASUVORK5CYII=', 'base64');
const PHOTO = '/api/files/companies/4/images/operators/6b1f8f2e-2b1c-4c1e-9a7a-3f0b9d2c1e44.png';
const LOGO = '/api/files/companies/4/images/company/1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f.png';
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function api(page: any) {
  const sent: Record<string, any[]> = { uploads: [], operators: [], picture: [], files: [] };
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/files/companies/4/images/**', (r: any) => {
    sent['files'].push(new URL(r.request().url()).pathname);
    return r.fulfill({ status: 200, contentType: 'image/png', body: PNG });
  });
  await page.route(/\/api\/upload\/(operators|company)$/, (r: any) => {
    const kind = r.request().url().endsWith('/company') ? 'company' : 'operators';
    sent['uploads'].push(kind);
    return r.fulfill(json({ message: 'File uploaded successfully', fileUrl: kind === 'company' ? LOGO : PHOTO }, 201));
  });
  return sent;
}

test.describe('operator photos', () => {
  test('the list shows each operator’s photo, or initials when there is none', async ({ authedPage: page }) => {
    const sent = await api(page);
    await page.route('**/api/operators*', (r: any) => r.fulfill(json({ success: true, data: [
      { id: 1, operator_code: '2106', operator_name: 'Saran', photo_url: PHOTO, machine_count: 0, current_machines: [] },
      { id: 2, operator_code: '2099', operator_name: 'Mano ramadass', photo_url: null, machine_count: 0, current_machines: [] }
    ], meta: { page: 1, limit: 10, total: 2, totalPages: 1 } })));
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/operators');

    const saran = page.getByRole('row', { name: /Saran/ });
    await expect(saran.locator('img.op-avatar')).toHaveAttribute('src', /^blob:/);           // fetched with the sign-in
    expect(sent['files']).toContain(PHOTO);
    await expect(page.getByRole('row', { name: /Mano ramadass/ }).locator('.op-initials')).toHaveText('MR');
  });

  test('adding one: chosen, uploaded at once, shown, and saved with the operator', async ({ authedPage: page }) => {
    const sent = await api(page);
    await page.route('**/api/operators*', (r: any) => {
      if (r.request().method() === 'POST') { sent['operators'].push(r.request().postDataJSON()); return r.fulfill(json({ status: 'success', data: { operator_id: 9 } })); }
      return r.fulfill(json({ success: true, data: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } }));
    });
    await page.route(/\/api\/shifts(\?.*)?$/, (r: any) => r.fulfill(json({ success: true, data: [{ id: 1, shift_name: 'DAY', start_time: '08:30', end_time: '20:30' }] })));
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/operators');
    await page.getByRole('button', { name: 'Add Operator' }).click();
    const form = page.getByRole('dialog', { name: 'Create Operator' });
    await form.getByLabel('Operator name').fill('Saran Kumar');
    await expect(form.locator('.op-photo-initials')).toHaveText('SK');

    await form.locator('input[type=file]').setInputFiles({ name: 'saran.png', mimeType: 'image/png', buffer: PNG });
    // framed in the circle and made small first (e2e/photo-crop.spec.ts checks what is uploaded)
    await page.getByRole('dialog', { name: /^Adjust the operator.s photo$/ }).getByRole('button', { name: 'Use photo' }).click();
    await expect(form.locator('.op-photo-frame img')).toHaveAttribute('src', /^blob:/);
    await expect(form.getByText('Replace photo')).toBeVisible();
    expect(sent['uploads']).toEqual(['operators']);

    await form.getByLabel('Employee ID').fill('2107');
    await form.locator('#opShift').selectOption({ label: 'DAY (08:30 – 20:30)' });
    await form.getByRole('button', { name: 'Create operator' }).click();
    await expect.poll(() => sent['operators'].length).toBe(1);
    expect(sent['operators'][0]).toMatchObject({ operator_name: 'Saran Kumar', photo_url: PHOTO });
  });

  test('a file that is not a picture is said, and nothing is uploaded', async ({ authedPage: page }) => {
    const sent = await api(page);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/operators');
    await page.getByRole('button', { name: 'Add Operator' }).click();
    const form = page.getByRole('dialog', { name: 'Create Operator' });
    await form.locator('input[type=file]').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await expect(form.getByRole('alert')).toHaveText('Choose a JPG, PNG or WebP picture.');
    expect(sent['uploads']).toEqual([]);
  });
});

test.describe('the company picture', () => {
  test('the company admin adds it on My Profile; the top bar shows it at once', async ({ authedPage: page }) => {
    const sent = await api(page);
    await page.route('**/api/auth/profile*', (r: any) => r.fulfill(json({ success: true, data: { id: 1, username: 'Ponni Engineering', company_name: 'Ponni Engineering', company_logo_url: null } })));
    await page.route('**/api/auth/me*', (r: any) => r.fulfill(json({ success: true, data: { id: 1, username: 'Ponni Engineering', company_name: 'Ponni Engineering', company_logo_url: null } })));
    await page.route('**/api/companies/me/picture', (r: any) => { sent['picture'].push(r.request().postDataJSON()); return r.fulfill(json({ success: true, data: { logo_url: r.request().postDataJSON().logo_url } })); });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');

    const card = page.getByRole('region', { name: 'Company picture' });
    await expect(card).toContainText('Shown in the top bar for everyone in Ponni Engineering.');
    await card.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
    await page.getByRole('dialog', { name: 'Adjust the company picture' }).getByRole('button', { name: 'Use picture' }).click();
    await expect(page.getByText('Company picture updated')).toBeVisible();
    expect(sent['uploads']).toEqual(['company']);
    expect(sent['picture']).toEqual([{ logo_url: LOGO }]);
    await expect(page.locator('img.hdr-company-picture')).toHaveAttribute('src', /^blob:/);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('user') || '{}').company_logo_url)).toBe(LOGO);

    // everyone in the company sees it, so taking it away is asked first; "Cancel" keeps it
    await card.getByRole('button', { name: 'Remove' }).click();
    const ask = page.getByRole('alertdialog', { name: 'Remove the company picture?' });
    await expect(ask).toContainText('Everyone in Ponni Engineering will see the first letter of their name in the top bar instead.');
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toHaveCount(0);
    expect(sent['picture']).toEqual([{ logo_url: LOGO }]);
    await card.getByRole('button', { name: 'Remove' }).click();
    await ask.getByRole('button', { name: 'Remove picture' }).click();
    await expect(page.getByText('Company picture removed')).toBeVisible();
    expect(sent['picture'].at(-1)).toEqual({ logo_url: null });
    await expect(page.locator('img.hdr-company-picture')).toHaveCount(0);
  });

  test('everyone of the company sees it in the top bar; only the company admin may change it', async ({ page }) => {
    await seedAuth(page, { roles: ['OPERATOR'], user_type: 'company_user', company_logo_url: LOGO, permissions: ['page:dashboard:view'], company_permissions: [] });
    await api(page);
    await page.route('**/api/auth/profile*', (r: any) => r.fulfill(json({ success: true, data: { id: 1, username: 'op', company_name: 'Ponni Engineering', company_logo_url: LOGO } })));
    await page.route('**/api/auth/me*', (r: any) => r.fulfill(json({ success: true, data: { id: 1, username: 'op', company_name: 'Ponni Engineering', company_logo_url: LOGO } })));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');
    await expect(page.locator('img.hdr-company-picture')).toHaveAttribute('src', /^blob:/);
    await expect(page.getByRole('region', { name: 'Company picture' })).toHaveCount(0);
  });
});

/* 3 Dec 2026, the user: "operator photo added but the dashboard shows the name, not the photo". */
test.describe('operator photos on the dashboards', () => {
  const card = (m: object) => ({ status: 'IDLE', alarm: false, run_minutes: 60, idle_minutes: 120, run_time: '01:00:00', idle_time: '02:00:00',
    produced_qty: 0, achieved_qty: 0, target_qty: 60, utilization: 0, part_name: null, part_number: null, ...m });

  /* 3 Dec 2026, the user: "Live Dashboard: remove the profile image; only the single machine view needs it". */
  test('the Live Dashboard card: the operator\u2019s name only — no photo, no initials', async ({ page }) => {
    await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
    const sent = await api(page);
    await page.route(/\/api\/dashboard(\?.*)?$/, (r: any) => r.fulfill(json({ status: 'success',
      shift: { shift_code: 'S1', shiftElapsedMinutes: 60, plannedMinutes: 480 }, summary: { total: 3, running: 0, idle: 3 },
      pagination: { page: 1, per_page: 8, total: 3, total_pages: 1 },
      machines: [card({ machine_id: 1, machine_serial_no: 'VMC-1', operator_name: 'Saran', operator_photo_url: PHOTO }),
                 card({ machine_id: 2, machine_serial_no: 'VMC-2', operator_name: 'Mano ramadass', operator_photo_url: null }),
                 card({ machine_id: 3, machine_serial_no: 'VMC-3', operator_name: '--', operator_photo_url: null })] })));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');

    // GokulDemo's Foundry card names the operator in its assignment list (<dd>), Gokul's in a <b>
    const panel = (name: string) => page.locator('.ops-machine-assignment dd', { hasText: name });
    await expect(panel('Saran')).toHaveText('Saran');
    await expect(panel('Saran').locator('img, span')).toHaveCount(0);
    await expect(panel('Mano ramadass').locator('img, span')).toHaveCount(0);
    expect(sent['files']).not.toContain(PHOTO);                      // not even fetched
  });

  test('the machine’s own page: the operator’s photo where a stock picture was — a click shows it in full; initials when there is none', async ({ page }) => {
    await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
    await api(page);
    const live = (id: number, operator: object) => (r: any) => r.fulfill(json({ status: 'success', data: {
      machine: { id, machine_serial_no: `VMC-${id}`, image: null }, operator, job: { part_name: '--', target_qty: 0 }, oee: {},
      shift: { shift_code: 'S1' }, quality: {}, power: {}, production: { run_time: '01:00:00', idle_time: '02:00:00' },
      live: { machine_status: 'IDLE', mode: 'MEM', spindle_load: 0, feed_rate: 0, parts_count: 0, alarm: false, active_alarms: [] } } }));
    // the page's panels (timeline, spindle, cycle time) say they could not load, as on a slow server
    await page.route(/\/api\/dashboard\/live\/\d+\/(timeline|spindle|cycle-time)/, (r: any) =>
      r.fulfill({ status: 503, contentType: 'application/json', body: '{"status":"error"}' }));
    await page.route(/\/api\/dashboard\/live\/30(\?.*)?$/, live(30, { operator_name: 'Saran', employee_id: '2106', photo_url: PHOTO }));
    await page.route(/\/api\/dashboard\/live\/31(\?.*)?$/, live(31, { operator_name: 'Mano ramadass', employee_id: '2086', photo_url: null }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/live/30');
    await expect(page.locator('img.live-operator-photo')).toHaveAttribute('src', /^blob:/);
    expect(await page.locator('img[src*="owner.png"]').count()).toBe(0);

    // a click on the photo shows it in full: the dialog every page uses, named for the operator; Escape closes it
    const open = page.getByRole('button', { name: 'View the photo of Saran' });
    await open.click();
    const view = page.getByRole('dialog', { name: 'Saran' });
    await expect(view).toBeVisible();
    await expect(view).toContainText('ID 2106');
    const big = view.getByRole('img', { name: 'Photo of Saran' });
    await expect(big).toHaveAttribute('src', /^blob:/);
    expect((await big.boundingBox())!.width).toBeGreaterThan(200);
    await page.keyboard.press('Escape');
    await expect(view).toHaveCount(0);
    await expect(open).toBeFocused();
    // and a click outside it closes it too
    await open.click();
    await expect(page.getByRole('dialog', { name: 'Saran' })).toBeVisible();
    await page.mouse.click(30, 700);                                  // on the dimmed page, beside the dialog
    await expect(page.getByRole('dialog', { name: 'Saran' })).toHaveCount(0);

    const asked: string[] = [];
    page.on('request', (q: any) => { if (/\/api\/dashboard\/live\/31/.test(q.url())) asked.push(q.url()); });
    await page.goto('/dashboard/live/31');
    await expect(page.getByText('Mano ramadass')).toBeVisible();
    await expect(page.getByText('MR', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /View the photo of/ })).toHaveCount(0);      // initials do not open anything
    expect(asked.length).toBeGreaterThan(0);
  });

  test('Operator Performance: the photo beside each name', async ({ page }) => {
    await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
    await api(page);
    const row = (o: object) => ({ operator_id: 1, operator_code: '2106', operator_name: 'Saran', photo_url: PHOTO, shift_name: 'DAY',
      machine_names: 'VMC-1', score: 80, run_seconds: 3600, estimated_production: 10, downtime_seconds: 0, utilization_pct: 90,
      produced: 10, good: 10, rejected: 0, quality_rate_pct: 100, alarm_count: 0, oee_pct: 75, band: 'GOOD', ...o });
    await page.route('**/api/dashboard/operators?*', (r: any) => r.fulfill(json({ status: 'success', data: {
      kpis: { estimated_production: 10, missing_cycle_machines: 0 }, top: [], bottom: [], operator_list: [],
      operators: { data: [row({}), row({ operator_id: 2, operator_code: '2099', operator_name: 'Sakthivel', photo_url: null })],
                   total: 2, page: 1, limit: 10, totalPages: 1 } } })));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/operator-performance?view=details');
    const rowOf = (name: string) => page.getByRole('row', { name: new RegExp(name) });
    await expect(rowOf('Saran').locator('img')).toHaveAttribute('src', /^blob:/);
    await expect(rowOf('Sakthivel')).toContainText('S');
    await expect(rowOf('Sakthivel').locator('img')).toHaveCount(0);
  });
});
