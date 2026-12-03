/*
 * The arithmetic of adjusting a photo, kept apart from the canvas so it can be
 * tested on its own. As in WhatsApp, the frame stays still and the photo moves
 * and scales beneath it; the photo always covers the whole frame, so nothing
 * empty is ever saved.
 *
 * "Source" is the photo at its own full resolution, turned the way the person
 * turned it: a point in it is in the photo's own pixels. The view says how
 * large the photo is drawn (zoom: screen pixels per photo pixel) and which
 * photo point sits at the frame's centre (cx, cy).
 */
export interface Size { width: number; height: number; }
export interface Rect { x: number; y: number; width: number; height: number; }
export interface View { zoom: number; cx: number; cy: number; }
/** Turned clockwise, in quarter turns. */
export type Rotation = 0 | 90 | 180 | 270;

/** Zoomed in so far that fewer than this many photo pixels fill the frame is never useful. */
export const MIN_CROP_PIXELS = 48;
/** At most this many times the smallest zoom (the whole photo across the frame). */
export const MAX_ZOOM_FACTOR = 8;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** The photo's size once turned. */
export function turned(size: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270 ? { width: size.height, height: size.width } : { ...size };
}

/** The least zoom: the photo just covers the frame. */
export function minZoom(source: Size, frame: Size): number {
  return Math.max(frame.width / source.width, frame.height / source.height);
}

/** The most zoom: eight times the least, and never fewer than MIN_CROP_PIXELS across the frame. */
export function maxZoom(source: Size, frame: Size): number {
  const least = minZoom(source, frame);
  return Math.max(least, Math.min(least * MAX_ZOOM_FACTOR, frame.width / MIN_CROP_PIXELS));
}

/** A view the photo can take: zoom within its range, and the frame always on the photo. */
export function clampView(view: View, source: Size, frame: Size): View {
  const zoom = clamp(view.zoom, minZoom(source, frame), maxZoom(source, frame));
  const halfWidth = frame.width / zoom / 2, halfHeight = frame.height / zoom / 2;
  return {
    zoom,
    cx: clamp(view.cx, halfWidth, source.width - halfWidth),
    cy: clamp(view.cy, halfHeight, source.height - halfHeight)
  };
}

/** The starting view: the whole photo across the frame, centred. */
export function fitView(source: Size, frame: Size): View {
  return clampView({ zoom: minZoom(source, frame), cx: source.width / 2, cy: source.height / 2 }, source, frame);
}

/** The part of the photo inside the frame, in the photo's own pixels: what is saved. */
export function cropRect(view: View, frame: Size): Rect {
  const width = frame.width / view.zoom, height = frame.height / view.zoom;
  return { x: view.cx - width / 2, y: view.cy - height / 2, width, height };
}

/** The part of the photo a box of `size` screen pixels shows, centred on the frame. */
export function visibleRect(view: View, size: Size): Rect {
  return cropRect(view, size);
}

/** The photo dragged by (dx, dy) screen pixels: it follows the finger. */
export function pan(view: View, dx: number, dy: number, source: Size, frame: Size): View {
  return clampView({ zoom: view.zoom, cx: view.cx - dx / view.zoom, cy: view.cy - dy / view.zoom }, source, frame);
}

/**
 * Zoomed to `zoom`, keeping the photo point under (px, py) where it is —
 * (px, py) in screen pixels from the frame's centre (the cursor, the middle of
 * a pinch, or 0,0 for the zoom buttons).
 */
export function zoomAt(view: View, zoom: number, px: number, py: number, source: Size, frame: Size): View {
  const next = clamp(zoom, minZoom(source, frame), maxZoom(source, frame));
  const sx = view.cx + px / view.zoom, sy = view.cy + py / view.zoom;
  return clampView({ zoom: next, cx: sx - px / next, cy: sy - py / next }, source, frame);
}

/** A quarter turn clockwise: the same point stays at the frame's centre where it still fits. */
export function rotateClockwise(view: View, rotation: Rotation, original: Size, frame: Size): { view: View; rotation: Rotation; source: Size } {
  const before = turned(original, rotation);
  const next = ((rotation + 90) % 360) as Rotation;
  const source = turned(original, next);
  // (x, y) in the photo before the turn is (height − y, x) after it; the turned photo
  // may need more zoom to cover a frame that is not square, which clampView gives it
  const moved = { zoom: view.zoom, cx: before.height - view.cy, cy: view.cx };
  return { rotation: next, source, view: clampView(moved, source, frame) };
}

/** The saved picture's size: the chosen area's own pixels, no more than the kind's maximum, in the frame's shape. */
export function outputSize(crop: Rect, aspect: number, maxWidth: number, maxHeight: number): Size {
  const scale = Math.min(1, maxWidth / crop.width, maxHeight / crop.height);
  const width = Math.max(1, Math.round(crop.width * scale));
  return { width, height: Math.max(1, Math.round(width / aspect)) };
}

/** Zoom as a 0…1 slider position, on a log scale so each step feels the same. */
export function zoomToSlider(zoom: number, source: Size, frame: Size): number {
  const low = minZoom(source, frame), high = maxZoom(source, frame);
  if (high <= low) return 0;
  return clamp(Math.log(zoom / low) / Math.log(high / low), 0, 1);
}

export function sliderToZoom(position: number, source: Size, frame: Size): number {
  const low = minZoom(source, frame), high = maxZoom(source, frame);
  return low * Math.pow(high / low, clamp(position, 0, 1));
}

/** The rect of `rect` trimmed to `aspect` around its centre, as a round avatar (object-fit: cover) shows it. */
export function coverRect(rect: Rect, aspect: number): Rect {
  const own = rect.width / rect.height;
  if (Math.abs(own - aspect) < 1e-6) return { ...rect };
  if (own > aspect) {
    const width = rect.height * aspect;
    return { x: rect.x + (rect.width - width) / 2, y: rect.y, width, height: rect.height };
  }
  const height = rect.width / aspect;
  return { x: rect.x, y: rect.y + (rect.height - height) / 2, width: rect.width, height };
}

/** Where a picture of `aspect` sits whole inside a box (object-fit: contain), in the box's pixels. */
export function containBox(box: Size, aspect: number): Rect {
  const own = box.width / box.height;
  if (own > aspect) {
    const width = box.height * aspect;
    return { x: (box.width - width) / 2, y: 0, width, height: box.height };
  }
  const height = box.width / aspect;
  return { x: 0, y: (box.height - height) / 2, width: box.width, height };
}
