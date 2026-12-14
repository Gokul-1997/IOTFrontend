import { Injectable, OnDestroy } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, Subject, finalize, shareReplay, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { jwtDecode } from 'jwt-decode';
import { Router } from '@angular/router';

@Injectable({ providedIn: 'root' })
export class AuthService implements OnDestroy {

  private api = environment.apiUrl + '/auth';
  private refreshTimer: any;
  private generation = 0;
  private refreshInFlight: Observable<any> | null = null;
  private refreshGeneration = -1;
  get sessionVersion(): number { return this.generation; }

  assertSession(version: number): void {
    if (version !== this.generation) throw Object.assign(new Error('Session changed'), { code: 'SESSION_CHANGED' });
  }

  /** Fires when a refresh brings a different set of grants than the browser
   *  held — so the header can rebuild its menu instead of showing a page the
   *  company no longer has until the next reload. */
  readonly grantsChanged$ = new Subject<void>();
  /** File caches must recheck access when the server changes authorization,
   * even when the user's visible menu grants remain the same. */
  readonly authorizationRevisionChanged$ = new Subject<void>();

  /** Fires on every sign-in and sign-out, so what belongs to one session is
   *  dropped before the next: the live-data socket (it stays in the company
   *  room it was opened for) and the unread count. Without it, whoever signed
   *  in next in the same tab — another company's user included — kept the
   *  previous person's socket and its machine updates. */
  readonly sessionChanged$ = new Subject<'signed-in' | 'signed-out'>();

  /** Fires when what the header shows of the account changes without a new
   *  session — the company's picture, set on My Profile or brought by a refresh. */
  readonly accountChanged$ = new Subject<void>();

  /** Change shown account details (the company's picture) in the stored user. */
  patchUser(fields: Record<string, unknown>): void {
    const user = this.getUser();
    if (!user || !Object.keys(user).length) return;
    localStorage.setItem('user', JSON.stringify({ ...user, ...fields }));
    this.accountChanged$.next();
  }

  /** Whose session this tab is showing; see the storage listener below. */
  private shownUserId: number | null = this.getUser()?.id ?? null;
  private shownContext = this.contextKey(this.getUser());
  private shownGrants = this.grantsKey(this.getUser());
  private shownRevision = this.getUser()?.auth_revision;
  private readonly storageListener = (event: StorageEvent) => {
    if (event.key !== 'user' && event.key !== null) return;
    const user = this.getUser();
    const previousRevision = this.shownRevision;
    this.shownRevision = user?.auth_revision;
    if ((user?.id ?? null) !== this.shownUserId || this.contextKey(user) !== this.shownContext) {
      // Reloading is asynchronous: retire this tab's requests, sockets and
      // cached data now, before the next account's page replaces this one.
      // The shared credentials already belong to the other tab's session.
      this.generation++;
      this.refreshInFlight = null;
      clearTimeout(this.refreshTimer);
      this.sessionChanged$.next('signed-out');
      this.startOver();
    }
    else if (this.grantsKey(user) !== this.shownGrants) {
      this.shownGrants = this.grantsKey(user);
      this.grantsChanged$.next();
    }
    else if (user?.auth_revision !== previousRevision) {
      this.authorizationRevisionChanged$.next();
    }
  };

  constructor(private http: HttpClient, private router: Router) {
    /* Every tab shares localStorage. When another tab signs out, or signs in
       as someone else, this tab's pages, socket and data belong to the
       previous person: start this tab over rather than mix the two. The same
       person's changed roles or company/plant scope also require a fresh UI. */
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', this.storageListener);
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.refreshTimer);
    if (typeof window !== 'undefined') window.removeEventListener('storage', this.storageListener);
  }

  /** Reload the tab: the one way to be sure nothing of the previous session's
   *  pages, sockets or requests survives. A method so tests can watch it. */
  startOver(): void { location.reload(); }

  private setSession(res: any): void {
    this.generation++;
    localStorage.setItem('token', res.accessToken);
    localStorage.setItem('refreshToken', res.refreshToken);
    localStorage.setItem('user', JSON.stringify(res.user));
    this.shownUserId = res.user?.id ?? null;
    this.shownContext = this.contextKey(res.user);
    this.shownGrants = this.grantsKey(res.user);
    this.shownRevision = res.user?.auth_revision;
    this.scheduleRefresh(res.accessToken);
    this.sessionChanged$.next('signed-in');
  }

  login(data: any) {
    const version = ++this.generation;
    return this.http.post<any>(`${this.api}/login`, data).pipe(
      tap(res => { this.assertSession(version); this.setSession(res); })
    );
  }

  refreshToken() {
    const version = this.generation;
    if (this.refreshInFlight && this.refreshGeneration === version) return this.refreshInFlight;
    const refreshToken = localStorage.getItem('refreshToken');
    const pending = this.http.post<any>(`${this.api}/refresh`, { refreshToken }).pipe(
      tap(res => {
        this.assertSession(version);
        if (refreshToken !== localStorage.getItem('refreshToken')) throw Object.assign(new Error('Session changed'), { code: 'SESSION_CHANGED' });
        localStorage.setItem('token', res.accessToken);
        this.mergeGrants(res);
        this.scheduleRefresh(res.accessToken);
      }),
      finalize(() => { if (this.refreshInFlight === pending) this.refreshInFlight = null; }),
      shareReplay({ bufferSize: 1, refCount: true })
    );
    this.refreshGeneration = version;
    this.refreshInFlight = pending;
    return pending;
  }

  private contextKey(user: any): string {
    return JSON.stringify([user?.id ?? null, user?.company_id ?? null, user?.plant_id ?? null,
      [...(Array.isArray(user?.roles) ? user.roles : [])].sort(), user?.user_type ?? null, user?.is_snt_super ?? false]);
  }

  private grantsKey(user: any): string {
    const norm = (value: any) => Array.isArray(value) ? [...value].sort() : value;
    return JSON.stringify([norm(user?.permissions), norm(user?.company_permissions)]);
  }

  /** Apply only fields supplied by the server; older token-only responses
   *  must preserve grants. A changed role or tenant scope starts the UI over
   *  so previously loaded machine data and privileged pages cannot survive. */
  private mergeGrants(res: any): void {
    const user = this.getUser();
    if (!user || !Object.keys(user).length) return;
    const before = this.grantsKey(user);
    const contextBefore = this.contextKey(user);
    const revisionBefore = user.auth_revision;
    for (const field of ['permissions', 'company_permissions', 'roles']) {
      if (Array.isArray(res?.[field])) user[field] = res[field];
    }
    for (const field of ['company_id', 'plant_id', 'user_type', 'is_snt_super', 'auth_revision', 'company_name', 'company_logo_url', 'plan']) {
      if (Object.prototype.hasOwnProperty.call(res ?? {}, field)) user[field] = res[field];
    }
    const pictureBefore = this.getUser()?.company_logo_url ?? null;
    localStorage.setItem('user', JSON.stringify(user));
    if ((user.company_logo_url ?? null) !== pictureBefore) this.accountChanged$.next();
    const contextChanged = contextBefore !== this.contextKey(user);
    this.shownContext = this.contextKey(user);
    this.shownGrants = this.grantsKey(user);
    this.shownRevision = user.auth_revision;
    if (contextChanged || this.shownGrants !== before) {
      this.grantsChanged$.next();
    }
    else if (revisionBefore !== user.auth_revision) this.authorizationRevisionChanged$.next();
    if (contextChanged) {
      this.generation++;
      this.sessionChanged$.next('signed-in');
      this.startOver();
    }
  }

  /** `reason`, when given, is shown on the sign-in page — so someone signed
   *  out by the server (their company was turned off) is told why. */
  logout(reason?: string): void {
    this.generation++;
    this.refreshInFlight = null;
    clearTimeout(this.refreshTimer);
    const refreshToken = localStorage.getItem('refreshToken');
    if (refreshToken) {
      this.http.post(`${this.api}/logout`, { refreshToken }).subscribe({ error: () => {} });
    }
    localStorage.clear();
    this.shownUserId = null;
    this.shownContext = this.contextKey({});
    this.shownGrants = this.grantsKey({});
    this.shownRevision = undefined;
    this.sessionChanged$.next('signed-out');
    if (reason) {
      try { sessionStorage.setItem('signedOutReason', reason); } catch { /* shown only if storage works */ }
    }
    this.router.navigate(['/login']);
  }

  /** The reason set by logout(), read once. */
  takeSignedOutReason(): string {
    try {
      const reason = sessionStorage.getItem('signedOutReason') || '';
      sessionStorage.removeItem('signedOutReason');
      return reason;
    } catch { return ''; }
  }

  scheduleRefresh(token: string): void {
    clearTimeout(this.refreshTimer);
    try {
      const decoded: any = jwtDecode(token);
      const refreshTime = decoded.exp * 1000 - Date.now() - 60_000;
      if (refreshTime <= 0) return;
      const version = this.generation;
      // Browsers clamp delays beyond signed INT32 to a near-immediate timer.
      // Re-evaluate distant expiries instead of starting a refresh loop.
      const maximumDelay = 2_147_483_647;
      this.refreshTimer = setTimeout(() => {
        if (version !== this.generation) return;
        if (refreshTime > maximumDelay) { this.scheduleRefresh(token); return; }
        this.refreshToken().subscribe({ error: err => {
          if (version === this.generation && (err?.status === 401 || err?.status === 403)) this.logout();
        } });
      }, Math.min(refreshTime, maximumDelay));
    } catch { this.logout(); }
  }

  isLoggedIn(): boolean {
    return !!localStorage.getItem('token');
  }

  // ── User Context Helpers ───────────────────────
  getUser(): any {
    try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; }
  }

  getRoles(): string[] {
    return this.getUser().roles || [];
  }

  getPermissions(): string[] {
    return this.getUser().permissions || [];
  }

  isSntSuper(): boolean {
    return this.getRoles().includes('SNT_SUPER');
  }

  /** ADMIN is the older name for the same role: the API
   *  (access.middleware.js) and the route guard both treat it as a company
   *  admin, so the buttons and widgets must too, or the page opens empty. */
  isCompanyAdmin(): boolean {
    const roles = this.getRoles();
    return roles.includes('COMPANY_ADMIN') || roles.includes('ADMIN');
  }

  isAdmin(): boolean {
    const roles = this.getRoles();
    return roles.includes('SNT_SUPER') || roles.includes('COMPANY_ADMIN') || roles.includes('ADMIN');
  }

  getCompanyId(): number | null {
    return this.getUser().company_id || null;
  }

  getPlan(): any {
    return this.getUser().plan || null;
  }

  /** Permissions the company is allowed (set by super user). */
  getCompanyPermissions(): string[] {
    return this.getUser().company_permissions || [];
  }

  /**
   * Check if user has a specific permission.
   * Admins always return true.
   * Also matches `page:machines` if user has `page:machines:view`.
   */
  hasPermission(permission: string): boolean {
    if (this.isSntSuper()) return true;
    // Company admin: check company_permissions
    if (this.isCompanyAdmin()) return this.companyAllows(permission);

    /* Any other role needs the permission on the role AND the page granted to
       its company. Only the role was checked, so a role could go on showing —
       and opening — a page its company had since been refused. The API checks
       both (middleware/access.middleware.js); the menu and the route guard now
       agree with it. */
    const perms = this.getPermissions();
    const roleAllows = perms.includes(permission) || perms.some(p => p.startsWith(permission + ':'));
    return roleAllows && this.companyAllows(permission);
  }

  /** Pages a company has only when S&T grants them — the AI assistant (23 Oct
   *  2026: "super admin decides for that company"). "No grants means
   *  unrestricted" never covers them. Mirrors the API (plan.service optIn). */
  private static readonly OPT_IN = ['page:assistant'];
  private isOptIn(permission: string): boolean {
    return AuthService.OPT_IN.some(p => permission === p || permission.startsWith(p + ':'));
  }

  /** Mexa AI — its corner button and its full page: only where S&T gave
   *  the company the AI and the company admin gave it to this person's role
   *  (the company admin has it with the company) — never S&T itself. */
  mayUseAssistant(): boolean {
    return this.isLoggedIn() && !this.isSntSuper() && !!this.getUser()?.company_id && this.hasPermission('page:assistant');
  }

  /** Does this person's company use a feature at all, whatever their own
   *  role holds? e.g. companyHas('page:hour-rates'): S&T gave the company
   *  Machine Hour Rates, so the Downtime and OEE screens price lost time
   *  (8 Dec 2026). The same reading as the menu: no grants = unrestricted. */
  companyHas(permission: string): boolean {
    return this.isSntSuper() || this.companyAllows(permission);
  }

  /** Has the company been granted this page? A company with no grants at all
   *  is fresh and unrestricted — the reading everything else here takes —
   *  except for an opt-in page. */
  private companyAllows(permission: string): boolean {
    const companyPerms = this.getCompanyPermissions();
    if (companyPerms.length === 0) return !this.isOptIn(permission);
    return companyPerms.includes(permission) || companyPerms.some(p => p.startsWith(permission + ':'));
  }

  /**
   * Check if user has a specific CRUD action on a page.
   * e.g. hasAction('machines', 'create')
   * Company admins check company_permissions; regular users need the role permission and the company grant.
   */
  hasAction(module: string, action: string): boolean {
    if (this.isSntSuper()) return true;
    const key = `page:${module}:${action}`;

    // Company admin: check company_permissions (what super user allowed)
    if (this.isCompanyAdmin()) return this.companyAllows(key);

    // Regular user: the role must hold it AND the company must have been
    // granted it (an empty grant list is a fresh, unrestricted company) — the
    // same rule as hasWidget, and as the API for the analytics dashboards.
    if (!this.companyAllows(key)) return false;
    return this.getPermissions().includes(key);
  }

  /**
   * Check if a widget/section is visible for this user's company.
   * First checks company_permissions (what super user allowed),
   * then checks user's own role permissions.
   * e.g. hasWidget('dashboard', 'partcount')
   */
  hasWidget(module: string, widget: string): boolean {
    if (this.isSntSuper()) return true;
    const key = `page:${module}:${widget}`;
    // Company admin sees everything their company has access to
    if (this.isCompanyAdmin()) return this.companyAllows(key);
    // Regular users: check company-level access first, then role permissions
    if (!this.companyAllows(key)) return false;
    return this.getPermissions().includes(key);
  }

  /** The nine dashboards, in the order a user should land on them. */
  private static readonly ANALYTICS_LANDINGS = [
    { permission: 'page:analytics-factory',     path: '/factory' },
    { permission: 'page:analytics-oee',         path: '/oee-dashboard' },
    { permission: 'page:analytics-maintenance', path: '/maintenance-dashboard' },
    { permission: 'page:analytics-preventive:view', path: '/periodic-maintenance' },
    { permission: 'page:analytics-periodic:view',   path: '/periodic-maintenance' },
    { permission: 'page:analytics-downtime',    path: '/downtime-analysis' },
    { permission: 'page:analytics-alarms',      path: '/alarm-report' },
    { permission: 'page:analytics-operators',   path: '/operator-performance' },
    { permission: 'page:analytics-energy',      path: '/energy-dashboard' },
  ];

  /** Every page someone can land on, in the order they should land on them.
   *  It used to stop at a handful, so a role holding only Program Transfer
   *  (SETTER), or only Quality, signed in to "Access Denied" although the
   *  menu offered it a page. Order follows the menu. */
  private static readonly LANDINGS = [
    { permission: 'page:dashboard',          path: '/dashboard' },
    ...AuthService.ANALYTICS_LANDINGS,
    { permission: 'page:maintenance-report', path: '/maintenance-report' },
    { permission: 'page:oee-reports:view',   path: '/reports' },
    { permission: 'page:reports:view',       path: '/reports' },
    { permission: 'page:oee-hourly-report:view', path: '/reports' },
    { permission: 'page:shift-oee-report:view',   path: '/reports' },
    { permission: 'page:charts',             path: '/charts' },
    { permission: 'page:quality:view',       path: '/quality' },
    { permission: 'page:quality-report:view', path: '/reports' },
    { permission: 'page:programs',           path: '/programs' },
    { permission: 'page:maintenance',        path: '/maintenance' },
    { permission: 'page:alarms',             path: '/alarms' },
    { permission: 'page:downtime',           path: '/downtime' },
    { permission: 'page:machines',           path: '/machines' },
    { permission: 'page:hour-rates:view',    path: '/hour-rates' },
    { permission: 'page:component',          path: '/component' },
    { permission: 'page:job',                path: '/job' },
    { permission: 'page:shifts',             path: '/shifts' },
    { permission: 'page:operators',          path: '/operators' },
    { permission: 'page:assignments',        path: '/assignments' },
    { permission: 'page:machine-shifts',     path: '/machine-shifts' },
    { permission: 'page:plants',             path: '/plants' },
    { permission: 'page:lines',              path: '/lines' },
  ];

  /** The first page this person can open — after sign-in, and for the
   *  app's home address. Role AND company, as hasPermission: landing on a
   *  page the API would then refuse is worse than falling through. */
  getFirstAccessibleRoute(): string {
    try {
      // SNT_SUPER only accesses admin pages
      if (this.isSntSuper()) return '/admin/companies';

      const first = AuthService.LANDINGS.find(r => this.hasPermission(r.permission));
      if (first) return first.path;
      // a company admin whose company has no pages yet still runs its users
      return this.isCompanyAdmin() ? '/admin/users' : '/no-access';
    } catch {
      return '/no-access';
    }
  }

  /* Every authenticated user can view their profile and change their
     password. Profile details are updated through administration. */

  getMyProfile() {
    return this.http.get<any>(`${this.api}/me`);
  }

  changeMyPassword(current_password: string, new_password: string) {
    return this.http.post(`${this.api}/change-password`, { current_password, new_password });
  }

  forgotPassword(email: string) {
    return this.http.post(`${this.api}/forgot-password`, { email });
  }

  resetPassword(token: string, password: string) {
    return this.http.post(`${this.api}/reset-password`, { token, password });
  }
}
