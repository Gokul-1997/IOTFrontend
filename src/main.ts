import { inject, provideAppInitializer } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { MatIconRegistry } from '@angular/material/icon';
import { App } from './app/app';
import { appConfig } from './app/app.config';

// Every chart in the app's font. ApexCharts reads its defaults from
// window.Apex; a chart that sets its own fontFamily ('inherit') still wins.
(window as any).Apex = { chart: { fontFamily: "'IBM Plex Sans', system-ui, sans-serif" } };

bootstrapApplication(App, {
  ...appConfig,
  providers: [
    ...appConfig.providers,
    // line icons everywhere: Material Symbols Outlined (public/fonts) is the
    // default glyph set for <mat-icon>; mat-ligature-font keeps fontIcon="…"
    // (metric help) drawing its glyph
    provideAppInitializer(() => { inject(MatIconRegistry).setDefaultFontSetClass('material-symbols-outlined', 'mat-ligature-font'); })
  ]
});
