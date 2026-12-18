import { AppInstallService } from '../../shared/app-install/app-install.service';
import { PageGuideComponent } from './page-guide.component';
import { Component, inject, HostListener, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { Subscription, filter } from 'rxjs';
import { NAV_MENUS, NavItem, pathMatches } from '../nav-menu';
import { AuthService } from '../../core/services/auth.service';
import { ThemeService } from '../../core/services/theme.service';
import { NotificationBellComponent } from '../../shared/notification-bell/notification-bell.component';
import { NO_PERSON, StoredImageDirective } from '../../shared/stored-image.directive';
import { roleLabel } from '../../shared/account-role';

@Component({
  standalone: true,
  selector: 'app-header',
  imports: [PageGuideComponent, CommonModule, RouterModule, NotificationBellComponent, StoredImageDirective],
  templateUrl: './header.component.html',
  styles: [`
    .account-initial::before { content: attr(data-initial); }
    .user-menu-wrap .text-left { max-width: 148px; }
    .user-menu-wrap .text-left > span { text-overflow: ellipsis; overflow: hidden; white-space: nowrap; }
    /* Keep dropdowns outside the nav bounds. Reduce decoration before labels. */
    header .nav-scroll { container-type: inline-size; }
    @media (max-width: 1870px) { header { zoom: 1; } }
    @container (max-width: 980px) {
      .nav-scroll .nav-btn { padding-inline: 8px; font-size: 14px !important; }
    }
    @container (max-width: 820px) {
      .nav-scroll .nav-btn > .material-icons:not(.nav-chevron) { display: none; }
    }
    @media (max-width: 360px) {
      .header_inner { padding-inline: 8px; gap: 4px; }
      .logo_top { width: 78px; }
    }
  `],
})
export class HeaderComponent implements OnInit, OnDestroy {
  readonly installer = inject(AppInstallService);

  private grantsSub?: Subscription;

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
  /** The phone menu in the desktop bar's order: each group under its own
   *  heading, the single pages (Quality, Downtime, Program Transfer) together as
   *  "Shop floor" where the first of them sits, Admin with the account. */
  phoneSections: { label: string; icon: string; items: NavItem[] }[] = [];
  adminItem: NavItem | null = null;
  private routeSub?: Subscription;

  constructor(
    private router: Router,
    private auth: AuthService,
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
    this.userRole    = roleLabel(user.roles || [], user.user_type);   // as My Profile names it: "Operator", not "OPERATOR"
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

    // a new page closes any open menu
    this.routeSub = this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => {
      if (this.isMobileMenuOpen || this.openMenu || this.showUserMenu) {
        this.isMobileMenuOpen = false; this.openMenu = null; this.showUserMenu = false; this.touch();
      }
    });

    // A refresh that brought different grants: rebuild, so a page the company
    // just lost stops appearing in the bar without a reload.
    this.grantsSub = this.auth.grantsChanged$.subscribe(() => {
      this.buildMenus();
      this.touch();
    });
  }

  ngOnDestroy() { this.grantsSub?.unsubscribe(); this.routeSub?.unsubscribe(); this.accountSub?.unsubscribe(); }

  buildMenus() {
    // SNT_SUPER only sees Admin pages — no dashboard/reports/master
    if (this.isSntSuper) {
      this.menus = this.allMenus.filter(m => m.adminOnly);
      this.splitForPhone();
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
    this.splitForPhone();
  }

  private splitForPhone() {
    const sections: { label: string; icon: string; items: NavItem[] }[] = [];
    let shopFloor: { label: string; icon: string; items: NavItem[] } | null = null;
    this.adminItem = null;
    for (const m of this.menus) {
      if (m.adminOnly) { this.adminItem = m; continue; }
      if (m.children) { sections.push({ label: m.label, icon: m.icon || 'apps', items: m.children }); continue; }
      if (!shopFloor) { shopFloor = { label: 'Shop floor', icon: 'precision_manufacturing', items: [] }; sections.push(shopFloor); }
      shopFloor.items.push(m);
    }
    this.phoneSections = sections;
  }

  toggleUserMenu() { this.showUserMenu = !this.showUserMenu; this.touch(); }

  logout() {
    this.showUserMenu = false;
    this.auth.logout();
  }

  /** No permission, one, or any of several (a page more than one grant opens). */
  private allowed(p: string | string[] | undefined): boolean {
    if (!p) return true;
    return Array.isArray(p) ? p.some(k => this.auth.hasPermission(k)) : this.auth.hasPermission(p);
  }

  toggleMenu(label: string) { this.openMenu = this.openMenu === label ? null : label; this.touch(); }
  closeMenu() { this.openMenu = null; this.touch(); }

  /* Whole path segments: startsWith() lit "Maintenance" on the Maintenance
     Dashboard and the Maintenance Report as well. */
  isActive(path: string | undefined) { return pathMatches(this.router.url, path); }
  isChildActive(children: NavItem[] | undefined) { return !!children?.some(c => pathMatches(this.router.url, c.path)); }

  isMobileMenuOpen = false;
  toggleMobileMenu() { this.isMobileMenuOpen = !this.isMobileMenuOpen; this.touch(); }

  @HostListener('document:click', ['$event'])
  onClickOutside(event: MouseEvent) {
    const target = event.target as HTMLElement;
    const before = `${this.openMenu}|${this.showUserMenu}`;
    if (!target.closest('nav'))             this.openMenu     = null;
    if (!target.closest('.user-menu-wrap')) this.showUserMenu = false;
    // only repaint when something actually closed
    if (before !== `${this.openMenu}|${this.showUserMenu}`) this.touch();
  }

  @HostListener('document:keydown.escape')
  onEsc() { this.openMenu = null; this.showUserMenu = false; this.isMobileMenuOpen = false; this.touch(); }
}
