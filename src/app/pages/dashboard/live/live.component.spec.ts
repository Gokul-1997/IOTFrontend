import { LiveComponent } from './live.component';

const now = Date.parse('2026-11-24T04:00:00Z');
function make() {
  const socket = { setMachineScope: vi.fn(), clearMachineScope: vi.fn() };
  const c = new LiveComponent({} as any, {} as any, socket as any,
    { run: (fn: () => void) => fn() } as any, { markForCheck: vi.fn() } as any, {} as any, { open: vi.fn() } as any, {} as any);
  (c as any).showMachine(19);
  return c;
}
const event = (value: unknown, extra: any = {}) => ({ machine_id: 19, machine_status: 'IDLE',
  received_at: now / 1000, controller_downtime_observed_at: now / 1000, controller_downtime_value: value, ...extra });
const api = (value: unknown, extra: any = {}) => ({ data: { machine: { id: 19 },
  live: { machine_status: 'IDLE', controller_downtime_value: value,
    controller_downtime_observed_at: now / 1000, ...extra } } });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

test('VMC19 displays its raw signal independently from its explicit alarm description', () => {
  const c = make();
  (c as any).applyApiData(api(4, { alarm: true, active_alarms: [
    { alarm_code: 'EX1071', message: 'AIR PRESSURE NOT OK' }
  ] }));
  expect(c.controllerDowntimeSignal).toBe(4);
  expect(c.activeAlarms).toEqual([{ alarm_code: 'EX1071', message: 'AIR PRESSURE NOT OK' }]);
});

test.each([0, null, undefined, NaN, Infinity, '4', {}, false])('a socket value of %j clears an earlier signal', value => {
  const c = make();
  c.handleSocket(event(4));
  expect(c.controllerDowntimeSignal).toBe(4);
  c.handleSocket(event(value));
  expect(c.controllerDowntimeSignal).toBeNull();
});

test('another machine cannot set or clear this machine signal and switching machines resets it', () => {
  const c = make();
  c.handleSocket(event(4));
  c.handleSocket(event(0, { machine_id: 20 }));
  expect(c.controllerDowntimeSignal).toBe(4);
  (c as any).showMachine(20);
  expect(c.controllerDowntimeSignal).toBeNull();
  (c as any).applyApiData(api(4));
  expect(c.controllerDowntimeSignal).toBeNull();
  c.handleSocket(event(4));
  expect(c.controllerDowntimeSignal).toBeNull();
});

test('a stale, future, missing-clock or offline signal is never presented as current', () => {
  const c = make();
  for (const extra of [
    { controller_downtime_observed_at: (now - 60_001) / 1000 }, { controller_downtime_observed_at: (now + 1000) / 1000 },
    { controller_downtime_observed_at: undefined }, { controller_downtime_observed_at: 'invalid' }, { machine_status: 'OFFLINE' }
  ]) {
    c.handleSocket(event(4, extra));
    expect(c.controllerDowntimeSignal).toBeNull();
  }
  c.handleSocket(event(4));
  expect(c.controllerDowntimeSignal).toBe(4);
  vi.advanceTimersByTime(60_001);
  expect(c.controllerDowntimeSignal).toBeNull();
});

test('the API accepts the source ISO clock, clears a missing signal and respects a newer socket snapshot', () => {
  const c = make();
  (c as any).applyApiData(api(4, { controller_downtime_observed_at: new Date(now).toISOString() }));
  expect(c.controllerDowntimeSignal).toBe(4);
  (c as any).applyApiData(api(undefined));
  expect(c.controllerDowntimeSignal).toBeNull();
  c.handleSocket(event(5));
  (c as any).applyApiData(api(4));
  expect(c.controllerDowntimeSignal).toBe(5);
});

test('configured reason names follow the current code and never borrow the separate alarm message', () => {
  const c = make();
  (c as any).applyApiData(api(4, { controller_downtime_reason: { id: 25, code: '4', name: 'TEA' } }));
  expect(c.controllerDowntimeReason).toBe('TEA');
  c.handleSocket(event(6));
  expect(c.controllerDowntimeReason).toBeNull();
  (c as any).applyApiData(api(6, { controller_downtime_reason: { id: 27, code: '6', name: 'Inspection' } }));
  expect(c.controllerDowntimeReason).toBe('Inspection');
  c.handleSocket(event(0));
  expect(c.controllerDowntimeReason).toBeNull();
});

/* The chip beside a stopped machine's status (7 Dec 2026): why it is stopped. */
describe('the stop reason beside the status', () => {
  const ist = (hhmm: string) => new Date(`2026-11-24T${hhmm}:00+05:30`).toISOString();
  const quality = { reason: { code: '31', name: 'Quality check', category: 'QUALITY' }, started_at: ist('09:12'),
    ended_at: null, source: 'controller', entered_by: null };
  const withLast = (last: any, live: any = {}) => ({ data: { machine: { id: 19 }, last_downtime: last,
    live: { machine_status: 'IDLE', controller_downtime_value: null, controller_downtime_observed_at: null, ...live } } });

  test('an open reason reads "since", with where it came from', () => {
    const c = make();
    (c as any).applyApiData(withLast(quality));
    expect(c.stopReason).toEqual({ name: 'Quality check', when: 'since 9:12 am', current: true, detail: 'Quality · from the machine, code 31' });
  });

  test('an ended one is the last, with its times and who entered it', () => {
    const c = make();
    (c as any).applyApiData(withLast({ reason: { code: 'TC', name: 'Tool change', category: 'PLANNED' },
      started_at: ist('08:05'), ended_at: ist('08:20'), source: 'manual', entered_by: 'Ravi' }));
    expect(c.stopReason).toEqual({ name: 'Tool change', when: '8:05 am – 8:20 am', current: false,
      detail: 'Planned · entered by Ravi · 8:05 am – 8:20 am' });
  });

  test('the code the controller reports now comes first', () => {
    const c = make();
    (c as any).applyApiData(withLast(null, { controller_downtime_value: 4, controller_downtime_observed_at: now / 1000,
      controller_downtime_reason: { id: 25, code: '4', name: 'TEA', category: 'PLANNED' } }));
    expect(c.stopReason).toEqual({ name: 'TEA', when: 'now', current: true, detail: 'Planned · from the machine, code 4' });
    // …and takes its start from the event it has been running in
    (c as any).applyApiData(withLast({ ...quality, reason: { code: '4', name: 'TEA', category: 'PLANNED' } },
      { controller_downtime_value: 4, controller_downtime_observed_at: now / 1000 }));
    expect(c.stopReason?.when).toBe('since 9:12 am');
  });

  test('a running machine, nothing booked, or a stop with no reason shows nothing', () => {
    const c = make();
    (c as any).applyApiData(withLast(quality, { machine_status: 'RUNNING' }));
    expect(c.stopReason).toBeNull();
    (c as any).applyApiData(withLast(null));
    expect(c.stopReason).toBeNull();
    (c as any).applyApiData(withLast({ ...quality, reason: null }));
    expect(c.stopReason).toBeNull();
    (c as any).applyApiData({ data: { machine: { id: 19 }, live: { machine_status: 'IDLE' } } });   // an older API
    expect(c.stopReason).toBeNull();
  });

  test('another machine starts with no reason', () => {
    const c = make();
    (c as any).applyApiData(withLast(quality));
    (c as any).showMachine(20);
    expect(c.lastDowntime).toBeNull();
    expect(c.stopReason).toBeNull();
  });
});
