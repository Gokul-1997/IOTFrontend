import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';

// Chromium provides a one-shot prompt. Capture it at startup, including on login,
// so it survives client-side navigation. Opening the chooser never invokes it.
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

@Injectable({ providedIn: 'root' })
export class AppInstallService {
  private readonly promptEvent = signal<InstallPrompt | null>(null);
  readonly canPrompt = computed(() => !!this.promptEvent());
  readonly opened = signal(false);
  readonly busy = signal(false);
  readonly installed = signal(false);
  readonly message = signal('');
  readonly mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  readonly label = this.mobile ? 'Add to Home Screen' : 'Get the desktop app';
  private readonly standalone = signal(false);
  readonly available = computed(() => !this.installed() && !this.standalone());

  constructor() {
    const display = window.matchMedia?.('(display-mode: standalone), (display-mode: window-controls-overlay)');
    const refresh = () => this.standalone.set(
      !!display?.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone
      || /Electron\//i.test(navigator.userAgent) || location.protocol === 'app:'
    );
    refresh();
    const capture = (event: Event) => {
      if (!this.available() || typeof (event as InstallPrompt).prompt !== 'function') return;
      event.preventDefault();
      this.promptEvent.set(event as InstallPrompt);
    };
    const finish = () => {
      this.promptEvent.set(null);
      this.installed.set(true);
      this.message.set('MEXA is installed. You can also keep using this tab.');
    };
    display?.addEventListener?.('change', refresh);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', finish);
    inject(DestroyRef).onDestroy(() => {
      display?.removeEventListener?.('change', refresh);
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', finish);
    });
  }

  open() {
    if (!this.available()) return;
    this.message.set('');
    this.opened.set(true);
  }

  async install() {
    const event = this.promptEvent();
    if (!event || this.busy() || !this.opened() || !this.available()) return;
    this.promptEvent.set(null);
    this.busy.set(true);
    try {
      await event.prompt();
      const { outcome } = await event.userChoice;
      if (!this.installed()) {
        this.message.set(outcome === 'accepted'
          ? 'Installation requested. You can keep using this tab.'
          : 'Installation cancelled. You can install later from the browser menu.');
      }
    } catch {
      if (!this.installed()) this.message.set('Try installing from the browser menu instead.');
    } finally {
      this.busy.set(false);
    }
  }
}
