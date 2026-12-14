import { NavigationEnd } from '@angular/router';
import { Subject } from 'rxjs';
import { HeaderComponent } from './header.component';

/** These regressions span shell states: grants/search and a drawer surviving a route change. */
describe('workspace shell', () => {
  let component: HeaderComponent;
  let events: Subject<NavigationEnd>;
  let grants: Subject<void>;
  let permissions: Set<string>;
  let router: any;
  let previousOverflow: string;

  beforeEach(() => {
    vi.useFakeTimers();
    previousOverflow = document.body.style.overflow;
    events = new Subject<NavigationEnd>();
    grants = new Subject<void>();
    permissions = new Set(['page:dashboard', 'page:analytics-energy']);
    router = { url: '/dashboard', events, navigateByUrl: vi.fn() };
    const auth = {
      getUser: () => ({ username: 'Floor manager', roles: ['MANAGER'] }),
      getRoles: () => ['MANAGER'], isSntSuper: () => false,
      isCompanyAdmin: () => false, getCompanyPermissions: () => [],
      hasPermission: (key: string) => permissions.has(key),
      getFirstAccessibleRoute: () => '/dashboard', grantsChanged$: grants,
      accountChanged$: new Subject<void>(),
    };
    component = new HeaderComponent(router, auth as any, { connected: () => true } as any,
      { markForCheck: vi.fn() } as any, { isDark: () => false, toggle: vi.fn() } as any);
    component.ngOnInit();
  });

  afterEach(() => {
    component.ngOnDestroy();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    document.body.style.overflow = previousOverflow;
  });

  it('removes a revoked page from both navigation and keyboard search immediately', () => {
    expect(component.paletteItems.some(item => item.path === '/energy-dashboard')).toBe(true);
    expect(component.paletteItems.some(item => item.path === '/machines')).toBe(false);
    permissions.delete('page:analytics-energy');
    grants.next();
    expect(component.menus.flatMap(menu => menu.children || [menu]).some(item => item.path === '/energy-dashboard')).toBe(false);
    expect(component.paletteItems.some(item => item.path === '/energy-dashboard')).toBe(false);
    expect(component.paletteItems.some(item => item.path === '/settings')).toBe(true);
  });

  it('restores scrolling and closes transient navigation after selecting a page', () => {
    document.body.style.overflow = 'clip';
    component.toggleMobileMenu();
    component.openMenu = 'Dashboards';
    expect(document.body.style.overflow).toBe('hidden');
    router.url = '/energy-dashboard';
    events.next(new NavigationEnd(1, '/energy-dashboard', '/energy-dashboard'));
    expect(component.isMobileMenuOpen).toBe(false);
    expect(component.openMenu).toBeNull();
    expect(document.body.style.overflow).toBe('clip');
    expect(component.pageName).toBe('Energy');
  });

  it('releases the drawer scroll lock when the signed-in shell is destroyed', () => {
    document.body.style.overflow = 'auto';
    component.toggleMobileMenu();
    component.ngOnDestroy();
    expect(document.body.style.overflow).toBe('auto');
  });
});
