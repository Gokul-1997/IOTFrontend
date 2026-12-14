import { PhotoPreview, PhotoSpec, PHOTO_INPUT_MAX_PIXELS, PHOTO_UPLOAD_MAX_BYTES } from './photo-crop.specs';
import { Rect, Rotation, Size, View, containBox, coverRect, outputSize, visibleRect } from './photo-crop.geometry';

/*
 * The drawing side of adjusting a photo: opening the chosen file, drawing the
 * adjusting view and the small previews, and writing the saved picture. All
 * three draw through drawRegion, so what is seen is exactly what is saved.
 */

/** One copy of the photo: the original, or a smaller one made from it. */
export interface PhotoLevel {
  image: CanvasImageSource;
  width: number;
  height: number;
  /** its pixels per original pixel: 1, ½, ¼ … */
  scale: number;
}

export interface LoadedPhoto {
  /** the original's size, upright as the camera meant it (the browser applies the EXIF turn) */
  size: Size;
  /** largest first */
  levels: PhotoLevel[];
  release(): void;
}

export interface EncodedPhoto {
  blob: Blob;
  width: number;
  height: number;
}

/** A message for the person: the file cannot be opened, or the picture cannot be written. */
export class PhotoCropError extends Error {}

/** The largest canvas iOS Safari will draw (16.7 megapixels). */
const MAX_CANVAS_PIXELS = 16_777_216;
/** Smaller copies stop here: enough for the adjusting view and the previews. */
const SMALLEST_LEVEL = 600;
/** WebP at this quality keeps a photo looking as it did at a fraction of its size. */
const QUALITIES = [0.86, 0.78, 0.7];

const NOT_A_PICTURE = 'This file could not be opened as a picture. Choose another JPG, PNG or WebP.';

/**
 * Opens the chosen file and makes smaller copies of it, each half the last.
 * A large reduction is then always drawn from the nearest copy (never more
 * than half at once), which keeps it as sharp as the original.
 */
export async function loadPhoto(file: Blob): Promise<LoadedPhoto> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.decoding = 'async';
  const canvases: HTMLCanvasElement[] = [];
  const release = () => {
    URL.revokeObjectURL(url);
    image.removeAttribute('src');
    for (const canvas of canvases) { canvas.width = 0; canvas.height = 0; }   // Safari frees canvas memory only this way
  };
  try {
    image.src = url;
    await image.decode();
  } catch {
    release();
    throw new PhotoCropError(NOT_A_PICTURE);
  }
  const width = image.naturalWidth, height = image.naturalHeight;
  if (!width || !height) { release(); throw new PhotoCropError(NOT_A_PICTURE); }
  if (width * height > PHOTO_INPUT_MAX_PIXELS) {
    release();
    throw new PhotoCropError(`This picture is ${width} × ${height} pixels, too large to open here. Choose one up to 64 megapixels.`);
  }

  const levels: PhotoLevel[] = [{ image, width, height, scale: 1 }];
  let previous = levels[0];
  while (Math.max(previous.width, previous.height) > SMALLEST_LEVEL) {
    let scale = previous.scale / 2;
    if (width * height * scale * scale > MAX_CANVAS_PIXELS) scale = Math.sqrt(MAX_CANVAS_PIXELS / (width * height)) * 0.99;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) break;                      // out of canvas memory: work from the copies there are
    canvases.push(canvas);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(previous.image, 0, 0, canvas.width, canvas.height);
    previous = { image: canvas, width: canvas.width, height: canvas.height, scale: canvas.width / width };
    levels.push(previous);
  }
  return { size: { width, height }, levels, release };
}

/**
 * Draws the part `region` of the photo — in the turned photo's own pixels —
 * into the box `out` of the canvas. `ground` fills the photo's own area first
 * (white for a photo, so a see-through PNG looks as it will be saved).
 */
export function drawRegion(context: CanvasRenderingContext2D, photo: LoadedPhoto, rotation: Rotation,
                           region: Rect, out: Rect, ground?: string): void {
  const k = out.width / region.width;                 // canvas pixels per photo pixel
  let level = photo.levels[0];
  // the smallest copy that still has at least the pixels drawn
  for (const candidate of photo.levels) if (candidate.scale >= k) level = candidate;
  const { width, height } = photo.size;
  context.save();
  context.beginPath();
  context.rect(out.x, out.y, out.width, out.height);
  context.clip();
  context.translate(out.x, out.y);
  context.scale(k, k);
  context.translate(-region.x, -region.y);
  if (rotation === 90) { context.translate(height, 0); context.rotate(Math.PI / 2); }
  else if (rotation === 180) { context.translate(width, height); context.rotate(Math.PI); }
  else if (rotation === 270) { context.translate(0, width); context.rotate(-Math.PI / 2); }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  if (ground) { context.fillStyle = ground; context.fillRect(0, 0, width, height); }
  context.drawImage(level.image, 0, 0, level.width, level.height, 0, 0, width, height);
  context.restore();
}

/** Sizes a canvas for crisp drawing on this screen; returns its pixel size. */
function sharpCanvas(canvas: HTMLCanvasElement, size: Size): { context: CanvasRenderingContext2D; ratio: number } | null {
  const ratio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
  const width = Math.round(size.width * ratio), height = Math.round(size.height * ratio);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.setTransform(1, 0, 0, 1, 0, 0);
  return { context, ratio };
}

/**
 * The adjusting view: the photo as zoomed and moved, darkened outside the
 * frame. A round kind shows its circle, and the square around it a little
 * lighter: that part is kept too, and shows in the full photo view.
 */
export function drawStage(canvas: HTMLCanvasElement, photo: LoadedPhoto, rotation: Rotation, view: View,
                          stage: Size, frame: Size, spec: PhotoSpec, guides: boolean): void {
  const sharp = sharpCanvas(canvas, stage);
  if (!sharp) return;
  const { context, ratio } = sharp;
  context.fillStyle = '#0b1220';
  context.fillRect(0, 0, canvas.width, canvas.height);
  drawRegion(context, photo, rotation, visibleRect(view, stage), { x: 0, y: 0, width: canvas.width, height: canvas.height },
             spec.keepAlpha ? undefined : '#ffffff');

  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const x = (stage.width - frame.width) / 2, y = (stage.height - frame.height) / 2;
  const cx = stage.width / 2, cy = stage.height / 2;
  context.beginPath();
  context.rect(0, 0, stage.width, stage.height);
  context.rect(x, y, frame.width, frame.height);
  context.fillStyle = 'rgba(2, 6, 23, 0.66)';
  context.fill('evenodd');
  if (spec.round) {
    context.beginPath();
    context.rect(x, y, frame.width, frame.height);
    context.arc(cx, cy, frame.width / 2, 0, Math.PI * 2);
    context.fillStyle = 'rgba(2, 6, 23, 0.34)';
    context.fill('evenodd');
    context.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    context.lineWidth = 1;
    context.strokeRect(x + 0.5, y + 0.5, frame.width - 1, frame.height - 1);
    context.beginPath();
    context.arc(cx, cy, frame.width / 2 - 1, 0, Math.PI * 2);
    context.strokeStyle = '#ffffff';
    context.lineWidth = 2;
    context.stroke();
  } else {
    context.strokeStyle = '#ffffff';
    context.lineWidth = 2;
    context.strokeRect(x + 1, y + 1, frame.width - 2, frame.height - 2);
  }
  if (guides) {
    // thirds, while the photo is moved: where the eye goes
    context.beginPath();
    for (const part of [1 / 3, 2 / 3]) {
      context.moveTo(x + frame.width * part, y); context.lineTo(x + frame.width * part, y + frame.height);
      context.moveTo(x, y + frame.height * part); context.lineTo(x + frame.width, y + frame.height * part);
    }
    context.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    context.lineWidth = 1;
    context.stroke();
  }
}

/** A preview: the chosen area as the app will show it, at its real size. */
export function drawPreview(canvas: HTMLCanvasElement, photo: LoadedPhoto, rotation: Rotation, crop: Rect,
                            preview: PhotoPreview, spec: PhotoSpec, ground: string): void {
  const sharp = sharpCanvas(canvas, { width: preview.width, height: preview.height });
  if (!sharp) return;
  const { context } = sharp;
  context.fillStyle = ground;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const photoGround = spec.keepAlpha ? undefined : '#ffffff';
  if (preview.fit === 'cover') {
    drawRegion(context, photo, rotation, coverRect(crop, preview.width / preview.height),
               { x: 0, y: 0, width: canvas.width, height: canvas.height }, photoGround);
  } else {
    drawRegion(context, photo, rotation, crop, containBox({ width: canvas.width, height: canvas.height }, spec.aspect), photoGround);
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise(resolve => {
    try { canvas.toBlob(resolve, type, quality); } catch { resolve(null); }
  });
}

/** Whether any pixel is see-through: a logo on a clear background. */
export function hasTransparency(context: CanvasRenderingContext2D, width: number, height: number): boolean {
  const data = context.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

/**
 * The saved picture: the chosen area at its kind's size, as WebP. A browser
 * that cannot write WebP (Safari hands back a PNG instead) gives JPEG for a
 * photo and PNG for a logo with a clear background. Under the server's 5 MB
 * in any case — it is normally 50–300 KB.
 */
export async function encodePhoto(photo: LoadedPhoto, rotation: Rotation, crop: Rect, spec: PhotoSpec): Promise<EncodedPhoto> {
  const size = outputSize(crop, spec.aspect, spec.maxWidth, spec.maxHeight);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) throw new PhotoCropError('The photo could not be prepared. Close other tabs and try again.');
  try {
    drawRegion(context, photo, rotation, crop, { x: 0, y: 0, ...size }, spec.keepAlpha ? undefined : '#ffffff');
    for (const quality of QUALITIES) {
      const webp = await toBlob(canvas, 'image/webp', quality);
      let blob = webp?.type === 'image/webp' ? webp : null;
      if (!blob) {
        blob = spec.keepAlpha && hasTransparency(context, size.width, size.height)
          ? await toBlob(canvas, 'image/png')
          : await toBlob(canvas, 'image/jpeg', Math.min(0.9, quality + 0.02));
      }
      if (!blob) throw new PhotoCropError('The photo could not be prepared. Try again.');
      if (blob.size <= PHOTO_UPLOAD_MAX_BYTES) return { blob, ...size };
    }
    throw new PhotoCropError('The photo is still over 5 MB after compressing. Zoom in, or choose a smaller photo.');
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** The file name the server receives: "operator-photo.webp". */
export function fileNameFor(spec: PhotoSpec, type: string): string {
  const extension = type === 'image/webp' ? 'webp' : type === 'image/png' ? 'png' : 'jpg';
  return `${spec.fileName}.${extension}`;
}
