import { AppInstallService } from './shared/app-install/app-install.service';
import { AppInstallComponent } from './shared/app-install/app-install.component';
import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AuthService } from './core/services/auth.service';
import { ThemeService } from './core/services/theme.service';
import { BackService } from './core/services/back.service';
import { startTableScrollHints } from './core/ui/table-scroll-hints';
import { startDialogA11y } from './core/ui/dialog-a11y';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, AppInstallComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  readonly installer = inject(AppInstallService);
  /* ThemeService applies the saved light/dark choice when it is created. The
     header's theme button used to create it on every signed-in page; the
     button is gone (the choice lives in Settings), so the app creates it —
     before the first page renders, the sign-in page included.
     BackService follows the tab's history from the first page on, so a
     page's Back can go where the person came from (8 Dec 2026). */
  constructor(private auth: AuthService, _theme: ThemeService, _back: BackService) {}

  ngOnInit() {
  // wide tables say which way there is more to see (styles/system.scss)
  startTableScrollHints();
  // every dialog: named, focus in and kept in, Escape closes, focus back (core/ui/dialog-a11y.ts)
  startDialogA11y();

  const token = localStorage.getItem('token');

  if (token) {
    this.auth.scheduleRefresh(token);
  }
}

}
