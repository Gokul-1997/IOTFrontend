import { Component, HostListener, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { Subscription } from 'rxjs';
import { NAV_MENUS, NavItem, pathMatches } from '../nav-menu';
import { AuthService } from '../../core/services/auth.service';
import { ThemeService } from '../../core/services/theme.service';
import { NotificationBellComponent } from '../../shared/notification-bell/notification-bell.component';
import { MatIconModule } from '@angular/material/icon';
import { SocketService } from '../../core/services/socket.service';
import { BRAND } from '../../brand';
import { pageKey } from '../page-identity';
import { SidebarComponent } from './sidebar.component';
import { PageDestination, PagePaletteComponent } from './page-palette.component';
import { NO_PERSON, StoredImageDirective } from '../../shared/stored-image.directive';
import { roleLabel } from '../../shared/account-role';

/** One destination in the "Go to a page" palette. */
type PaletteItem = PageDestination;

@Component({
  standalone: true,
  selector: 'app-header',
  imports: [CommonModule, RouterModule, NotificationBellComponent, MatIconModule, SidebarComponent, PagePaletteComponent, StoredImageDirective],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent implements OnInit, OnDestroy {
  private routeSubscription?: Subscription;
  private grantsSub?: Subscription;
  private bodyOverflow = '';
  homeRoute = "/dashboard";
  readonly brand = BRAND;
  /** The app bar gains a shadow once the page scrolls under it. */
  scrolled = false;

  openMenu: string | null = null;
  showUserMenu = false;
  userName = 'Admin';
  userEmail = '';
  userRole = '';
  companyName = '';
  planName = '';
  /** The company's picture in the account button (3 Dec 2026, the user: "profile picture of the customer company"). */
  companyLogo = '';
  readonly noPerson = NO_PERSON;
  private accountSub?: Subscription;

  isSntSuper = false;

  /** The menu (layout/nav-menu.ts). */
  allMenus: NavItem[] = NAV_MENUS.map(m => ({ ...m, children: m.children?.map(c => ({ ...c })) }));

  menus: NavItem[] = [];

  constructor(
    private router: Router,
    private auth: AuthService,
    public  socket: SocketService,
    private cdr: ChangeDetectorRef,
    /** light/dark: the bar's button and Settings → Appearance are the one choice */
    public  theme: ThemeService
  ) {}

  /*
   * The app runs zoneless (Angular 21, no zone.js). Flipping openMenu or
   * showUserMenu schedules no render on its own, so both header dropdowns
   * changed state and never appeared — the Settings menu looked missing and
   * the user menu did nothing. Every handler that changes them has to say so.
   */
  private touch() { this.cdr.markForCheck(); }

  /** Closes the user-menu dropdown after a link inside it is followed —
   *  public because the template calls it directly. */
  closeUserMenu(): void {
    this.showUserMenu = false;
    this.touch();
  }

  ngOnInit() {
    const user = this.auth.getUser();
    this.userName    = user.username || user.company_name || 'Admin';
    this.userEmail   = user.email || '';
    this.isSntSuper  = this.auth.isSntSuper();
    // as My Profile names it: "Operator", not "OPERATOR"
    this.userRole    = this.isSntSuper ? 'Platform Admin' : roleLabel(user.roles || [], user.user_type);
    this.planName    = user.plan?.plan_name || '';
    this.companyName = user.company_name || '';
    this.companyLogo = user.company_logo_url || '';
    // set on My Profile, or brought by a refresh: the button follows at once
    this.accountSub = this.auth.accountChanged$.subscribe(() => {
      this.companyLogo = this.auth.getUser()?.company_logo_url || '';
      this.touch();
    });

    // SNT_SUPER: show Companies as the admin landing
    if (this.isSntSuper) {
      this.allMenus = this.allMenus.map(m =>
        m.adminOnly ? { ...m, label: 'Admin', path: '/admin/companies' } : m
      );
    }

    this.buildMenus();
    this.homeRoute = this.auth.getFirstAccessibleRoute();
    this.openMenu = null;
    this.routeSubscription = this.router.events.subscribe(event => {
      if (event instanceof NavigationEnd) {
        this.closeMobileMenu();
        this.showUserMenu = false;
        this.openMenu = null;
        this.touch();
      }
    });

    // A refresh that brought different grants: rebuild, so a page the company
    // just lost stops appearing in the bar without a reload.
    this.grantsSub = this.auth.grantsChanged$.subscribe(() => {
      this.buildMenus();
      this.touch();
    });
  }

  ngOnDestroy() {
    this.routeSubscription?.unsubscribe();
    this.grantsSub?.unsubscribe();
    this.accountSub?.unsubscribe();
    if (this.isMobileMenuOpen) document.body.style.overflow = this.bodyOverflow;
  }

  buildMenus() {
    // SNT_SUPER only sees Admin pages — no dashboard/reports/master
    if (this.isSntSuper) {
      this.menus = this.allMenus.filter(m => m.adminOnly);
      return;
    }

    this.menus = this.allMenus
      .map(menu => {
        /* A company admin's Users and Roles are in Settings, not the bar
           (6 Oct 2026). S&T keeps Admin in the bar — it is all S&T has. */
        if (menu.adminOnly) return null;

        if (menu.children) {
          const filteredChildren = menu.children.filter((child: NavItem) =>
            this.allowed(child.permission)
          );
          return filteredChildren.length > 0 ? { ...menu, children: filteredChildren } : null;
        }

        return this.allowed(menu.permission) ? menu : null;
      })
      .filter(m => m !== null) as NavItem[];
  }


  private canAccess(permission: string): boolean {
    // Keep navigation aligned with permissionGuard, including legacy ADMIN users.
    if (this.auth.getRoles().includes('ADMIN') || this.auth.isCompanyAdmin()) {
      const permissions = this.auth.getCompanyPermissions();
      return permissions.length === 0 || permissions.some(p => p === permission || p.startsWith(permission + ':'));
    }
    return this.auth.hasPermission(permission);
  }

  get pageName(): string {
    if (this.router.url.startsWith('/dashboard/live/')) return 'Machine workspace';
    const accountPages: Record<string, string> = { '/profile': 'My Profile', '/settings': 'Settings', '/notifications': 'Notifications', '/assistant': 'Report assistant', '/no-access': 'Access restricted' };
    const accountPage = accountPages[this.router.url.split(/[?#]/)[0]];
    if (accountPage) return accountPage;
    const pages = this.allMenus.flatMap(menu => menu.children || [menu]);
    return pages.find(page => this.isActive(page.path))?.label || 'Workspace';
  }

  get initials(): string { return this.userName.slice(0, 2).toUpperCase(); }

  /** The identity key of the page a menu entry opens (its colour in the menu). */
  keyOf(path: string | undefined): string { return pageKey(path ?? ''); }

  toggleUserMenu() {
    this.showUserMenu = !this.showUserMenu;
    this.touch();
    if (this.showUserMenu) setTimeout(() => (document.querySelector('#account-menu a') as HTMLElement | null)?.focus());
  }

  logout() {
    this.showUserMenu = false;
    this.auth.logout();
  }

  /** No permission, one, or any of several (a page more than one grant opens). */
  private allowed(p: string | string[] | undefined): boolean {
    if (!p) return true;
    return Array.isArray(p) ? p.some(k => this.canAccess(k)) : this.canAccess(p);
  }

  toggleMenu(label: string) { this.openMenu = this.openMenu === label ? null : label; this.touch(); }
  closeMenu() { this.openMenu = null; this.touch(); }

  /* Whole path segments: startsWith() lit "Maintenance" on the Maintenance
     Dashboard and the Maintenance Report as well. */
  isActive(path: string | undefined) { return pathMatches(this.router.url, path); }
  isChildActive(children: NavItem[] | undefined) { return !!children?.some(c => pathMatches(this.router.url, c.path)); }

  isMobileMenuOpen = false;
  toggleMobileMenu() {
    if (this.isMobileMenuOpen) { this.closeMobileMenu(true); return; }
    this.bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    this.showUserMenu = false;
    this.isMobileMenuOpen = true;
    this.touch();
    setTimeout(() => (document.querySelector('.sf-sidebar a') as HTMLElement | null)?.focus());
  }

  private closeMobileMenu(restoreFocus = false): void {
    if (!this.isMobileMenuOpen) return;
    this.isMobileMenuOpen = false;
    document.body.style.overflow = this.bodyOverflow;
    this.touch();
    if (restoreFocus) document.getElementById('gokul-menu-toggle')?.focus();
  }

  readonly fullscreenAvailable = typeof document.documentElement.requestFullscreen === 'function';
  isFullscreen = !!document.fullscreenElement;

  async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { /* Fullscreen may be unavailable in an embedded or managed window. */ }
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    this.isFullscreen = !!document.fullscreenElement;
    this.touch();
  }

  @HostListener('window:scroll')
  onScroll() {
    const scrolled = window.scrollY > 4;
    if (scrolled !== this.scrolled) { this.scrolled = scrolled; this.touch(); }
  }

  @HostListener('window:resize')
  onResize(): void {
    if (window.innerWidth > 900) this.closeMobileMenu();
  }

  @HostListener('document:click', ['$event'])
  onClickOutside(event: MouseEvent) {
    const target = event.target as HTMLElement;
    const before = `${this.openMenu}|${this.showUserMenu}`;
    if (!target.closest('.user-menu-wrap')) this.showUserMenu = false;
    if (!target.closest('.nav-group')) this.openMenu = null;
    // only repaint when something actually closed
    if (before !== `${this.openMenu}|${this.showUserMenu}`) this.touch();
  }

  /* ── Go to a page (Ctrl/⌘ K) ─────────────────────────────── */
  paletteOpen = false;
  paletteQuery = '';
  paletteIndex = 0;
  private paletteReturn: HTMLElement | null = null;
  readonly shortcut = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

  /** Every page the menus offer this person (already permission-filtered), plus their own pages. */
  get paletteItems(): PaletteItem[] {
    const items: PaletteItem[] = [];
    for (const menu of this.menus) {
      if (menu.children) {
        for (const c of menu.children) items.push({ label: c.label, path: c.path ?? '', hint: c.hint || '', icon: c.icon || 'chevron_right', section: menu.label, key: pageKey(c.path ?? '') });
      } else {
        items.push({ label: menu.label, path: menu.path ?? '', hint: menu.hint || '', icon: menu.icon || 'chevron_right', section: 'Operations', key: pageKey(menu.path ?? '') });
      }
    }
    items.push({ label: 'My Profile', path: '/profile', hint: 'Your account details', icon: 'person', section: 'Account', key: 'profile' });
    items.push({ label: 'Settings', path: '/settings', hint: this.isSntSuper ? 'Appearance' : 'Appearance, notifications, users and roles', icon: 'tune', section: 'Account', key: 'settings' });
    if (!this.isSntSuper) items.push({ label: 'Notifications', path: '/notifications', hint: 'Everything sent to you', icon: 'notifications', section: 'Account', key: 'notifications' });
    return items;
  }

  /** Matches on the name first, then on the description and the menu it sits in. */
  get paletteResults(): PaletteItem[] {
    const q = this.paletteQuery.trim().toLowerCase();
    if (!q) return this.paletteItems;
    const rank = (i: PaletteItem) => {
      const name = i.label.toLowerCase();
      if (name.startsWith(q)) return 0;
      if (name.split(/\s+/).some(w => w.startsWith(q))) return 1;
      if (name.includes(q)) return 2;
      return `${i.hint} ${i.section}`.toLowerCase().includes(q) ? 3 : -1;
    };
    return this.paletteItems
      .map(i => ({ i, r: rank(i) }))
      .filter(x => x.r >= 0)
      .sort((a, b) => a.r - b.r)
      .map(x => x.i);
  }

  trackPalette(_i: number, item: PaletteItem): string { return item.path; }

  openPalette(): void {
    this.paletteReturn = document.activeElement as HTMLElement | null;
    this.paletteOpen = true;
    this.paletteQuery = '';
    this.paletteIndex = 0;
    this.openMenu = null;
    this.showUserMenu = false;
    this.closeMobileMenu();
    this.touch();
    setTimeout(() => document.getElementById('palette-input')?.focus());
  }

  closePalette(restoreFocus = true): void {
    this.paletteOpen = false;
    this.touch();
    if (restoreFocus) this.paletteReturn?.focus?.();
  }

  onPaletteInput(event: Event): void {
    this.paletteQuery = (event.target as HTMLInputElement).value;
    this.paletteIndex = 0;
    this.touch();
  }

  onPaletteKey(event: KeyboardEvent): void {
    const count = this.paletteResults.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (count) this.paletteIndex = (this.paletteIndex + (event.key === 'ArrowDown' ? 1 : count - 1)) % count;
      this.touch();
      setTimeout(() => document.getElementById('palette-opt-' + this.paletteIndex)?.scrollIntoView({ block: 'nearest' }));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = this.paletteResults[this.paletteIndex];
      if (target) this.goTo(target.path);
    }
  }

  goTo(path: string): void {
    this.closePalette(false);
    this.router.navigateByUrl(path);
  }

  @HostListener('document:keydown', ['$event'])
  onShortcut(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (this.paletteOpen) this.closePalette(); else this.openPalette();
    }
    if (event.key === 'Tab' && (this.paletteOpen || this.isMobileMenuOpen)) {
      const selector = this.paletteOpen ? '.sf-palette' : '.sf-sidebar';
      const region = document.querySelector(selector);
      const elements = Array.from(region?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input') ?? [])
        .filter(element => element.getClientRects().length > 0);
      const first = elements[0], last = elements[elements.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      else if (!region?.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
    }
  }

  @HostListener('document:keydown.escape')
  onEsc() {
    if (this.paletteOpen) { this.closePalette(); return; }
    if (this.showUserMenu) (document.querySelector('.user-trigger') as HTMLElement | null)?.focus();
    if (!this.isMobileMenuOpen && this.openMenu) {
      (document.querySelector('.nav-group button[aria-expanded="true"]') as HTMLElement | null)?.focus();
    }
    this.showUserMenu = false;
    this.openMenu = null;
    if (this.isMobileMenuOpen) this.toggleMobileMenu();
    this.touch();
  }
}
