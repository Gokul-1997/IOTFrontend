import { Component, ElementRef, inject, OnDestroy, signal, viewChild } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AppInstallService } from './app-install.service';
import { windowsDownload, WindowsInstaller } from './windows-download';

@Component({
  selector: 'app-install-dialog',
  standalone: true,
  templateUrl: './app-install.component.html',
  styleUrl: './app-install.component.scss',
})
export class AppInstallComponent implements OnDestroy {
  readonly app = inject(AppInstallService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly check = new AbortController();
  readonly windows = signal<WindowsInstaller | null>(null);
  readonly apple = /iPhone|iPad|iPod|Macintosh/i.test(navigator.userAgent);
  readonly edge = /Edg\//.test(navigator.userAgent);
  readonly chrome = /Chrome\//.test(navigator.userAgent);

  constructor() {
    inject(Router).events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event instanceof NavigationStart) this.dialog().nativeElement.close();
    });
  }

  ngAfterViewInit() {
    this.dialog().nativeElement.showModal();
    const timeout = setTimeout(() => this.check.abort(), 5000);
    void windowsDownload(this.check.signal).then(item => {
      clearTimeout(timeout);
      if (!this.check.signal.aborted) this.windows.set(item);
    });
  }

  ngOnDestroy() {
    this.check.abort();
  }
}
