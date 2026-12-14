import { test, expect, seedAuth, localFixtureOrigin } from './fixtures/auth';

test('a large fleet uses bounded pages, server totals and recovers a failed page request', async ({ page }, testInfo) => {
  const localOrigin = localFixtureOrigin();
  await seedAuth(page, { roles: ['COMPANY_ADMIN'], plant_id: null });
  // No production traffic: all API requests are fixtures, all sockets are closed,
  // and every other nonlocal request is refused.
  await page.routeWebSocket(/.*/, socket => socket.close());
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { status: 'success', data: [], unread: 0 } });
    if (url.origin !== localOrigin) return route.abort();
    return route.continue();
  });
  const requests: URL[] = [];
  let failPageTwo = true;
  let releaseOfflinePage!: () => void;
  const offlinePageReady = new Promise<void>(resolve => { releaseOfflinePage = resolve; });
  await page.route('**/api/dashboard?*', async route => {
    const url = new URL(route.request().url()); requests.push(url);
    const current = Number(url.searchParams.get('page'));
    const size = Number(url.searchParams.get('per_page'));
    const offline = url.searchParams.get('status') === 'offline';
    const total = offline ? 1000 : 10000;
    const firstMachine = (current - 1) * size + (offline ? 9001 : 1);
    expect(url.searchParams.get('paged')).toBe('1');
    expect(size).toBe(6);
    if (current === 2 && failPageTwo) { failPageTwo = false; return route.fulfill({ status: 503, json: { message: 'temporary failure' } }); }
    if (offline) await offlinePageReady;
    return route.fulfill({ json: {
      status: 'success', shift: { shift_code: 'DAY', shiftElapsedMinutes: 60, plannedMinutes: 480 },
      summary: { total: 10000, running: 7000, idle: 2000, alarm: 50, offline: 1000 },
      pagination: { page: current, per_page: size, total, total_pages: Math.ceil(total / size) },
      machines: Array.from({ length: 6 }, (_, i) => ({
        machine_id: firstMachine + i, machine_serial_no: `CNC-${firstMachine + i}`,
        status: offline ? 'OFFLINE' : 'RUNNING', alarm: false, run_time: '01:00:00', idle_time: '00:00:00',
        run_minutes: 60, idle_minutes: 0, utilization: 40, target_qty: 100, achieved_qty: 40,
        operator_name: 'Operator', part_name: 'Part', received_at: offline ? null : Math.floor(Date.now() / 1000)
      }))
    } });
  });
  await page.goto('/dashboard');
  // The directory renders one bounded API page while retaining the server fleet totals.
  await expect(page.getByRole('button', { name: /All machines\s*10000/ })).toBeVisible();
  await expect(page.locator('.ops-machine-grid > a')).toHaveCount(6);
  await page.getByRole('button', { name: 'Pause auto-advance', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Resume auto-advance', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('alert')).toContainText('retrying automatically');
  await page.getByRole('button', { name: 'Page 2', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'CNC-7', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.ops-machine-grid > a')).toHaveCount(6);
  await expect(page.getByRole('heading', { name: 'CNC-1', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Operations overview' })).toContainText('7000');
  await page.getByRole('button', { name: /Running\s*7000/ }).click();
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('running');
  await expect(page.getByRole('button', { name: /Running\s*7000/ })).toHaveAttribute('aria-pressed', 'true');
  expect(requests.at(-1)?.searchParams.get('page')).toBe('1');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('foundry-dashboard-desktop.png'), fullPage: true, animations: 'disabled' });

  // Offline (from the Gokul branch): the server's offline page, then back to every machine.
  // Adapted to the workspace cards: a card's state is its class (running, offline).
  const offlineFilter = page.getByRole('button', { name: /Offline\s*1000/ });
  try {
    await offlineFilter.click();
    await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('offline');
    expect(requests.at(-1)?.searchParams.get('page')).toBe('1');
    await expect(offlineFilter).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.ops-machine-grid > a.running')).toHaveCount(0);
  } finally {
    releaseOfflinePage();
  }
  await expect(page.getByRole('heading', { name: 'CNC-9001', exact: true })).toBeVisible();
  await expect(page.locator('.ops-machine-grid > a.offline')).toHaveCount(6);
  await expect(page.getByRole('heading', { name: 'CNC-1', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(offlineFilter).toBeVisible();
  await expect(page.locator('.ops-machine-grid > a')).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('foundry-dashboard-mobile.png'), fullPage: true, animations: 'disabled' });
  await offlineFilter.click();
  await expect.poll(() => requests.at(-1)?.searchParams.get('status')).toBe('all');
  await expect(offlineFilter).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('heading', { name: 'CNC-1', exact: true })).toBeVisible();
});

test('a paginated Idle view removes a machine as soon as live telemetry says it is Running', async ({ page }) => {
  const localOrigin = localFixtureOrigin();
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { status: 'success', data: [] } });
    return url.origin === localOrigin ? route.continue() : route.abort();
  });

  let sendMachineUpdate: ((status: 'RUNNING' | 'IDLE') => void) | undefined;
  await page.routeWebSocket(/\/socket\.io\//, socket => {
    socket.onMessage(message => {
      if (typeof message !== 'string') return;
      if (message.startsWith('40')) socket.send('40{"sid":"test-dashboard"}');
      if (message.startsWith('42["subscribeMachines",') && JSON.parse(message.slice(2))[1].includes(9)) {
        sendMachineUpdate = status => socket.send(`42${JSON.stringify(['machineUpdate', {
          machine_id: 9, machine_status: status, alarm: false, received_at: Math.floor(Date.now() / 1000)
        }])}`);
      }
    });
    socket.send('0{"sid":"test-transport","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
  });

  const idlePage = {
    status: 'success',
    summary: { total: 11, running: 1, idle: 5, alarm: 0, offline: 5 },
    pagination: { page: 1, per_page: 6, total: 5, total_pages: 1 },
    machines: [6, 7, 8, 9, 10].map(id => ({
      machine_id: id, machine_serial_no: `VMC-${id}`, status: 'IDLE', alarm: false
    }))
  };
  await page.route('**/api/dashboard?*', route => route.fulfill({ json: idlePage }));
  await page.goto('/dashboard?status=idle');
  // the workspace card is the link: "Open VMC-9, idle"
  const machine = page.getByRole('link', { name: /^Open VMC-9,/ });
  await expect(machine).toHaveAccessibleName('Open VMC-9, idle');
  await expect(page.locator('.ops-machine-grid > a')).toHaveCount(5);
  await expect.poll(() => typeof sendMachineUpdate).toBe('function');

  sendMachineUpdate!('RUNNING');
  await expect(machine).toHaveCount(0);
  await expect(page.locator('.ops-machine-grid > a')).toHaveCount(4);
  await expect(page.getByRole('button', { name: /^Idle\s*\d/ })).toHaveAttribute('aria-pressed', 'true');

  sendMachineUpdate!('IDLE');
  await expect(machine).toHaveAccessibleName('Open VMC-9, idle');
  await expect(page.locator('.ops-machine-grid > a')).toHaveCount(5);
});
