import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationStart, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs/operators';
import { NO_PERSON, NO_PHOTO, StoredImageDirective } from '../stored-image.directive';
import { PhotoViewerService } from './photo-viewer.service';

const pathOf = (url: string) => url.split(/[?#]/)[0];

/*
 * Draws PhotoViewerService's photo in full, in the same dialog card as every
 * other dialog. Placed once, in the main layout. A click outside the card,
 * Escape or × closes it (Escape and the focus come from core/ui/dialog-a11y.ts,
 * which presses the × and puts focus back on the thumbnail).
 *
 * It also closes when the page changes underneath it (back button, signed
 * out), so a photo never stays open over another page; a change to the
 * filters in the address bar alone is not a new page and leaves it open.
 */
@Component({
  selector: 'app-photo-viewer',
  standalone: true,
  imports: [CommonModule, StoredImageDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div *ngIf="photos.current() as v" class="ui-overlay" (click)="photos.close()">
      <div class="ui-dialog pv-dialog" [class.ui-dialog-sm]="v.kind === 'person'" [class.ui-dialog-lg]="v.kind === 'machine'"
           role="dialog" aria-modal="true" aria-labelledby="photoViewerTitle" (click)="$event.stopPropagation()">
        <div class="ui-dialog-header">
          <div class="min-w-0">
            <h2 id="photoViewerTitle" class="ui-dialog-title pv-text">{{ v.title }}</h2>
            <p *ngIf="v.subtitle" class="ui-dialog-subtitle pv-text">{{ v.subtitle }}</p>
          </div>
          <button type="button" class="ui-close" (click)="photos.close()" aria-label="Close the photo">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div class="ui-dialog-body pv-body">
          <img [appStoredImage]="v.src" [imageFallback]="v.kind === 'person' ? noPerson : noPhoto"
               [alt]="'Photo of ' + v.title" class="pv-image" />
        </div>
      </div>
    </div>
  `,
  styles: [`
    .pv-text { overflow-wrap: anywhere; }
    /* centred in the card, and in the full-height sheet a phone gets */
    .pv-body { display: flex; align-items: center; justify-content: center; min-height: 0; }
    /* as wide as the card, never taller than the screen allows: the whole photo, never cropped */
    .pv-image { display: block; width: 100%; height: auto; max-height: 70vh; max-height: 70dvh; object-fit: contain; border-radius: 10px; }
  `]
})
export class PhotoViewerComponent {
  readonly photos = inject(PhotoViewerService);
  readonly noPerson = NO_PERSON;
  readonly noPhoto = NO_PHOTO;

  constructor() {
    const router = inject(Router);
    router.events.pipe(
      filter((e): e is NavigationStart => e instanceof NavigationStart),
      filter(e => pathOf(e.url) !== pathOf(router.url)),
      takeUntilDestroyed()
    ).subscribe(() => this.photos.close());
    // signed out: the layout goes, and the photo must not be waiting when someone signs in
    inject(DestroyRef).onDestroy(() => this.photos.close());
  }
}
