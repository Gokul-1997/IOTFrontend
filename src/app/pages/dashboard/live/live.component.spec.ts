import { ChangeDetectorRef, NgZone } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { of } from 'rxjs';
import { LiveComponent, durationSeconds, reading } from './live.component';
import { DashboardService } from '../dashboard.service';
import { SocketService } from '../../../core/services/socket.service';
import { AuthService } from '../../../core/services/auth.service';
import { ChartsService } from '../../charts/charts.service';
import { PhotoViewerService } from '../../../shared/photo-viewer/photo-viewer.service';
import { BackService } from '../../../core/services/back.service';

function component() {
  return new LiveComponent({} as ActivatedRoute, {} as DashboardService, {} as SocketService,
    { run: (callback: () => void) => callback() } as NgZone, { markForCheck() {} } as ChangeDetectorRef,
    { getCompanyPermissions: () => [], isAdmin: () => false, hasPermission: () => false } as unknown as AuthService,
    { getChartData: () => of({ data: { hourlyCount: [] } }) } as unknown as ChartsService,
    { open: () => {} } as unknown as PhotoViewerService, {} as BackService);
}
const snapshot = {
  machine: { machine_serial_no: 'VMC-01' },
  job: { target_qty: 100, achieved_qty: 59 },
  live: { machine_status: 'RUNNING', parts_count: 59, spindle_load: 42, feed_rate: 1200, mode: 'AUTO' }
};
function apply(view: LiveComponent, data: unknown) { (view as any).applyApiData({ data }); }

describe('Machine dashboard measurements', () => {
  it('keeps unavailable sensors separate from valid zero readings', () => {
    for (const value of [null, undefined, '', ' ', false, NaN, Infinity, [], {}, -2]) expect(reading(value)).toBeNull();
    expect(reading(0)).toBe(0);
    expect(reading('12.5')).toBe(12.5);
    const view = component();
    apply(view, { machine: { name: 'Machine' } });
    expect(view.livePartCount).toBeNull();
    expect(view.liveSpindleLoad).toBeNull();
    expect(view.attainment).toBeNull();
    expect(view.formatDuration(view.runTime)).toBe('—');
  });
  it('formats setup seconds correctly, including zero and durations longer than a day', () => {
    const view = component();
    view.production = { manual_seconds: 3661 };
    expect(view.setupTime).toBe('01h 01m 01s');
    view.production.manual_seconds = 0;
    expect(view.setupTime).toBe('00h 00m 00s');
    expect(view.formatDuration('25:12:01')).toBe('25h 12m 01s');
    expect(durationSeconds('01:90:00')).toBeNull();
    expect(durationSeconds('01:30')).toBe(5400);
  });
  it('does not show a fabricated idle distribution for empty or partial time readings', () => {
    const view = component();
    view.runTime = '00:00:00'; view.idleTime = '00:00:00';
    expect(view.recordedSeconds).toBe(0);
    expect(view.runningShare).toBe(0);
    view.runTime = '03:00:00'; view.idleTime = '01:00:00';
    expect(view.runningShare).toBe(75);
    view.idleTime = null;
    expect(view.timeComplete).toBe(false);
  });
  it('keeps adjusted API production counts and displays over-target output without clipping its value', () => {
    const view = component(); view.machineId = 1;
    apply(view, snapshot);
    view.handleSocket({ machine_id: 1, parts_count: 29 });
    expect(view.livePartCount).toBe(59);
    apply(view, { ...snapshot, live: { ...snapshot.live, parts_count: 125 } });
    expect(view.attainment).toBe(125);
    expect(view.overTarget).toBe(25);
    expect(view.remaining).toBe(0);
    expect(view.boundedPercent(view.attainment)).toBe(100);
    view.job.target_qty = 0;
    expect(view.attainment).toBeNull();
  });
  it('applies socket freshness per field and returns to API readings after a stale connection', () => {
    const view = component(); view.machineId = 1;
    apply(view, snapshot);
    view.handleSocket({ machine_id: 1, machine_status: 'IDLE' });
    apply(view, { ...snapshot, live: { ...snapshot.live, spindle_load: 65 } });
    expect(view.liveStatus).toBe('IDLE');
    expect(view.liveSpindleLoad).toBe(65);
    (view as any).socketFields.set('machine_status', Date.now() - 46_000);
    apply(view, snapshot);
    expect(view.liveStatus).toBe('RUNNING');
    view.handleSocket({ machine_id: 2, machine_status: 'OFFLINE', spindle_load: 99 });
    expect(view.liveStatus).toBe('RUNNING');
    expect(view.liveSpindleLoad).toBe(42);
  });
  it('shows alarms independently of running status and clears stale readings on a new snapshot', () => {
    const view = component(); view.machineId = 1;
    apply(view, snapshot);
    view.handleSocket({ machine_id: '1', alarm: true });
    expect(view.displayStatus).toBe('ALARM');
    expect(view.liveStatus).toBe('RUNNING');
    view.handleSocket({ machine_id: 1, alarm: false, spindle_load: null });
    expect(view.displayStatus).toBe('RUNNING');
    expect(view.liveSpindleLoad).toBeNull();
    apply(view, { machine: snapshot.machine });
    expect(view.job).toEqual({});
    expect(view.livePartCount).toBeNull();
  });
});

/* ── Why a stopped machine is stopped (Gokul branch, 7 Dec 2026) ── */

const now = Date.parse('2026-11-24T04:00:00Z');
function make() {
  const socket = { setMachineScope: vi.fn(), clearMachineScope: vi.fn() };
  const auth = { getCompanyPermissions: () => [], isAdmin: () => false, hasPermission: () => false };
  const c = new LiveComponent({} as any, {} as any, socket as any,
    { run: (fn: () => void) => fn() } as any, { markForCheck: vi.fn() } as any, auth as any,
    { getChartData: () => of({ data: { hourlyCount: [] } }) } as any, { open: vi.fn() } as any, {} as any);
  (c as any).resetMachine(19);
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
  (c as any).resetMachine(20);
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
    (c as any).resetMachine(20);
    expect(c.lastDowntime).toBeNull();
    expect(c.stopReason).toBeNull();
  });
});
