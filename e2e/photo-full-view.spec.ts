import { deflateSync } from 'zlib';
import { test, expect, seedAuth } from './fixtures/auth';

/*
 * A photo in full from wherever it is shown small (3 Dec 2026, the user:
 * "same as the operator photo on the machine page: click the machine image to
 * show it", "Machine page table view: click the machine image", "Operator
 * page: click the operator image to show the photo"). One viewer for every
 * page, in the dialog card every page uses: named for whose photo it is,
 * closed by ×, Escape or a click outside, focus back on the thumbnail.
 */
const MACHINE_PHOTO = '/api/files/companies/4/images/machines/80e8bcb4-c6f7-4f2e-a3aa-3d0a4f4a4cc1.png';
const OPERATOR_PHOTO = '/api/files/companies/4/images/operators/6b1f8f2e-2b1c-4c1e-9a7a-3f0b9d2c1e44.png';
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** A real w × h picture, so the full view can be measured. */
function png(w: number, h: number): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let x = 0xffffffff; for (const b of buf) x = table[(x ^ b) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x6a);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function api(page: any) {
  const files: string[] = [];
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/files/companies/4/images/**', (r: any) => {
    const path = new URL(r.request().url()).pathname;
    files.push(path);
    return r.fulfill({ status: 200, contentType: 'image/png', body: path.includes('/machines/') ? png(320, 240) : png(240, 300) });
  });
  return files;
}

const box = async (locator: any) => (await locator.boundingBox())!;

test.describe('a photo in full', () => {
  test('the machine’s own page: a click on the machine’s photo shows it in full; Escape closes it', async ({ page }) => {
    await api(page);
    const live = (id: number, image: string | null) => (r: any) => r.fulfill(json({ status: 'success', data: {
      // the shape GET /api/dashboard/live/:id sends: the machine's number comes back as `name`
      machine: { id, name: `VMC - ${id} - M`, image }, operator: { operator_name: 'Saran', employee_id: '2106', photo_url: OPERATOR_PHOTO },
      job: { part_name: '--', target_qty: 0 }, oee: {}, shift: { shift_code: 'S1' }, quality: {}, power: {},
      production: { run_time: '01:00:00', idle_time: '02:00:00' },
      live: { machine_status: 'IDLE', mode: 'MEM', spindle_load: 0, feed_rate: 0, parts_count: 0, alarm: false, active_alarms: [] } } }));
    await page.route(/\/api\/dashboard\/live\/\d+\/(timeline|spindle|cycle-time)/, (r: any) =>
      r.fulfill({ status: 503, contentType: 'application/json', body: '{"status":"error"}' }));
    await page.route(/\/api\/dashboard\/live\/30(\?.*)?$/, live(30, MACHINE_PHOTO));
    await page.route(/\/api\/dashboard\/live\/31(\?.*)?$/, live(31, null));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/live/30');

    const open = page.getByRole('button', { name: 'View the photo of VMC - 30 - M' });
    await expect(open.locator('img')).toHaveAttribute('src', /^blob:/);
    await open.click();
    const view = page.getByRole('dialog', { name: 'VMC - 30 - M' });
    await expect(view).toBeVisible();
    const big = view.getByRole('img', { name: 'Photo of VMC - 30 - M' });
    await expect(big).toHaveAttribute('src', /^blob:/);
    expect((await box(big)).width).toBeGreaterThan(500);              // the wide card for a machine
    await expect(view.getByRole('button', { name: 'Close the photo' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(view).toHaveCount(0);
    await expect(open).toBeFocused();

    // the operator's photo beside it opens in the same viewer, narrower, with their ID
    await page.getByRole('button', { name: 'View the photo of Saran' }).click();
    const person = page.getByRole('dialog', { name: 'Saran' });
    await expect(person).toContainText('ID 2106');
    expect((await box(person)).width).toBeLessThan((await box(page.locator('body'))).width / 2);
    await person.getByRole('button', { name: 'Close the photo' }).click();
    await expect(person).toHaveCount(0);

    // a machine without a photo shows the "No photo" mark, and the mark opens nothing
    await page.goto('/dashboard/live/31');
    await expect(page.getByRole('img', { name: 'Machine VMC - 31 - M' })).toHaveClass(/is-no-photo/);
    await expect(page.getByRole('button', { name: /View the photo of VMC/ })).toHaveCount(0);
  });

  test('Machines list: a click on a thumbnail shows that machine’s photo in full, with its model', async ({ page }) => {
    const files = await api(page);
    await page.route('**/api/machines**', (r: any) => r.fulfill(json({ success: true, data: [
      { id: 1, machine_serial_no: 'VMC - 9 - M', model: 'STM VL850', controller_type: 'FANUC', line_id: 2, name: 'Line 1', is_active: true, image_url: MACHINE_PHOTO },
      { id: 2, machine_serial_no: 'VMC - 12 - F', model: 'STM VL1050', controller_type: 'FANUC', line_id: 2, name: 'Line 1', is_active: true, image_url: null }
    ], meta: { page: 1, limit: 10, total: 2, totalPages: 1 } })));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/machines');

    const withPhoto = page.getByRole('row', { name: /VMC - 9 - M/ });
    const open = withPhoto.getByRole('button', { name: 'View the photo of VMC - 9 - M' });
    // Beside GokulDemo's navigation rail the Image column starts past the right
    // edge at 1440 px; a photo out of view is fetched once it is scrolled to.
    await open.scrollIntoViewIfNeeded();
    await expect(open.locator('img.machine-thumb')).toHaveAttribute('src', /^blob:/);
    expect((await box(open)).width).toBeGreaterThanOrEqual(24);       // WCAG 2.5.8 target
    await expect(page.getByRole('row', { name: /VMC - 12 - F/ }).getByRole('button', { name: /View the photo/ })).toHaveCount(0);

    await open.click();
    const view = page.getByRole('dialog', { name: 'VMC - 9 - M' });
    await expect(view).toBeVisible();
    await expect(view).toContainText('STM VL850');
    const big = view.getByRole('img', { name: 'Photo of VMC - 9 - M' });
    await expect(big).toHaveAttribute('src', /^blob:/);
    expect((await box(big)).width).toBeGreaterThan(500);
    expect(files.filter(f => f === MACHINE_PHOTO).length).toBe(1);    // the photo already on the page: not downloaded again

    await page.mouse.click(30, 870);                                  // the dimmed page beside the card
    await expect(view).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(page).toHaveURL(/\/machines$/);                      // nothing else happened to the page
  });

  test('Operators list: a click on an operator’s photo shows it in full, with their ID; initials open nothing', async ({ page }) => {
    await api(page);
    await page.route('**/api/operators*', (r: any) => r.fulfill(json({ success: true, data: [
      { id: 1, operator_code: '2106', operator_name: 'Saran', photo_url: OPERATOR_PHOTO, machine_count: 0, current_machines: [] },
      { id: 2, operator_code: '2099', operator_name: 'Mano ramadass', photo_url: null, machine_count: 0, current_machines: [] }
    ], meta: { page: 1, limit: 10, total: 2, totalPages: 1 } })));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/operators');

    const open = page.getByRole('row', { name: /Saran/ }).getByRole('button', { name: 'View the photo of Saran' });
    await expect(open.locator('img.op-avatar')).toHaveAttribute('src', /^blob:/);
    await expect(page.getByRole('row', { name: /Mano ramadass/ }).locator('.op-initials')).toHaveText('MR');
    await expect(page.getByRole('row', { name: /Mano ramadass/ }).getByRole('button', { name: /View the photo/ })).toHaveCount(0);

    await open.press('Enter');                                        // from the keyboard too
    const view = page.getByRole('dialog', { name: 'Saran' });
    await expect(view).toBeVisible();
    await expect(view).toContainText('ID 2106');
    const big = view.getByRole('img', { name: 'Photo of Saran' });
    await expect(big).toHaveAttribute('src', /^blob:/);
    expect((await box(big)).width).toBeGreaterThan(300);
    await page.keyboard.press('Escape');
    await expect(view).toHaveCount(0);
    await expect(open).toBeFocused();
  });

  test('on a phone the whole photo fits the screen and × closes it', async ({ page }) => {
    await api(page);
    await page.route('**/api/operators*', (r: any) => r.fulfill(json({ success: true, data: [
      { id: 1, operator_code: '2106', operator_name: 'Saran', photo_url: OPERATOR_PHOTO, machine_count: 0, current_machines: [] }
    ], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } })));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/operators');

    await page.getByRole('button', { name: 'View the photo of Saran' }).click();
    const view = page.getByRole('dialog', { name: 'Saran' });
    const big = view.getByRole('img', { name: 'Photo of Saran' });
    await expect(big).toHaveAttribute('src', /^blob:/);
    const b = await box(big);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    expect(b.y + b.height).toBeLessThanOrEqual(844);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await view.getByRole('button', { name: 'Close the photo' }).click();
    await expect(view).toHaveCount(0);
  });
});
