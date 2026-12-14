import { PHOTO_SPECS, formatBytes, photoInputProblem } from './photo-crop.specs';
import { MAX_ZOOM_FACTOR, MIN_CROP_PIXELS, clampView, containBox, coverRect, cropRect, fitView, maxZoom, minZoom, outputSize,
         pan, rotateClockwise, sliderToZoom, turned, zoomAt, zoomToSlider } from './photo-crop.geometry';
import { PhotoCropService, croppedNote } from './photo-crop.service';
import { fileNameFor } from './photo-crop.canvas';

/*
 * Framing a photo before it is uploaded (3 Dec 2026, the user: "crop like
 * WhatsApp, so what shows is exactly what was chosen; compress a
 * high-resolution photo so pages do not load slowly"). The drawing is checked
 * in a real browser (e2e/photo-crop.spec.ts); this is the arithmetic.
 */
const square = { width: 280, height: 280 };
const wide = { width: 440, height: 330 };            // 4 : 3
const phone = { width: 4032, height: 3024 };          // a phone photo, 4 : 3 landscape
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

describe('what may be chosen', () => {
  const file = (type: string, size: number) => new File([new Uint8Array(Math.min(size, 8))], 'x', { type }) as File & { size: number };
  const sized = (type: string, size: number) => Object.defineProperty(file(type, size), 'size', { value: size });

  test('JPG, PNG and WebP up to 30 MB: a 12 MB phone photo is fine now', () => {
    expect(photoInputProblem(sized('image/jpeg', 12 * 1024 * 1024))).toBe('');
    expect(photoInputProblem(sized('image/png', 1000))).toBe('');
    expect(photoInputProblem(sized('image/webp', 1000))).toBe('');
  });

  test('says what is wrong with anything else', () => {
    expect(photoInputProblem(null)).toBe('Choose a photo.');
    expect(photoInputProblem(sized('image/gif', 1000))).toBe('Choose a JPG, PNG or WebP picture.');
    expect(photoInputProblem(sized('image/svg+xml', 1000))).toBe('Choose a JPG, PNG or WebP picture.');
    expect(photoInputProblem(sized('image/jpeg', 0))).toBe('This file is empty. Choose another picture.');
    expect(photoInputProblem(sized('image/jpeg', 31 * 1024 * 1024))).toBe('This file is 31.0 MB. Choose a picture up to 30 MB.');
  });

  test('sizes read as people say them', () => {
    expect(formatBytes(812)).toBe('812 bytes');
    expect(formatBytes(62_000)).toBe('61 KB');
    expect(formatBytes(4.2 * 1024 * 1024)).toBe('4.2 MB');
  });
});

describe('each kind’s frame and saved size', () => {
  test('a person and the company: a square shown in a circle; a machine: 4 : 3', () => {
    expect([PHOTO_SPECS.operator.aspect, PHOTO_SPECS.operator.round]).toEqual([1, true]);
    expect([PHOTO_SPECS.company.aspect, PHOTO_SPECS.company.round, PHOTO_SPECS.company.keepAlpha]).toEqual([1, true, true]);
    expect([PHOTO_SPECS.machine.aspect, PHOTO_SPECS.machine.round]).toEqual([4 / 3, false]);
  });

  test('a phone photo is saved at the kind’s size, never at the camera’s', () => {
    const whole = cropRect(fitView(phone, wide), wide);
    expect(outputSize(whole, 4 / 3, 1600, 1200)).toEqual({ width: 1600, height: 1200 });
    const face = cropRect(fitView(phone, square), square);
    expect(outputSize(face, 1, 800, 800)).toEqual({ width: 800, height: 800 });
  });

  test('a small chosen part is kept at its own pixels — never enlarged', () => {
    expect(outputSize({ x: 0, y: 0, width: 300, height: 300 }, 1, 800, 800)).toEqual({ width: 300, height: 300 });
    expect(outputSize({ x: 0, y: 0, width: 1, height: 1 }, 4 / 3, 1600, 1200)).toEqual({ width: 1, height: 1 });
  });

  test('the file the server receives is named for its kind and type', () => {
    expect(fileNameFor(PHOTO_SPECS.operator, 'image/webp')).toBe('operator-photo.webp');
    expect(fileNameFor(PHOTO_SPECS.machine, 'image/jpeg')).toBe('machine-photo.jpg');
    expect(fileNameFor(PHOTO_SPECS.company, 'image/png')).toBe('company-picture.png');
  });
});

describe('moving and zooming under the frame', () => {
  test('it starts with the photo just covering the frame, centred', () => {
    const view = fitView(phone, square);
    near(view.zoom, 280 / 3024);                       // the short side fills the circle
    expect([view.cx, view.cy]).toEqual([2016, 1512]);
    const crop = cropRect(view, square);
    near(crop.width, 3024); near(crop.height, 3024);
    near(crop.x, 504); near(crop.y, 0);
  });

  test('the frame never leaves the photo: dragging stops at its edges', () => {
    const view = fitView(phone, square);
    const far = pan(view, 100_000, 0, phone, square);  // dragged far to the right: the photo's left edge reaches the frame
    near(cropRect(far, square).x, 0);
    const down = pan(view, 0, -100_000, phone, square);
    near(cropRect(down, square).y, 0);                 // already full height: nowhere to go
  });

  test('the photo follows the finger', () => {
    const view = zoomAt(fitView(phone, square), 0.5, 0, 0, phone, square);
    const moved = pan(view, 10, 0, phone, square);
    near(moved.cx, view.cx - 10 / view.zoom);         // dragged right: the frame shows more of the left
  });

  test('zooming keeps the point under the cursor where it is', () => {
    const view = fitView(phone, square);
    const point = { x: 60, y: -40 };
    const before = { x: view.cx + point.x / view.zoom, y: view.cy + point.y / view.zoom };
    const zoomed = zoomAt(view, view.zoom * 2, point.x, point.y, phone, square);
    near(zoomed.cx + point.x / zoomed.zoom, before.x);
    near(zoomed.cy + point.y / zoomed.zoom, before.y);
  });

  test('zoom stays between covering the frame and eight times that (at least 48 photo pixels across)', () => {
    near(minZoom(phone, square), 280 / 3024);
    near(maxZoom(phone, square), (280 / 3024) * MAX_ZOOM_FACTOR);
    const tiny = { width: 100, height: 100 };
    near(maxZoom(tiny, square), 280 / MIN_CROP_PIXELS);
    near(clampView({ zoom: 0.0001, cx: 0, cy: 0 }, phone, square).zoom, minZoom(phone, square));
    near(clampView({ zoom: 99, cx: 0, cy: 0 }, phone, square).zoom, maxZoom(phone, square));
  });

  test('the zoom slider moves evenly, and back again', () => {
    expect(zoomToSlider(minZoom(phone, wide), phone, wide)).toBe(0);
    near(zoomToSlider(maxZoom(phone, wide), phone, wide), 1);
    near(zoomToSlider(sliderToZoom(0.37, phone, wide), phone, wide), 0.37);
  });
});

describe('turning a quarter at a time', () => {
  test('the photo turns clockwise and the same point stays in the middle', () => {
    const view = zoomAt(fitView(phone, square), 0.4, 0, 0, phone, square);
    const moved = pan(view, -200, 0, phone, square);
    const turnedOnce = rotateClockwise(moved, 0, phone, square);
    expect(turnedOnce.rotation).toBe(90);
    expect(turnedOnce.source).toEqual({ width: 3024, height: 4032 });
    near(turnedOnce.view.cx, 3024 - moved.cy);
    near(turnedOnce.view.cy, moved.cx);
  });

  test('four turns come back round; a portrait in a 4 : 3 frame is zoomed to still cover it', () => {
    let state = { view: fitView(phone, wide), rotation: 0 as 0 | 90 | 180 | 270 };
    for (let i = 0; i < 4; i++) state = rotateClockwise(state.view, state.rotation, phone, wide);
    expect(state.rotation).toBe(0);
    const portrait = rotateClockwise(fitView(phone, wide), 0, phone, wide);
    expect(turned(phone, 90)).toEqual({ width: 3024, height: 4032 });
    near(portrait.view.zoom, 440 / 3024);              // the narrow side now fills the frame's width
    const crop = cropRect(portrait.view, wide);
    expect(crop.x).toBeGreaterThanOrEqual(-1e-9);
    expect(crop.x + crop.width).toBeLessThanOrEqual(3024 + 1e-9);
  });
});

describe('the previews', () => {
  test('a round avatar shows the middle of the frame; a card shows it whole', () => {
    expect(coverRect({ x: 0, y: 0, width: 400, height: 300 }, 1)).toEqual({ x: 50, y: 0, width: 300, height: 300 });
    expect(coverRect({ x: 0, y: 0, width: 300, height: 300 }, 1)).toEqual({ x: 0, y: 0, width: 300, height: 300 });
    expect(containBox({ width: 128, height: 96 }, 4 / 3)).toEqual({ x: 0, y: 0, width: 128, height: 96 });
    expect(containBox({ width: 200, height: 96 }, 4 / 3)).toEqual({ x: 36, y: 0, width: 128, height: 96 });
  });
});

describe('PhotoCropService', () => {
  const file = new File(['x'], 'a.png', { type: 'image/png' });

  test('a form waits for the framed photo; Cancel gives null', async () => {
    const service = new PhotoCropService();
    const asked = service.open(file, 'operator');
    expect(service.pending()?.spec.kind).toBe('operator');
    service.pending()!.finish(null);
    await expect(asked).resolves.toBeNull();
    expect(service.pending()).toBeNull();
  });

  test('the framed photo goes back to the form that asked', async () => {
    const service = new PhotoCropService();
    const asked = service.open(file, 'machine');
    const result = { file: new File(['y'.repeat(188_000)], 'machine-photo.webp', { type: 'image/webp' }), width: 1600, height: 1200, originalBytes: 6_400_000 };
    service.pending()!.finish(result);
    await expect(asked).resolves.toBe(result);
    expect(croppedNote(result)).toBe('1600 × 1200 px · 184 KB (your file: 6.1 MB)');
  });

  test('one at a time: opening another cancels the first; signing out cancels all', async () => {
    const service = new PhotoCropService();
    const first = service.open(file, 'operator');
    const second = service.open(file, 'company');
    await expect(first).resolves.toBeNull();
    expect(service.pending()?.spec.kind).toBe('company');
    service.cancel();
    await expect(second).resolves.toBeNull();
  });
});
