import { Injectable, signal } from '@angular/core';

/** One photo to show in full: the stored image and whose it is. */
export interface PhotoView {
  /** 'person' (an operator) or 'machine': the dialog's size, and the mark shown if the photo cannot load */
  kind: 'person' | 'machine';
  /** the stored image, exactly as the thumbnail has it (an /api/files/… reference or an older direct URL) */
  src: string | null | undefined;
  /** whose photo, as the dialog's title: "Saran", "VMC - 9 - M" */
  title: string | null | undefined;
  /** a second line under the title: "ID 2106", the machine's model */
  subtitle?: string | null;
}

export interface OpenPhoto extends PhotoView {
  src: string;
  title: string;
}

/*
 * A photo in full, the same way on every page (3 Dec 2026, the user: the
 * operator's photo and the machine's photo on the machine's own page, and the
 * thumbnails in the Machines and Operators lists — "click the image to show
 * it in full"). Drawn once, by PhotoViewerComponent in the main layout, in the
 * dialog card every page uses; core/ui/dialog-a11y.ts gives it focus, Escape
 * and the return of focus to the thumbnail that opened it.
 *
 * The thumbnail itself is the button:
 *
 *   <button type="button" class="photo-open" (click)="photos.open({ kind: 'machine', src: m.image_url, title: m.machine_serial_no })"
 *           [attr.aria-label]="'View the photo of ' + m.machine_serial_no" title="View photo">
 *     <img [appStoredImage]="m.image_url" alt="" class="machine-thumb" />
 *   </button>
 *
 * Only where there is a photo: a machine or operator without one has nothing
 * to open, and open() ignores an empty photo.
 */
@Injectable({ providedIn: 'root' })
export class PhotoViewerService {
  readonly current = signal<OpenPhoto | null>(null);

  open(view: PhotoView): void {
    const src = String(view?.src ?? '').trim();
    if (!src) return;
    const title = String(view.title ?? '').trim();
    const subtitle = String(view.subtitle ?? '').trim();
    this.current.set({
      kind: view.kind === 'machine' ? 'machine' : 'person',
      src,
      title: title && title !== '--' ? title : view.kind === 'machine' ? 'Machine' : 'Operator',
      subtitle: subtitle || null
    });
  }

  close(): void {
    if (this.current()) this.current.set(null);
  }
}
