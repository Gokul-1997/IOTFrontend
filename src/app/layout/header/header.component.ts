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

/** One destination in the "Go to a page" palette. */
interface PaletteItem { label: string; path: string; hint: string; icon: string; section: string; key: string; }

@Component({
  standalone: true,
  selector: 'app-header',
  imports: [CommonModule, RouterModule, NotificationBellComponent, MatIconModule],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent implements OnInit, OnDestroy {
  private routeSubscription?: Subscription;
  private grantsSub?: Subscription;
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

  isAdmin = false;
  isSntSuper = false;

  /** The menu (layout/nav-menu.ts). */
  allMenus: NavItem[] = NAV_MENUS.map(m => ({ ...m, children: m.children?.map(c => ({ ...c })) }));

  menus: NavItem[] = [];

  constructor(
    private router: Router,
    private auth: AuthService,
    public  theme: ThemeService,
    public  socket: SocketService,
    private cdr: ChangeDetectorRef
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
    this.isAdmin     = this.auth.isAdmin();
    this.userRole    = this.isSntSuper ? 'Platform Admin'
                     : user.roles?.includes('COMPANY_ADMIN') ? 'Company Admin'
                     : user.roles?.[0] || 'User';
    this.planName    = user.plan?.plan_name || '';
    this.companyName = user.company_name || '';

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
        this.isMobileMenuOpen = false;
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
  }

  buildMenus() {
    // SNT_SUPER only sees Admin pages — no dashboard/reports/master
    if (this.isSntSuper) {
      this.menus = this.allMenus.filter(m => m.adminOnly);
      return;
    }

    this.menus = this.allMenus
      .map(menu => {
        if (menu.adminOnly) return this.isAdmin ? menu : null;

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
    const pages = this.allMenus.flatMap(menu => menu.children || [menu]);
    return pages.find(page => this.isActive(page.path))?.label || 'Workspace';
  }

  get initials(): string { return this.userName.slice(0, 2).toUpperCase(); }

  /** The identity key of the page a menu entry opens (its colour in the menu). */
  keyOf(path: string | undefined): string { return pageKey(path ?? ''); }

  toggleUserMenu() { this.showUserMenu = !this.showUserMenu; this.touch(); }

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

  /* State and persistence now live in ThemeService — before this, isDark
     was a plain component field, always initialised to false, with nothing
     reading or writing localStorage. It survived route changes (the header
     sits outside <router-outlet>) but not a reload or a new tab: dark mode
     never actually stuck. */
  toggleTheme() { this.theme.toggle(); }

  isMobileMenuOpen = false;
  toggleMobileMenu() {
    this.isMobileMenuOpen = !this.isMobileMenuOpen;
    this.touch();
    if (!this.isMobileMenuOpen) document.getElementById('gokul-menu-toggle')?.focus();
  }

  @HostListener('window:scroll')
  onScroll() {
    const scrolled = window.scrollY > 4;
    if (scrolled !== this.scrolled) { this.scrolled = scrolled; this.touch(); }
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
    if (!this.isSntSuper) items.push({ label: 'Settings', path: '/settings', hint: 'Appearance and notifications', icon: 'tune', section: 'Account', key: 'settings' });
    items.push({ label: 'Security (2-step sign-in)', path: '/security/2fa', hint: 'A code from your phone as well as the password', icon: 'lock', section: 'Account', key: 'security' });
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
    this.isMobileMenuOpen = false;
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
    } else if (event.key === 'Tab') {
      event.preventDefault();           // the palette is modal: focus stays in its field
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
  }

  @HostListener('document:keydown.escape')
  onEsc() {
    if (this.paletteOpen) { this.closePalette(); return; }
    if (!this.isMobileMenuOpen && this.openMenu) {
      (document.querySelector('.nav-group button[aria-expanded="true"]') as HTMLElement | null)?.focus();
    }
    this.showUserMenu = false;
    this.openMenu = null;
    if (this.isMobileMenuOpen) this.toggleMobileMenu();
    this.touch();
  }
}
