import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { SpyLocation, provideLocationMocks } from '@angular/common/testing';
import { NavigationEnd, Router, provideRouter } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { BackService } from './back.service';

/* The machine page's Back goes where the person came from (8 Dec 2026, the
   user: "I want back go for history back"), and to the Live Dashboard only
   when there is no app page behind it. */

@Component({ template: '' }) class Blank {}

let router: Router, location: SpyLocation, back: BackService;

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [
    provideRouter([
      { path: 'factory', component: Blank }, { path: 'alarms', component: Blank },
      { path: 'dashboard', component: Blank }, { path: 'dashboard/live/:id', component: Blank }
    ]),
    provideLocationMocks()
  ] });
  back = TestBed.inject(BackService);           // as app.ts does: before the first page opens
  router = TestBed.inject(Router);
  location = TestBed.inject(Location) as unknown as SpyLocation;
});

/** Do what moves the tab, and wait for the page it opens (the router answers a popstate a task later). */
async function moved(step: () => void): Promise<void> {
  const opened = firstValueFrom(router.events.pipe(filter(e => e instanceof NavigationEnd)));
  step();
  await opened;
}

/** The app opening at an address — a bookmark, a shared link, a new tab — as it does at start. */
async function open(url: string): Promise<void> {
  location.setInitialPath(url);
  await moved(() => router.initialNavigation());
}

test('a page opened from a bookmark or a link has nothing behind it: Back goes to its parent', async () => {
  await open('/dashboard/live/7');
  expect(back.canGoBack).toBe(false);
  await moved(() => back.back('/dashboard'));
  expect(location.path()).toBe('/dashboard');
});

test('opened from the Factory board, Back returns to the Factory board', async () => {
  await open('/factory');
  await router.navigateByUrl('/dashboard/live/7');
  expect(back.canGoBack).toBe(true);
  await moved(() => back.back('/dashboard'));
  expect(location.path()).toBe('/factory');
  expect(back.canGoBack).toBe(false);
});

test('switching machine takes the page\'s place: Back still returns to where the person came from', async () => {
  await open('/alarms');
  await router.navigateByUrl('/dashboard/live/7');
  await router.navigate(['/dashboard/live', 8], { replaceUrl: true });
  await router.navigate(['/dashboard/live', 9], { replaceUrl: true });
  expect(back.canGoBack).toBe(true);
  await moved(() => back.back('/dashboard'));
  expect(location.path()).toBe('/alarms');
});

test('after the browser\'s Back and Forward, Back still knows the page behind', async () => {
  await open('/factory');
  await router.navigateByUrl('/dashboard/live/7');
  await moved(() => location.back());
  expect(location.path()).toBe('/factory');
  expect(back.canGoBack).toBe(false);
  await moved(() => location.forward());
  expect(location.path()).toBe('/dashboard/live/7');
  expect(back.canGoBack).toBe(true);
  // and once more, now that the router has renumbered both entries
  await moved(() => location.back());
  await moved(() => location.forward());
  expect(back.canGoBack).toBe(true);
  await moved(() => back.back('/dashboard'));
  expect(location.path()).toBe('/factory');
});

test('a new page after going back takes the place of the pages that were ahead', async () => {
  await open('/dashboard');
  await router.navigateByUrl('/factory');
  await router.navigateByUrl('/dashboard/live/7');
  await moved(() => location.back());                  // to the Factory board
  await router.navigateByUrl('/alarms');
  expect(back.canGoBack).toBe(true);
  await moved(() => back.back('/dashboard'));
  expect(location.path()).toBe('/factory');
  expect(back.canGoBack).toBe(true);
  await moved(() => back.back('/dashboard'));
  expect(location.path()).toBe('/dashboard');
  expect(back.canGoBack).toBe(false);
});

test('a page shown without a history entry changes nothing', async () => {
  await open('/factory');
  await router.navigateByUrl('/dashboard/live/7', { skipLocationChange: true });
  expect(back.canGoBack).toBe(false);
});
