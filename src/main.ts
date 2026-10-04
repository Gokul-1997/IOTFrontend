import { inject, provideAppInitializer } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { MatIconRegistry } from '@angular/material/icon';
import { App } from './app/app';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { routes } from './app/app.routes';
import { AuthInterceptor } from './app/core/interceptors/auth.interceptor'; 

// Every chart in the app's font. ApexCharts reads its defaults from
// window.Apex; a chart that sets its own fontFamily ('inherit') still wins.
(window as any).Apex = { chart: { fontFamily: "'IBM Plex Sans', system-ui, sans-serif" } };

bootstrapApplication(App, {
  providers: [
    provideRouter(routes),
    provideHttpClient(withInterceptors([AuthInterceptor])),
    // line icons everywhere: Material Symbols Outlined (public/fonts) is the
    // default glyph set for <mat-icon>; mat-ligature-font keeps fontIcon="…"
    // (metric help) drawing its glyph
    provideAppInitializer(() => { inject(MatIconRegistry).setDefaultFontSetClass('material-symbols-outlined', 'mat-ligature-font'); })
  ]
});
