import { Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { HeaderComponent } from '../header/header.component';
import { BRAND } from '../../brand';
import { pageKey } from '../page-identity';
import { ConfirmDialogComponent } from '../../shared/confirm/confirm-dialog.component';
import { PhotoViewerComponent } from '../../shared/photo-viewer/photo-viewer.component';
import { PhotoCropComponent } from '../../shared/photo-crop/photo-crop.component';
import { AssistantWidgetComponent } from '../../shared/assistant/assistant-widget.component';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-main-layout',
  standalone: true,
  imports: [RouterOutlet, HeaderComponent, ConfirmDialogComponent, PhotoViewerComponent, PhotoCropComponent, AssistantWidgetComponent],
  templateUrl: './main-layout.html',
  styleUrl: './main-layout.scss',
})
export class MainLayoutComponent {
  readonly auth = inject(AuthService);
  /** Read once rather than hard-coded, so the footer is not wrong in January. */
  readonly year = new Date().getFullYear();
  readonly brand = BRAND;

  constructor() {
    /* Every page has its own identity (its accent, its label, its header
       picture); the key on <html> selects it. Set now for the first page,
       then on every navigation; cleared when the signed-in shell goes, so
       the sign-in pages are never tinted by the last page seen. */
    const router = inject(Router);
    const root = document.documentElement;
    const mark = (url: string) => { root.dataset['page'] = pageKey(url); };
    mark(router.url);
    router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe(e => mark(e.urlAfterRedirects));
    inject(DestroyRef).onDestroy(() => delete root.dataset['page']);
  }
}
