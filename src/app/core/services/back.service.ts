import { Injectable, inject } from '@angular/core';
import { Location } from '@angular/common';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';

interface Pending { id: number; trigger: string; restored: number | null; replace: boolean; skip: boolean; }

/*
 * Where a page's "Back" goes (8 Dec 2026, the user: "I want back go for
 * history back"): to the page before it in this tab, as the browser's own
 * Back does — the Factory board, Alarms, the Charts page, wherever the
 * person came from — not always to one fixed page.
 *
 * The app keeps its own copy of the tab's history so it knows whether there
 * is an app page behind this one: a page opened from a bookmark, a shared
 * link or a new tab has none, and its Back goes to the page's parent instead
 * of leaving the app. A page that replaces the one before (a redirect, a
 * switch to another machine) takes its place; the browser's Back and Forward
 * move along it.
 *
 * Created with the app (app.ts), so it sees the first page open.
 */
@Injectable({ providedIn: 'root' })
export class BackService {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  /** The navigation behind each history entry of this tab, oldest first, and where the tab is. */
  private entries: number[] = [];
  private at = -1;
  private pending: Pending | null = null;

  constructor() {
    this.router.events.subscribe(event => {
      if (event instanceof NavigationStart) {
        const extras = this.router.currentNavigation()?.extras ?? {};
        this.pending = { id: event.id, trigger: event.navigationTrigger ?? 'imperative',
                         restored: event.restoredState?.navigationId ?? null,
                         replace: !!extras.replaceUrl, skip: !!extras.skipLocationChange };
      } else if (event instanceof NavigationEnd && this.pending?.id === event.id) {
        this.record(this.pending);
        this.pending = null;
      }
    });
  }

  private record(nav: Pending): void {
    if (nav.skip) return;                                   // no history entry was made
    if (nav.trigger === 'popstate' || nav.trigger === 'hashchange') {
      const k = nav.restored === null ? -1 : this.entries.indexOf(nav.restored);
      // the router writes this navigation's id into the entry it went back (or forward) to
      if (k >= 0) { this.entries[k] = nav.id; this.at = k; return; }
      // an entry from before this copy of the history began: start again from it
      this.entries = [nav.id];
      this.at = 0;
      return;
    }
    if (nav.replace && this.at >= 0) { this.entries[this.at] = nav.id; return; }
    this.entries = [...this.entries.slice(0, this.at + 1), nav.id];
    this.at = this.entries.length - 1;
  }

  /** There is an app page behind this one in the tab. */
  get canGoBack(): boolean { return this.at > 0; }

  /** Back to the page before; with none behind this one, to `fallback`. */
  back(fallback: string): void {
    if (this.canGoBack) this.location.back();
    else this.router.navigateByUrl(fallback);
  }
}
