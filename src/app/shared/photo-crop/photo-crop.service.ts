import { Injectable, signal } from '@angular/core';
import { PHOTO_SPECS, PhotoKind, PhotoSpec, formatBytes } from './photo-crop.specs';

/** The adjusted photo, ready to upload. */
export interface CroppedPhoto {
  /** WebP (or JPEG / PNG), named for its kind: "operator-photo.webp" */
  file: File;
  width: number;
  height: number;
  /** the chosen file's own size, to say how much smaller the saved one is */
  originalBytes: number;
}

/** "800 × 800 px · 61 KB (your file: 4.2 MB)" — shown by the form after the upload. */
export function croppedNote(photo: CroppedPhoto): string {
  const own = photo.originalBytes > 0 ? ` (your file: ${formatBytes(photo.originalBytes)})` : '';
  return `${photo.width} × ${photo.height} px · ${formatBytes(photo.file.size)}${own}`;
}

export interface PendingCrop {
  file: File;
  spec: PhotoSpec;
  finish(result: CroppedPhoto | null): void;
}

/*
 * Every picture the app keeps is adjusted before it is uploaded (3 Dec 2026,
 * the user: "crop like WhatsApp — show exactly what was chosen — and compress
 * a high-resolution photo so pages do not load slowly"): the operator's photo,
 * the machine photo and the company picture. Drawn once, by
 * PhotoCropComponent in the main layout, over whatever form asked:
 *
 *   const photo = await this.crop.open(file, 'operator');
 *   if (photo) upload(photo.file);          // null: the person cancelled
 *
 * One at a time: opening another cancels the first.
 */
@Injectable({ providedIn: 'root' })
export class PhotoCropService {
  readonly pending = signal<PendingCrop | null>(null);

  open(file: File, kind: PhotoKind): Promise<CroppedPhoto | null> {
    this.pending()?.finish(null);
    return new Promise<CroppedPhoto | null>(resolve => {
      let done = false;
      const entry: PendingCrop = {
        file,
        spec: PHOTO_SPECS[kind],
        finish: result => {
          if (done) return;
          done = true;
          if (this.pending() === entry) this.pending.set(null);
          resolve(result);
        }
      };
      this.pending.set(entry);
    });
  }

  /** Signed out or the layout went: nothing is left waiting. */
  cancel(): void {
    this.pending()?.finish(null);
  }
}
