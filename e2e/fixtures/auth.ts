import { test as base, Page } from '@playwright/test';

/**
 * Reusable authenticated test fixture.
 * Skips the real login form by writing a stub JWT/user into localStorage —
 * faster and stable across UI redesigns. Override with TEST_USER env vars
 * if you want to run against a real backend.
 *
 * The stub matches the shape your AuthService stores. If your code reads
 * a different key, update `seedAuth` below.
 */

type AuthFixtures = {
  authedPage: Page;
  sntSuperPage: Page;
};

/**
 * A structurally valid (unsigned) JWT with a one-hour `exp` (inside the browser timer limit).
 * AppComponent calls AuthService.scheduleRefresh() on bootstrap, which
 * jwtDecode()s the stored token and logs out on any parse failure — so an
 * opaque string like 'stub-token' would clear storage and bounce the test
 * to /login before the page ever renders. Only the payload is read
 * client-side; requests are mocked, so no signature is needed.
 */
export function stubJwt(): string {
  const b64 = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const exp = Math.floor(Date.now() / 1000) + 60 * 60;
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: '1', exp })}.e2e`;
}

export async function seedAuth(page: Page, overrides: Record<string, unknown> = {}) {
  // These sessions use unsigned fixture tokens and mocked HTTP APIs. HTTP
  // routing does not intercept WebSockets; never send them to a live API.
  await page.routeWebSocket(/.*/, socket => socket.close());
  const token = stubJwt();
  await page.addInitScript(([jwt, extra]: [string, Record<string, unknown>]) => {
    const stubUser = {
      id: 1,
      email: 'test@example.com',
      username: 'test',
      plant_id: 1,
      company_id: 4,
      user_type: 'ADMIN',
      is_snt_super: false,
      // Deliberately NOT SNT_SUPER: permissionGuard redirects that role away
      // from ordinary pages to /admin/companies. ADMIN with an empty
      // company_permissions list is the "fresh company" case the guard
      // treats as full access.
      roles: ['ADMIN'],
      permissions: [],
      company_permissions: [],
      ...extra
    };
    // Key names must match AuthService: 'token' / 'refreshToken'.
    localStorage.setItem('token', jwt);
    localStorage.setItem('refreshToken', jwt);
    localStorage.setItem('user', JSON.stringify(stubUser));
  }, [token, overrides] as const);
}

export const test = base.extend<AuthFixtures>({
  authedPage: async ({ page }, use) => {
    await page.routeWebSocket(/socket\.io/, socket => socket.close());
    await seedAuth(page);
    await use(page);
  },

  /** The SNT_SUPER stub. company_id is null — a super admin belongs to no
   *  company, which is exactly the case several admin-screen bugs (the
   *  create-user company field, the roles company field) turned out to
   *  assume away. */
  sntSuperPage: async ({ page }, use) => {
    await seedAuth(page, {
      username: 'superadmin', email: 'super@stmcnc.com',
      company_id: null, plant_id: null, user_type: 'SNT_SUPER',
      is_snt_super: true, roles: ['SNT_SUPER']
    });
    await use(page);
  }
});

export { expect } from '@playwright/test';

/** Origin for fixtures which refuse external document/asset requests. */
export function localFixtureOrigin(): string {
  const origin = new URL(test.info().project.use.baseURL || 'http://localhost:4200');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) {
    throw new Error('Mocked browser fixtures require a loopback baseURL');
  }
  return origin.origin;
}
