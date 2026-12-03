import { deflateSync } from 'zlib';
import { test, expect, seedAuth } from './fixtures/auth';

/*
 * Every picture is framed and made small before it is uploaded (3 Dec 2026,
 * the user: "image upload everywhere: crop like WhatsApp and show exactly
 * that; there is no way to know if the image will show right"; "a high-level
 * image must be compressed — the same look, not the same size — or pages load
 * slowly"). These tests decode what was actually uploaded and check it is the
 * framed part, at the kind's size, as WebP.
 */
const PHOTO = '/api/files/companies/4/images/operators/6b1f8f2e-2b1c-4c1e-9a7a-3f0b9d2c1e44.png';
const MACHINE = '/api/files/companies/4/images/machines/80e8bcb4-c6f7-4f2e-a3aa-3d0a4f4a4cc1.png';
const LOGO = '/api/files/companies/4/images/company/1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f.png';
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

/* ── test pictures ─────────────────────────────────────────── */

function pngFile(width: number, height: number, channels: 3 | 4, pixel: (x: number, y: number) => number[]): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let x = 0xffffffff; for (const b of buf) x = table[(x ^ b) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const stride = width * channels + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = pixel(x, y);
    for (let c = 0; c < channels; c++) raw[y * stride + 1 + x * channels + c] = p[c];
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const RED = [220, 30, 40], GREEN = [30, 170, 70], BLUE = [40, 60, 200], NAVY = [43, 57, 144];
/** 1200 × 900: red, green and blue thirds, left to right. */
const bands = () => pngFile(1200, 900, 3, x => (x < 400 ? RED : x < 800 ? GREEN : BLUE));
/** A logo: a navy square on a clear background. */
const logo = () => pngFile(600, 600, 4, (x, y) => (x >= 150 && x < 450 && y >= 150 && y < 450 ? [...NAVY, 255] : [0, 0, 0, 0]));

/** A phone camera's photo: 4032 × 3024 JPEG with detail and sensor noise, written by the browser itself. */
async function phonePhoto(page: any): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 4032; canvas.height = 3024;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, 3024);
    sky.addColorStop(0, '#9cc3e6'); sky.addColorStop(1, '#5b6b7a');
    g.fillStyle = sky; g.fillRect(0, 0, 4032, 3024);
    g.fillStyle = '#d7dde4'; g.fillRect(900, 700, 2200, 1700);           // the machine
    g.fillStyle = '#2b3990'; g.fillRect(1100, 900, 1200, 900);            // its door window
    g.fillStyle = '#f4b400'; g.fillRect(2450, 950, 450, 1100);            // its panel
    const image = g.getImageData(0, 0, 4032, 3024);
    for (let i = 0; i < image.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 18;
      image.data[i] += n; image.data[i + 1] += n; image.data[i + 2] += n;
    }
    g.putImageData(image, 0, 0);
    const blob: Blob = await new Promise(resolve => canvas.toBlob(b => resolve(b!), 'image/jpeg', 0.92));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  });
  return Buffer.from(base64, 'base64');
}

/* ── what was uploaded ─────────────────────────────────────── */

/** The file part of a multipart upload: its name, type and bytes. */
function filePart(request: any): { name: string; type: string; data: Buffer; fields: Record<string, string> } {
  const boundary = '--' + /boundary=(.+)$/.exec(request.headers()['content-type'])![1];
  const body: Buffer = request.postDataBuffer();
  const fields: Record<string, string> = {};
  let file: any = null;
  let start = body.indexOf(boundary);
  while (start !== -1) {
    const next = body.indexOf(boundary, start + boundary.length);
    if (next === -1) break;
    const part = body.subarray(start + boundary.length + 2, next - 2);
    const split = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, split).toString();
    const data = part.subarray(split + 4);
    const name = /name="([^"]+)"/.exec(head)?.[1] || '';
    if (/filename="/.test(head)) file = { name: /filename="([^"]*)"/.exec(head)![1], type: /Content-Type: (\S+)/i.exec(head)![1], data };
    else fields[name] = data.toString();
    start = next;
  }
  return { ...file, fields };
}

/** Decodes the uploaded picture in the browser; pixels at points given as 0…1 of its width and height. */
async function decode(page: any, data: Buffer, type: string, points: [number, number][]) {
  return page.evaluate(async ([b64, mime, at]: [string, string, [number, number][]]) => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const g = canvas.getContext('2d')!;
    g.drawImage(bitmap, 0, 0);
    const pixels = at.map(([x, y]) => Array.from(g.getImageData(Math.round(x * (bitmap.width - 1)), Math.round(y * (bitmap.height - 1)), 1, 1).data));
    return { width: bitmap.width, height: bitmap.height, pixels };
  }, [data.toString('base64'), type, points]);
}

/** The colour a pixel is closest to, by name. */
function colour(pixel: number[]): string {
  if (pixel[3] !== undefined && pixel[3] < 20) return 'clear';
  const named: Record<string, number[]> = { red: RED, green: GREEN, blue: BLUE, navy: NAVY, white: [255, 255, 255] };
  let best = '', distance = Infinity;
  for (const [name, c] of Object.entries(named)) {
    const d = Math.hypot(pixel[0] - c[0], pixel[1] - c[1], pixel[2] - c[2]);
    if (d < distance) { best = name; distance = d; }
  }
  return distance < 60 ? best : `other(${pixel.join(',')})`;
}

/** The colour at the middle of a preview canvas, as the dialog drew it. */
const previewMiddle = (page: any, label: string) => page.getByRole('img', { name: `Preview in the ${label}` }).evaluate((canvas: HTMLCanvasElement) =>
  Array.from(canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data));

/* ── the pages ─────────────────────────────────────────────── */

async function api(page: any) {
  const uploads: any[] = [];
  const saved: any[] = [];
  await page.route('**/api/**', (r: any) => r.fulfill(json({ status: 'success', success: true, data: [] })));
  await page.route('**/api/files/companies/4/images/**', (r: any) =>
    r.fulfill({ status: 200, contentType: 'image/png', body: pngFile(4, 4, 3, () => NAVY) }));
  await page.route(/\/api\/upload(\/(operators|company))?$/, (r: any) => {
    uploads.push(r.request());
    const url = r.request().url();
    return r.fulfill(json({ message: 'File uploaded successfully', fileUrl: url.endsWith('/company') ? LOGO : url.endsWith('/operators') ? PHOTO : MACHINE }, 201));
  });
  await page.route('**/api/operators*', (r: any) => {
    if (r.request().method() === 'POST') { saved.push(r.request().postDataJSON()); return r.fulfill(json({ status: 'success', data: { operator_id: 9 } })); }
    return r.fulfill(json({ success: true, data: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } }));
  });
  await page.route(/\/api\/shifts(\?.*)?$/, (r: any) => r.fulfill(json({ success: true, data: [{ id: 1, shift_name: 'DAY', start_time: '08:30', end_time: '20:30' }] })));
  return { uploads, saved };
}

async function operatorForm(page: any, width = 1400, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto('/operators');
  await page.getByRole('button', { name: 'Add Operator' }).click();
  const form = page.getByRole('dialog', { name: 'Create Operator' });
  await form.getByLabel('Operator name').fill('Saran Kumar');
  return form;
}

const cropDialog = (page: any, title: RegExp) => page.getByRole('dialog', { name: title });
const OPERATOR = /^Adjust the operator.s photo$/;

test.describe('framing a photo before it is uploaded', () => {
  test.beforeEach(async ({ page }) => { await seedAuth(page, { roles: ['COMPANY_ADMIN'], plant_id: 1 }); });

  test('an operator photo: framed in the circle, saved as 800 × 800 WebP — exactly the framed part', async ({ page }) => {
    const sent = await api(page);
    const form = await operatorForm(page);
    await form.locator('input[type=file]').setInputFiles({ name: 'saran.png', mimeType: 'image/png', buffer: bands() });

    const crop = cropDialog(page, OPERATOR);
    await expect(crop).toBeVisible();
    await expect(crop).toContainText('The circle is what lists show; the full photo view shows the whole square.');
    await expect(crop.locator('.pc-stage')).toBeFocused();                       // the keys work at once
    for (const label of ['Operators list', 'Machine page', 'Operator form']) await expect(crop.getByRole('img', { name: `Preview in the ${label}` })).toBeVisible();
    // what it will be saved as, with its real size once worked out
    await expect(crop.locator('.pc-facts')).toContainText(/Saved as 800 × 800 px · \d+ KB · the file you chose: \d+ KB/);
    expect(colour(await previewMiddle(page, 'Operators list'))).toBe('green');
    expect(sent.uploads).toHaveLength(0);                                       // nothing leaves before "Use photo"

    await crop.getByRole('button', { name: 'Use photo' }).click();
    await expect(crop).toHaveCount(0);
    await expect.poll(() => sent.uploads.length).toBe(1);
    const part = filePart(sent.uploads[0]);
    expect([part.name, part.type]).toEqual(['operator-photo.webp', 'image/webp']);
    const saved = await decode(page, part.data, part.type, [[0.02, 0.5], [0.5, 0.5], [0.98, 0.5]]);
    expect([saved.width, saved.height]).toEqual([800, 800]);
    expect(saved.pixels.map(colour)).toEqual(['red', 'green', 'blue']);       // the middle 900 × 900 of the 1200 × 900 photo

    await expect(form.locator('#opPhotoHint')).toHaveText(/Ready: 800 × 800 px · \d+ KB \(your file: \d+ KB\)\. Save to keep it\./);
    await expect(form.locator('.op-photo-frame img')).toHaveAttribute('src', /^blob:/);
    await form.getByLabel('Employee ID').fill('2107');
    await form.locator('#opShift').selectOption({ label: 'DAY (08:30 – 20:30)' });
    await form.getByRole('button', { name: 'Create operator' }).click();
    await expect.poll(() => sent.saved.length).toBe(1);
    expect(sent.saved[0]).toMatchObject({ operator_name: 'Saran Kumar', photo_url: PHOTO });
  });

  test('zoomed in and dragged: only that part is saved, at its own pixels, and it says it may look soft', async ({ page }) => {
    const sent = await api(page);
    const form = await operatorForm(page);
    await form.locator('input[type=file]').setInputFiles({ name: 'saran.png', mimeType: 'image/png', buffer: bands() });
    const crop = cropDialog(page, OPERATOR);
    const zoom = crop.getByRole('slider', { name: 'Zoom' });
    await zoom.fill('1000');                                                     // as far in as it goes: the green middle
    await expect(crop.locator('.pc-facts')).toContainText(/Saved as 11\d × 11\d px/);
    await expect(crop.getByText(/The part chosen is only 11\d × 11\d pixels, so it may look soft when shown large\./)).toBeVisible();
    expect(colour(await previewMiddle(page, 'Machine page'))).toBe('green');

    // dragged with the mouse: the photo follows, the frame now on the red third
    const box = (await crop.locator('canvas.pc-canvas').boundingBox())!;
    for (let i = 0; i < 3; i++) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 300, box.y + box.height / 2, { steps: 6 });
      await page.mouse.up();
    }
    await expect.poll(async () => colour(await previewMiddle(page, 'Machine page'))).toBe('red');

    await crop.getByRole('button', { name: 'Use photo' }).click();
    await expect.poll(() => sent.uploads.length).toBe(1);
    const part = filePart(sent.uploads[0]);
    const saved = await decode(page, part.data, part.type, [[0, 0], [0.5, 0.5], [1, 1]]);
    expect(saved.width).toBeLessThan(120);                                      // never enlarged to 800
    expect(saved.pixels.map(colour)).toEqual(['red', 'red', 'red']);
  });

  test('the keys move and zoom it; Rotate turns it a quarter; Reset puts it back', async ({ page }) => {
    const sent = await api(page);
    const form = await operatorForm(page);
    await form.locator('input[type=file]').setInputFiles({ name: 'saran.png', mimeType: 'image/png', buffer: bands() });
    const crop = cropDialog(page, OPERATOR);
    const zoom = crop.getByRole('slider', { name: 'Zoom' });
    await expect(crop.locator('.pc-stage')).toBeFocused();
    await page.keyboard.type('++');                                             // "+" twice: 1.1 × 1.1
    await expect(zoom).toHaveAttribute('aria-valuetext', /^12\d %$/);
    expect(Number(await zoom.inputValue())).toBeGreaterThan(0);
    await page.keyboard.press('Shift+ArrowRight');                              // and the arrows move it
    await page.keyboard.press('-');
    await crop.getByRole('button', { name: 'Reset' }).click();
    await expect(zoom).toHaveValue('0');

    // a quarter turn clockwise: the red left third is now along the top
    await crop.getByRole('button', { name: 'Rotate' }).click();
    await expect.poll(async () => colour(await previewMiddle(page, 'Operator form'))).toBe('green');
    await crop.getByRole('button', { name: 'Use photo' }).click();
    await expect.poll(() => sent.uploads.length).toBe(1);
    const part = filePart(sent.uploads[0]);
    const saved = await decode(page, part.data, part.type, [[0.5, 0.02], [0.5, 0.5], [0.5, 0.98], [0.02, 0.5]]);
    expect([saved.width, saved.height]).toEqual([800, 800]);
    expect(saved.pixels.map(colour)).toEqual(['red', 'green', 'blue', 'green']);
  });

  test('a phone photo of a machine (4032 × 3024 JPEG): saved as 1600 × 1200 WebP, a small part of its size', async ({ page }) => {
    const sent = await api(page);
    await page.route(/\/api\/master\/plants(\?.*)?$/, (r: any) => r.fulfill(json({ data: [{ id: 1, plant_name: 'Main plant' }] })));
    await page.route(/\/api\/lines(\?.*)?$/, (r: any) => r.fulfill(json({ data: [{ id: 3, plant_id: 1, name: 'Line 3' }] })));
    await page.route('**/api/machines**', (r: any) => r.fulfill(json({ success: true, data: [], total: 0 })));
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto('/machines');
    const photo = await phonePhoto(page);
    expect(photo.length).toBeGreaterThan(1_000_000);                            // like a real one: megabytes

    await page.getByRole('button', { name: 'New Machine' }).click();
    const form = page.getByRole('dialog', { name: 'Create Machine' });
    await form.locator('input[type=file]').setInputFiles({ name: 'IMG_2041.jpg', mimeType: 'image/jpeg', buffer: photo });
    const crop = cropDialog(page, /^Adjust the machine photo$/);
    await expect(crop).toContainText('Only what is inside the frame is kept.');
    for (const label of ['Machines list', 'Live Dashboard card', 'Machine page']) await expect(crop.getByRole('img', { name: `Preview in the ${label}` })).toBeVisible();
    await expect(crop.locator('.pc-facts')).toContainText(/Saved as 1600 × 1200 px · \d+ KB · the file you chose: \d\.\d MB/);
    await crop.getByRole('button', { name: 'Use photo' }).click();

    await expect.poll(() => sent.uploads.length).toBe(1);
    const part = filePart(sent.uploads[0]);
    expect([part.name, part.type, part.fields['plant_id']]).toEqual(['machine-photo.webp', 'image/webp', '1']);
    const saved = await decode(page, part.data, part.type, [[0.5, 0.5]]);
    expect([saved.width, saved.height]).toEqual([1600, 1200]);
    expect(part.data.length).toBeLessThan(photo.length / 4);                    // the same look, a fraction of the size
    expect(part.data.length).toBeLessThan(700 * 1024);
    await expect(form.locator('#mfImageHint')).toHaveText(/Ready: 1600 × 1200 px · \d+ KB \(your file: \d\.\d MB\)\. Save to keep it\./);
  });

  test('the company picture keeps its clear background and shows in the top bar', async ({ page }) => {
    const sent = await api(page);
    const picture: any[] = [];
    await page.route('**/api/auth/profile*', (r: any) => r.fulfill(json({ success: true, data: { id: 1, username: 'Ponni Engineering', company_name: 'Ponni Engineering', company_logo_url: null } })));
    await page.route('**/api/auth/me*', (r: any) => r.fulfill(json({ success: true, data: { id: 1, username: 'Ponni Engineering', company_name: 'Ponni Engineering', company_logo_url: null } })));
    await page.route('**/api/companies/me/picture', (r: any) => { picture.push(r.request().postDataJSON()); return r.fulfill(json({ success: true, data: { logo_url: r.request().postDataJSON().logo_url } })); });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/profile');
    const card = page.getByRole('region', { name: 'Company picture' });
    await card.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logo() });

    const crop = cropDialog(page, /^Adjust the company picture$/);
    for (const label of ['Top bar', 'My Profile']) await expect(crop.getByRole('img', { name: `Preview in the ${label}` })).toBeVisible();
    await expect(crop.locator('.pc-facts')).toContainText(/Saved as 512 × 512 px/);
    await crop.getByRole('button', { name: 'Use picture' }).click();
    await expect(page.getByText('Company picture updated')).toBeVisible();
    const part = filePart(sent.uploads[0]);
    expect(part.name).toBe('company-picture.webp');
    const saved = await decode(page, part.data, part.type, [[0.02, 0.02], [0.5, 0.5]]);
    expect([saved.width, saved.height]).toEqual([512, 512]);
    expect(saved.pixels.map(colour)).toEqual(['clear', 'navy']);
    expect(picture).toEqual([{ logo_url: LOGO }]);
    await expect(card.getByText(/Saved: 512 × 512 px · \d+ KB/)).toBeVisible();
    await expect(page.locator('img.hdr-company-picture')).toHaveAttribute('src', /^blob:/);
  });

  test('Cancel or Escape leaves the photo as it was, and the form stays open', async ({ page }) => {
    const sent = await api(page);
    const form = await operatorForm(page);
    const input = form.locator('input[type=file]');
    await input.setInputFiles({ name: 'saran.png', mimeType: 'image/png', buffer: bands() });
    await expect(cropDialog(page, OPERATOR)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(cropDialog(page, OPERATOR)).toHaveCount(0);
    await expect(form).toBeVisible();                                           // Escape closed the framing only
    await expect(form.locator('.op-photo-initials')).toHaveText('SK');

    await input.setInputFiles({ name: 'saran.png', mimeType: 'image/png', buffer: bands() });
    await cropDialog(page, OPERATOR).getByRole('button', { name: 'Cancel' }).click();
    await expect(cropDialog(page, OPERATOR)).toHaveCount(0);
    await expect(form).toBeVisible();
    expect(sent.uploads).toHaveLength(0);
  });

  test('a file that cannot be used says why, and nothing is uploaded', async ({ page }) => {
    const sent = await api(page);
    const form = await operatorForm(page);
    const input = form.locator('input[type=file]');
    await input.setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await expect(form.getByRole('alert')).toHaveText('Choose a JPG, PNG or WebP picture.');
    await input.setInputFiles({ name: 'huge.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(32 * 1024 * 1024) });
    await expect(form.getByRole('alert')).toHaveText('This file is 32.0 MB. Choose a picture up to 30 MB.');
    await expect(cropDialog(page, OPERATOR)).toHaveCount(0);

    // named .png but not a picture: the framing says so, and Use is off
    await input.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not a picture at all') });
    const crop = cropDialog(page, OPERATOR);
    await expect(crop.getByRole('alert')).toHaveText('This file could not be opened as a picture. Choose another JPG, PNG or WebP.');
    await expect(crop.getByRole('button', { name: 'Use photo' })).toBeDisabled();
    await crop.getByRole('button', { name: 'Cancel' }).click();
    expect(sent.uploads).toHaveLength(0);
  });

  test('on a phone the framing fits the screen and works with a finger', async ({ page }) => {
    const sent = await api(page);
    const form = await operatorForm(page, 390, 844);
    await form.locator('input[type=file]').setInputFiles({ name: 'saran.png', mimeType: 'image/png', buffer: bands() });
    const crop = cropDialog(page, OPERATOR);
    const stage = crop.locator('canvas.pc-canvas');
    await expect(stage).toBeVisible();
    const box = (await stage.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    const use = crop.getByRole('button', { name: 'Use photo' });
    await expect(use).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await use.click();
    await expect.poll(() => sent.uploads.length).toBe(1);
    const part = filePart(sent.uploads[0]);
    expect((await decode(page, part.data, part.type, [[0.5, 0.5]])).width).toBe(800);
  });
});
