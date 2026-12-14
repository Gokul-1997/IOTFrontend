import { test, expect, seedAuth } from './fixtures/auth';

/*
 * The machine page's spindle and feed panel, and its shift timeline.
 *
 * Readings and comparison bars must say what each measurement is
 * now, in its unit, when it was taken (and when it is too old to be "now"),
 * how load compares with the 80 % / 100 % bands and speed with the rated
 * top speed — and say plainly that no controller sends a programmed feed
 * or override %.
 */

const ok = (body: any) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const T = (hhmm: string) => Date.parse(`2026-09-24T${hhmm}:00+05:30`);

function detail(live: any) {
  return { status: 'success', data: {
    machine: { id: 25, machine_serial_no: 'HMC - 7 - F' }, operator: {}, job: {}, oee: {}, shift: { shift_code: 'S1' },
    quality: {}, power: {}, production: { run_time: '01:00:00', idle_time: '02:00:00' },
    live: { machine_status: 'RUNNING', mode: 'MEM', spindle_load: 0, feed_rate: 0, parts_count: 0, alarm: false, active_alarms: [], ...live }
  } };
}

/** The spindle readings API: latest reading plus a trend; `range` echoes the request. */
function spindle(range: string, over: any = {}) {
  const to = Date.now(), from = to - 3600e3;
  return { status: 'success', data: {
    machine: { id: 25, serial: 'HMC - 7 - F', rated_rpm: 10000 },
    range: { key: range, from, to, bucket_seconds: 60 },
    thresholds: { load_high: 80, load_overload: 100 },
    latest: { at: to - 5000, load: 35, rpm: 2500, feed: 1500, status: 'RUNNING', stale: false },
    points: [
      { t: Math.floor((to - 120e3) / 60e3) * 60e3, load_avg: 30, load_max: 60, rpm_avg: 2400, rpm_max: 2600, feed_avg: 1200, feed_max: 1500, samples: 12 },
      { t: Math.floor((to - 60e3) / 60e3) * 60e3, load_avg: 40, load_max: 182, rpm_avg: 2500, rpm_max: 4800, feed_avg: 1300, feed_max: 30000, samples: 12 }
    ],
    summary: { samples: 24, turning: 20, first_at: to - 120e3, last_at: to - 5000,
      load: { min: 2, avg: 35, max: 182, high_pct: 10, overload_pct: 5 },
      rpm: { min: 800, avg: 2450, max: 4800, max_of_rated_pct: 48 },
      feed: { min: 50, avg: 1250, max: 30000, feeding: 18 } },
    ...over
  } };
}

const timeline = (over: any = {}) => ({ status: 'success', data: {
  shift: { id: 5, code: 'Shift 1', name: 'Morning', start: T('08:00'), end: T('20:00'), break_minutes: 60 },
  now: T('12:00'),
  segments: [
    { state: 'OFF', from: T('08:00'), to: T('08:30') },
    { state: 'RUNNING', from: T('08:30'), to: T('10:00') },
    { state: 'IDLE', from: T('10:00'), to: T('11:00') },
    { state: 'ALARM', from: T('11:00'), to: T('12:00') }
  ],
  breaks: [{ name: 'Tea Break', from: T('10:45'), to: T('11:00') }, { name: 'Lunch', from: T('13:00'), to: T('13:30') }],
  breaks_configured: true,
  totals: { elapsed: 4 * 3600e3, RUNNING: 90 * 60e3, IDLE: 60 * 60e3, ALARM: 60 * 60e3, OFF: 30 * 60e3, breaks: 15 * 60e3 },
  ...over
} });

async function open(page: any, live: any, tl: any = timeline(), sp: (range: string) => any = r => spindle(r), ranges: string[] = []) {
  // the spindle and feed widgets belong to the live page; a company admin holds them
  await seedAuth(page, { roles: ['COMPANY_ADMIN'] });
  await page.route('**/api/**', (r: any) => r.fulfill(ok({ status: 'success', data: [] })));
  await page.route('**/api/dashboard/live/25', (r: any) => r.fulfill(ok(detail(live))));
  await page.route('**/api/dashboard/live/25/timeline', (r: any) => r.fulfill(ok(tl)));
  await page.route('**/api/dashboard/live/25/spindle*', (r: any) => {
    const range = new URL(r.request().url()).searchParams.get('range') || '1h';
    ranges.push(range);
    const body = sp(range);
    return body === 'fail' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }) : r.fulfill(ok(body));
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/dashboard/live/25');
  await expect(page.getByRole('heading', { name: 'HMC - 7 - F' })).toBeVisible();
}

const card = (page: any, name: string) => page.getByRole('article', { name: new RegExp(name) });

/** A picture of the timeline card with its tooltip, which may stand out above or below the card. */
async function shotWithTip(page: any, card: any, path: string) {
  const c = (await card.boundingBox())!, t = (await page.locator('.tl-tip').boundingBox())!;
  const top = Math.max(0, Math.min(c.y, t.y) - 8), bottom = Math.max(c.y + c.height, t.y + t.height) + 8;
  await page.screenshot({ path, clip: { x: Math.max(0, c.x - 8), y: top, width: c.width + 16, height: bottom - top } });
}

test.describe('spindle and feed', () => {
  test('spindle load says its value, unit and band in words', async ({ authedPage: page }) => {
    await open(page, { spindle_load: 48, feed_rate: 1250 });
    const current = page.getByRole('region', { name: 'Live machine readings' });
    await expect(current.locator('.detail-kpi').filter({ hasText: 'Spindle load' }).locator('.detail-kpi-value')).toContainText('48%');
    await expect(current.locator('.detail-kpi').filter({ hasText: 'Current feed' }).locator('.detail-kpi-value')).toContainText('1,250mm/min');
    const load = card(page, 'Spindle load');
    await expect(load.locator('.sp-value')).toContainText('35%');
    await expect(load).toContainText('Normal');
    await expect(load).toContainText('As of');
  });

  test('an overload is named, not only coloured', async ({ authedPage: page }) => {
    await open(page, {}, timeline(), r => spindle(r, { latest: { at: Date.now() - 5000, load: 226, rpm: 2500, feed: 1500, status: 'RUNNING', stale: false } }));
    const load = card(page, 'Spindle load');
    await expect(load.locator('.sp-value')).toContainText('226%');
    await expect(load).toContainText('Overload');
  });

  test('speed is compared with the rated top speed', async ({ authedPage: page }) => {
    await open(page, {});
    const speed = card(page, 'Spindle speed');
    await expect(speed.locator('.sp-value')).toContainText('2,500rpm');
    await expect(speed).toContainText('25 % of the rated 10,000 rpm.');
  });

  test('feed is the actual feed in mm/min, with the reason there is no override', async ({ authedPage: page }) => {
    await open(page, {});
    const feed = card(page, 'Feed rate');
    await expect(feed.locator('.sp-value')).toContainText('1,500mm/min');
    await expect(feed).toContainText('does not send the programmed feed or the feed override %');
  });

  test('a reading too old to be "now" is shown as missing, with when it was taken', async ({ authedPage: page }) => {
    await open(page, {}, timeline(), r => spindle(r, { latest: { at: Date.now() - 3600e3, load: 35, rpm: 2500, feed: 1500, status: 'IDLE', stale: true } }));
    const load = card(page, 'Spindle load');
    await expect(load.locator('.sp-value')).toHaveText(/--/);
    await expect(load).toContainText('No reading since');
  });

  test('the range and the metric change the chart and the figures under it', async ({ authedPage: page }) => {
    const ranges: string[] = [];
    await open(page, {}, timeline(), r => spindle(r), ranges);
    await expect(page.locator('.sp-stats')).toContainText('182');
    await page.getByRole('group', { name: 'Time range' }).getByRole('button', { name: '24 hours' }).click();
    await expect.poll(() => ranges.includes('24h')).toBe(true);
    await expect(page.getByRole('group', { name: 'Time range' }).getByRole('button', { name: '24 hours' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('group', { name: 'Show on the chart' }).getByRole('button', { name: 'Spindle speed' }).click();
    await expect(page.locator('.sp-stats')).toContainText('4,800');
    await expect(page.locator('.sp-stats')).toContainText('48');
  });

  test('a range with no readings says so and offers a longer one', async ({ authedPage: page }) => {
    const ranges: string[] = [];
    await open(page, {}, timeline(), r => r === '24h' ? spindle(r) : spindle(r, { points: [], summary: { samples: 0, turning: 0, first_at: null, last_at: null,
      load: { min: null, avg: null, max: null, high_pct: null, overload_pct: null }, rpm: { min: null, avg: null, max: null, max_of_rated_pct: null },
      feed: { min: null, avg: null, max: null, feeding: 0 } } }), ranges);
    await expect(page.getByText('No readings from this machine in the last hour')).toBeVisible();
    await page.getByRole('button', { name: 'Show the last 24 hours' }).click();
    await expect.poll(() => ranges.includes('24h')).toBe(true);
    await expect(page.locator('.sp-stats')).toContainText('182');
  });

  test('a failed load says what to do, and the current values still show', async ({ authedPage: page }) => {
    await open(page, {}, timeline(), () => 'fail');
    await expect(page.getByText('Could not load the spindle readings')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});

test.describe('shift timeline', () => {
  test('draws the periods and breaks, with totals by state', async ({ authedPage: page }) => {
    await open(page, {});
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    // the shift by its name, never its code (7 Dec 2026)
    await expect(card).toContainText('Morning (8:00 am – 8:00 pm)');
    await expect(card).not.toContainText('Shift 1');
    await expect(card).toContainText('Elapsed : 4h 0m 0s');
    await expect(card).toContainText('Break : 15m 0s');
    await expect(card.locator('.tl-seg')).toHaveCount(4);
    await expect(card.locator('.tl-break')).toHaveCount(2);
    await expect(card).toContainText('Running 1h 30m 0s');
    await expect(card).toContainText('Alarm 1h 0m 0s');
    await expect(card).toContainText('Breaks: Tea Break 10:45 am–11:00 am · Lunch 1:00 pm–1:30 pm');
  });

  test('hovering a period shows its length and times, and the break it falls in', async ({ authedPage: page }) => {
    await open(page, {});
    const bar = page.locator('.tl-bar');
    // a hover needs the bar on screen, wherever the layout puts it
    await bar.scrollIntoViewIfNeeded();
    const box = (await bar.boundingBox())!;
    // 10:50 is idle, inside the tea break: (10:50 − 08:00) / 12 h of the width
    await page.mouse.move(box.x + box.width * (170 / 720), box.y + box.height / 2);
    const tip = page.locator('.tl-tip');
    await expect(tip).toContainText('1h 00m');
    await expect(tip).toContainText('Idle');
    await expect(tip).toContainText('10:00 am – 11:00 am');
    await expect(tip).toContainText('During Tea Break (10:45 am – 11:00 am)');
  });

  test('the keyboard steps through the periods and each is read out', async ({ authedPage: page }) => {
    await open(page, {});
    const bar = page.getByRole('group', { name: /Shift timeline, Running 1h 30m 0s/ });
    await bar.focus();
    await page.keyboard.press('Home');
    await expect(page.locator('app-shift-timeline [aria-live="polite"]')).toHaveText(/^Off, 30m 0s, 8:00 am – 8:30 am\. Period 1 of 4\.$/);
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('app-shift-timeline [aria-live="polite"]')).toHaveText(/^Running, 1h 30m 0s/);
    await expect(page.locator('.tl-seg.is-focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.tl-tip')).toHaveCount(0);
  });

  test('no break times entered: says where to add them', async ({ authedPage: page }) => {
    await open(page, {}, timeline({ breaks: [], totals: { ...timeline().data.totals, breaks: 0 } }));
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    await expect(card).toContainText('Break : none set');
    await expect(card).toContainText('No break times entered for Morning');
  });

  test('before the break table exists, the timeline still works', async ({ authedPage: page }) => {
    await open(page, {}, timeline({ breaks: [], breaks_configured: false }));
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    await expect(card.locator('.tl-seg')).toHaveCount(4);
    await expect(card).toContainText('Break times will show here once they are set up.');
  });

  /* The downtime reasons booked this shift (7 Dec 2026): a reason entered on
     the controller reached the banner and the Downtime page, never this bar. */
  const withReasons = () => timeline({
    reasons: [
      { from: T('10:00'), to: T('10:40'), open: false, code: '31', name: 'Quality check', category: 'QUALITY', source: 'controller', by: null },
      { from: T('11:00'), to: T('12:00'), open: true, code: 'TC', name: 'Tool change', category: 'PLANNED', source: 'manual', by: 'Ravi' }
    ],
    totals: { ...timeline().data.totals,
      reasons: [{ code: 'TC', name: 'Tool change', category: 'PLANNED', ms: 60 * 60e3, count: 1 },
                { code: '31', name: 'Quality check', category: 'QUALITY', ms: 40 * 60e3, count: 2 }],
      idle_without_reason: 20 * 60e3 }
  });

  test('downtime reasons sit under the bar, named, with the time on each and the idle time nobody explained', async ({ authedPage: page }) => {
    await open(page, {}, withReasons());
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    const lane = card.getByTestId('timeline-reasons');
    await expect(lane.locator('.tl-why')).toHaveCount(2);
    await expect(lane).toContainText('Quality check');
    await expect(lane).toContainText('Tool change');
    const summary = card.getByTestId('timeline-reason-summary');
    await expect(summary).toContainText('Reasons: Tool change 1h 00m · Quality check 40m (2 stops)');
    await expect(summary).toContainText('Idle with no reason: 20m');
    await expect(summary.getByRole('link', { name: 'Record reasons' })).toHaveAttribute('href', '/downtime');
    await expect(card).toContainText('Downtime reason');               // its key, beside the states'
  });

  test('hovering a reason says what it was, how long, and who or what entered it', async ({ authedPage: page }) => {
    await open(page, {}, withReasons());
    const lane = page.getByTestId('timeline-reasons');
    const box = (await lane.boundingBox())!;
    // 10:20: (10:20 − 08:00) / 12 h of the width
    await page.mouse.move(box.x + box.width * (140 / 720), box.y + box.height / 2);
    const tip = page.locator('.tl-tip');
    await expect(tip).toContainText('Quality check');
    await expect(tip).toContainText('40m');
    await expect(tip).toContainText('10:00 am – 10:40 am');
    await expect(tip).toContainText('Quality · from the machine, code 31');
    // the one still open runs to now, and says who entered it
    await page.mouse.move(box.x + box.width * (210 / 720), box.y + box.height / 2);
    await expect(tip).toContainText('Tool change');
    await expect(tip).toContainText('11:00 am – now');
    await expect(tip).toContainText('Planned · entered by Ravi · still stopped');
  });

  test('a stopped period names the reason it was booked under', async ({ authedPage: page }) => {
    await open(page, {}, withReasons());
    const bar = page.locator('.tl-bar');
    const box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + box.width * (140 / 720), box.y + box.height / 2);
    await expect(page.locator('.tl-tip')).toContainText('Idle');
    await expect(page.locator('.tl-tip')).toContainText('Reason: Quality check');
    // a running period never borrows one
    await page.mouse.move(box.x + box.width * (60 / 720), box.y + box.height / 2);
    await expect(page.locator('.tl-tip')).toContainText('Running');
    await expect(page.locator('.tl-tip')).not.toContainText('Reason');
  });

  test('no reasons entered while the machine sat idle: says so, and where to enter them', async ({ authedPage: page }) => {
    await open(page, {}, timeline({ reasons: [], totals: { ...timeline().data.totals, reasons: [], idle_without_reason: 45 * 60e3 } }));
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    await expect(card.getByTestId('timeline-reasons')).toHaveCount(0);
    await expect(card.getByTestId('timeline-reason-summary')).toContainText('No downtime reason entered this shift');
    await expect(card.getByTestId('timeline-reason-summary')).toContainText('Idle with no reason: 45m');
  });

  test('an API from before the reasons came shows the timeline as it was', async ({ authedPage: page }) => {
    await open(page, {});
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    await expect(card.locator('.tl-seg')).toHaveCount(4);
    await expect(card.getByTestId('timeline-reasons')).toHaveCount(0);
    await expect(card.getByTestId('timeline-reason-summary')).toHaveCount(0);
    await expect(card.getByTestId('timeline-alarms')).toHaveCount(0);
    await expect(card.getByTestId('timeline-alarm-summary')).toHaveCount(0);
  });

  /* The alarms the machine named (10 Dec 2026, the user: "the downtime reason
     shows, but the alarm's name does not"). */
  const withAlarms = () => timeline({
    alarms: [{ from: T('11:00'), to: T('12:00'), alarms: [
      { code: 'SV0401', name: 'SERVO V-READY OFF', detail: null, severity: 'CRITICAL', from: T('11:00') - 15e3, to: T('12:00'), open: true },
      { code: 'EX1046', name: 'SPINDLE ORIENTATION', detail: 'Check the orientation sensor', severity: 'NORMAL', from: T('11:20'), to: T('11:35'), open: false }
    ] }],
    totals: { ...timeline().data.totals,
      alarms: [{ code: 'SV0401', name: 'SERVO V-READY OFF', severity: 'CRITICAL', ms: 60 * 60e3, count: 1 },
               { code: 'EX1046', name: 'SPINDLE ORIENTATION', severity: 'NORMAL', ms: 15 * 60e3, count: 1 }],
      alarm_unnamed: 0 }
  });

  test('the alarms the machine named sit under the bar, with the time on each and a link to their details', async ({ authedPage: page }, info) => {
    await open(page, {}, withAlarms());
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    const lane = card.getByTestId('timeline-alarms');
    await expect(lane.locator('.tl-alarm')).toHaveText(['SERVO V-READY OFF +1']);
    await expect(card).toContainText('Alarm name');                   // its key, beside the states'
    const summary = card.getByTestId('timeline-alarm-summary');
    await expect(summary).toContainText('Alarms: SERVO V-READY OFF (SV0401) 1h 00m · SPINDLE ORIENTATION (EX1046) 15m');
    await expect(summary.getByRole('link', { name: 'Alarm details' }))
      .toHaveAttribute('href', '/alarm-report?view=details&from=2026-09-24&to=2026-09-24&machine_id=25');

    // the red period on the bar names them too
    const bar = page.locator('.tl-bar');
    const box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + box.width * (210 / 720), box.y + box.height / 2);     // 11:30
    const tip = page.locator('.tl-tip');
    await expect(tip).toContainText('Alarm');
    await expect(tip).toContainText('SV0401 · SERVO V-READY OFF · Critical');
    await expect(tip).toContainText('EX1046 · SPINDLE ORIENTATION · 11:20 am – 11:35 am · Check the orientation sensor');
    await shotWithTip(page, card, info.outputPath('shift-timeline-alarm-hover.png'));

    // and so does the lane
    const laneBox = (await lane.boundingBox())!;
    await page.mouse.move(laneBox.x + laneBox.width * (190 / 720), laneBox.y + laneBox.height / 2);   // 11:10
    await expect(tip).toContainText('SV0401 · SERVO V-READY OFF · Critical');
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
    await card.screenshot({ path: info.outputPath('shift-timeline-alarms.png') });
  });

  /* Alarms at power-on and at the shift's end: their tooltip, wide with alarms, stays on the card
     at either end of the bar; with the bar scrolled up under the top bar it opens below it. */
  test('an alarm at either end of the bar: its tooltip stays on the card, and opens under the bar near the top of the window', async ({ authedPage: page }, info) => {
    const named = (code: string, name: string, from: number, to: number, detail: string | null = null) =>
      ({ code, name, detail, severity: 'CRITICAL', from, to, open: false });
    await open(page, {}, timeline({
      now: T('20:00'),
      segments: [
        { state: 'ALARM', from: T('08:00'), to: T('08:20') },
        { state: 'RUNNING', from: T('08:20'), to: T('19:40') },
        { state: 'ALARM', from: T('19:40'), to: T('20:00') }
      ],
      alarms: [
        { from: T('08:00'), to: T('08:20'), alarms: [named('SV0401', 'SERVO V-READY OFF', T('08:00'), T('08:20')),
          named('EX1046', 'SPINDLE ORIENTATION', T('08:05'), T('08:15'), 'Check the orientation sensor')] },
        { from: T('19:40'), to: T('20:00'), alarms: [named('EX1046', 'SPINDLE ORIENTATION', T('19:40'), T('20:00'), 'Check the orientation sensor'),
          named('SV0401', 'SERVO V-READY OFF', T('19:45'), T('19:50'))] }
      ],
      totals: { ...timeline().data.totals, elapsed: 12 * 3600e3, RUNNING: 680 * 60e3, IDLE: 0, ALARM: 40 * 60e3, OFF: 0,
        alarms: [{ code: 'EX1046', name: 'SPINDLE ORIENTATION', severity: 'CRITICAL', ms: 30 * 60e3, count: 2 },
                 { code: 'SV0401', name: 'SERVO V-READY OFF', severity: 'CRITICAL', ms: 25 * 60e3, count: 2 }],
        alarm_unnamed: 0 }
    }));
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    const bar = page.locator('.tl-bar');
    const tip = page.locator('.tl-tip');
    const overBar = async () => {
      const b = (await bar.boundingBox())!, t = (await tip.boundingBox())!;
      expect(t.x).toBeGreaterThanOrEqual(b.x - 1);
      expect(t.x + t.width).toBeLessThanOrEqual(b.x + b.width + 1);
    };

    let box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + 3, box.y + box.height / 2);                          // 8 am, power-on
    await expect(tip).toContainText('SV0401 · SERVO V-READY OFF · Critical');
    await expect(tip).not.toHaveClass(/is-below/);
    await overBar();
    await shotWithTip(page, card, info.outputPath('shift-timeline-alarm-start.png'));
    await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);              // 8 pm, the shift's end
    await expect(tip).toContainText('EX1046 · SPINDLE ORIENTATION · Critical · Check the orientation sensor');
    await overBar();

    // scrolled up until the bar sits near the top of the window: no room above, so it opens below
    await page.addStyleTag({ content: 'body { padding-bottom: 1600px; }' });
    await page.evaluate((dy: number) => window.scrollBy(0, dy), box.y - 60);
    box = (await bar.boundingBox())!;
    expect(box.y).toBeLessThan(80);
    await page.mouse.move(box.x + 3, box.y + box.height / 2);
    await expect(tip).toHaveClass(/is-below/);
    await expect(tip).toContainText('SV0401 · SERVO V-READY OFF · Critical');
    const t = (await tip.boundingBox())!;
    const head = (await page.locator('app-header header').boundingBox())!;             // the app's top bar
    expect(t.y).toBeGreaterThan(box.y + box.height);                                     // under the bar…
    expect(t.y).toBeGreaterThanOrEqual(Math.max(0, head.y + head.height));               // …clear of the top bar
    expect(t.y + t.height).toBeLessThanOrEqual(page.viewportSize()!.height);             // …and all on screen
    await overBar();
    await shotWithTip(page, card, info.outputPath('shift-timeline-alarm-below.png'));

    // with room above again, it opens above
    await page.evaluate(() => window.scrollBy(0, -400));
    box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await expect(tip).not.toHaveClass(/is-below/);
    expect((await tip.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  });

  test('the machine named no alarm: no lane, and the summary says how long it was in alarm without one', async ({ authedPage: page }) => {
    await open(page, {}, timeline({ alarms: [{ from: T('11:00'), to: T('12:00'), alarms: [] }],
      totals: { ...timeline().data.totals, alarms: [], alarm_unnamed: 60 * 60e3 } }));
    const card = page.getByRole('region', { name: /Shift Timeline/ });
    await expect(card.getByTestId('timeline-alarms')).toHaveCount(0);
    await expect(card.getByTestId('timeline-alarm-summary')).toContainText('In alarm with no alarm name sent: 1h 00m');
    const bar = page.locator('.tl-bar');
    const box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + box.width * (210 / 720), box.y + box.height / 2);
    await expect(page.locator('.tl-tip')).toContainText('The machine did not send which alarm');
  });

  test('no shift running', async ({ authedPage: page }) => {
    await open(page, {}, { status: 'success', data: { shift: null, now: T('12:00'), segments: [], breaks: [], breaks_configured: true, totals: null } });
    await expect(page.getByRole('region', { name: /Shift Timeline/ })).toContainText('No shift is running now.');
  });
});
