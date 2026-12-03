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
    await expect(form.getByRole('alert')).toHaveText('Choose a JPG, PNG or WebP image up to 5 MB.');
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
    await expect(page.getByText('Company picture updated')).toBeVisible();
    expect(sent['uploads']).toEqual(['company']);
    expect(sent['picture']).toEqual([{ logo_url: LOGO }]);
    await expect(page.locator('img.hdr-company-picture')).toHaveAttribute('src', /^blob:/);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('user') || '{}').company_logo_url)).toBe(LOGO);

    await card.getByRole('button', { name: 'Remove' }).click();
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
