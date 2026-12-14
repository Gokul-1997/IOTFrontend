/*
 * What each kind of picture is cut to and saved as (3 Dec 2026, the user:
 * "crop it like WhatsApp, so what is shown is exactly what was chosen", and
 * "a high-resolution photo must be compressed: the same look, not the same
 * size, or pages load slowly").
 *
 *   operator photo   a square, shown in circles (lists, the machine page)   800 × 800 at most
 *   company picture  a square, shown in a circle in the top bar              512 × 512 at most, transparency kept
 *   machine photo    4 : 3 landscape — a phone photo's own shape — shown
 *                    whole on the dashboards and the machine page           1600 × 1200 at most
 *
 * The maximum is the largest the picture is ever drawn (the full photo view
 * on a sharp screen); a smaller chosen area is saved at its own pixels, never
 * enlarged. Saved as WebP (or JPEG / PNG where a browser cannot write WebP),
 * which keeps a phone photo of 3–12 MB to some 50–300 KB with no visible loss.
 */
export type PhotoKind = 'operator' | 'machine' | 'company';

/** A small copy of the result as the app shows it, drawn while the photo is adjusted. */
export interface PhotoPreview {
  label: string;
  /** CSS pixels, the size it is shown at */
  width: number;
  height: number;
  round: boolean;
  /** 'cover' fills the box and trims the sides, as a round avatar does; 'contain' shows it whole */
  fit: 'cover' | 'contain';
}

export interface PhotoSpec {
  kind: PhotoKind;
  /** width ÷ height of the frame and of the saved picture */
  aspect: number;
  /** shown in a circle wherever it appears small */
  round: boolean;
  maxWidth: number;
  maxHeight: number;
  /** keep a clear background (a logo); a photo gets a white one */
  keepAlpha: boolean;
  title: string;
  /** "operator's photo" — for messages */
  noun: string;
  /** the uploaded file's name, before its extension */
  fileName: string;
  previews: PhotoPreview[];
}

export const PHOTO_SPECS: Record<PhotoKind, PhotoSpec> = {
  operator: {
    kind: 'operator', aspect: 1, round: true, maxWidth: 800, maxHeight: 800, keepAlpha: false,
    title: 'Adjust the operator’s photo', noun: 'photo', fileName: 'operator-photo',
    previews: [
      { label: 'Operators list', width: 30, height: 30, round: true, fit: 'cover' },
      { label: 'Machine page', width: 48, height: 48, round: true, fit: 'cover' },
      { label: 'Operator form', width: 72, height: 72, round: true, fit: 'cover' }
    ]
  },
  company: {
    kind: 'company', aspect: 1, round: true, maxWidth: 512, maxHeight: 512, keepAlpha: true,
    title: 'Adjust the company picture', noun: 'picture', fileName: 'company-picture',
    previews: [
      { label: 'Top bar', width: 36, height: 36, round: true, fit: 'cover' },
      { label: 'My Profile', width: 88, height: 88, round: true, fit: 'cover' }
    ]
  },
  machine: {
    kind: 'machine', aspect: 4 / 3, round: false, maxWidth: 1600, maxHeight: 1200, keepAlpha: false,
    title: 'Adjust the machine photo', noun: 'photo', fileName: 'machine-photo',
    previews: [
      { label: 'Machines list', width: 30, height: 30, round: false, fit: 'cover' },
      { label: 'Live Dashboard card', width: 128, height: 96, round: false, fit: 'contain' },
      { label: 'Machine page', width: 192, height: 144, round: false, fit: 'contain' }
    ]
  }
};

/** What may be chosen: what the browser can open and the server keeps. */
export const PHOTO_INPUT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** A phone photo is 3–12 MB; it is made small before it is uploaded, so up to 30 MB may be chosen. */
export const PHOTO_INPUT_MAX_BYTES = 30 * 1024 * 1024;
/** Larger than this cannot be opened safely on a phone or tablet (48 MP phone cameras fit). */
export const PHOTO_INPUT_MAX_PIXELS = 64_000_000;
/** What the server keeps at most; the saved picture is far below it. */
export const PHOTO_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

/** Why a chosen file cannot be adjusted, or '' when it can. */
export function photoInputProblem(file: File | null | undefined): string {
  if (!file) return 'Choose a photo.';
  if (!PHOTO_INPUT_TYPES.includes(file.type)) return 'Choose a JPG, PNG or WebP picture.';
  if (!file.size) return 'This file is empty. Choose another picture.';
  if (file.size > PHOTO_INPUT_MAX_BYTES) return `This file is ${formatBytes(file.size)}. Choose a picture up to 30 MB.`;
  return '';
}

/** 812 bytes · 64 KB · 4.2 MB */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} bytes`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
