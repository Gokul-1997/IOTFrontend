import { vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ShiftTimelineComponent } from './shift-timeline.component';
import { DashboardService } from '../dashboard.service';
import { ChartsService } from '../../charts/charts.service';
import { AuthService } from '../../../core/services/auth.service';

/* The shift timeline, on the machine page and on the Charts page (8 Dec 2026,
   the user: "Shift Timeline — I need it on the Charts page, same chart"), with
   the jobs the machine ran ("one machine runs 2 or 3 components in a day —
   show the full flow"). */

const at = (hhmm: string, day = '2026-12-07') => new Date(`${day}T${hhmm}:00+05:30`).getTime();

const JOBS = [
  { id: 41, from: at('08:00'), to: at('13:00'), open: false, part_name: 'Gear Housing', part_number: 'GH-2207',
    operation_number: '10', standard_seconds: 95, parts: 120, run_ms: 12_480_000, avg_cycle_seconds: 104 },
  { id: 42, from: at('13:00'), to: at('20:00'), open: false, part_name: null, part_number: 'FL-300',
    operation_number: null, standard_seconds: null, parts: 60, run_ms: 5_400_000, avg_cycle_seconds: 90 }
];

/** A whole production day that is over: Morning 8 am – 8 pm, Night 8 pm – 8 am. */
function pastDay(): any {
  return {
    shift: null,
    window: { kind: 'day', date: '2026-12-07', start: at('08:00'), end: at('08:00', '2026-12-08') },
    shifts: [
      { id: 1, code: 'A', name: 'Morning', start: at('08:00'), end: at('20:00') },
      { id: 2, code: 'B', name: 'Night', start: at('20:00'), end: at('08:00', '2026-12-08') }
    ],
    now: at('10:00', '2026-12-08'), live: false, upcoming: false,
    segments: [{ state: 'RUNNING', from: at('08:00'), to: at('20:00') }, { state: 'OFF', from: at('20:00'), to: at('08:00', '2026-12-08') }],
    breaks: [], breaks_configured: false, reasons: [], jobs: JOBS,
    totals: { elapsed: 86_400_000, RUNNING: 43_200_000, IDLE: 0, ALARM: 0, OFF: 43_200_000, breaks: 0,
              reasons: [], idle_without_reason: 0, parts: 187, parts_without_job: 7 }
  };
}

/** The machine page's shift, running now. */
function liveShift(): any {
  return {
    shift: { id: 1, code: 'A', name: 'Morning', start: at('08:00'), end: at('20:00') },
    now: at('12:00'), segments: [{ state: 'RUNNING', from: at('08:00'), to: at('12:00') }],
    breaks: [], breaks_configured: true, reasons: [],
    totals: { elapsed: 14_400_000, RUNNING: 14_400_000, IDLE: 0, ALARM: 0, OFF: 0, breaks: 0 }
  };
}

let fixture: ComponentFixture<ShiftTimelineComponent>;
let dash: { getTimeline: ReturnType<typeof vi.fn> }, charts: { getTimeline: ReturnType<typeof vi.fn> };

function make(inputs: { machineId: number; date?: string; shiftId?: number | null }, data: any) {
  dash = { getTimeline: vi.fn(() => of({ success: true, data })) };
  charts = { getTimeline: vi.fn(() => of({ success: true, data })) };
  TestBed.configureTestingModule({ imports: [ShiftTimelineComponent], providers: [
    provideRouter([]),
    { provide: DashboardService, useValue: dash },
    { provide: ChartsService, useValue: charts },
    { provide: AuthService, useValue: { hasPermission: () => true } }
  ] });
  fixture = TestBed.createComponent(ShiftTimelineComponent);
  fixture.componentRef.setInput('machineId', inputs.machineId);
  if (inputs.date !== undefined) fixture.componentRef.setInput('date', inputs.date);
  if (inputs.shiftId !== undefined) fixture.componentRef.setInput('shiftId', inputs.shiftId);
  fixture.detectChanges();
  vi.advanceTimersByTime(0);
  fixture.detectChanges();
}

const el = (): HTMLElement => fixture.nativeElement;
const text = () => el().textContent!.replace(/\s+/g, ' ');

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
});
afterEach(() => {
  fixture?.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (document as any).hidden;
});

test('the Charts page reads the day it names; the machine page the shift running now', () => {
  make({ machineId: 7, date: '2026-12-07', shiftId: 2 }, pastDay());
  expect(charts.getTimeline).toHaveBeenCalledWith(7, '2026-12-07', 2);
  expect(dash.getTimeline).not.toHaveBeenCalled();
  fixture.destroy();
  TestBed.resetTestingModule();

  make({ machineId: 7 }, liveShift());
  expect(dash.getTimeline).toHaveBeenCalledWith(7);
  expect(charts.getTimeline).not.toHaveBeenCalled();
});

test('a day that is over: its length, its shifts named over the bar, no "now" line, read once', () => {
  make({ machineId: 7, date: '2026-12-07', shiftId: null }, pastDay());
  expect(text()).toContain('Day Timeline · 7 Dec (8:00 am – 8:00 am, next day)');
  expect(text()).toContain('Length : 24h 0m 0s');
  expect(text()).toContain('Parts : 187');
  expect([...el().querySelectorAll('[data-testid="timeline-shifts"] .tl-shift')].map(s => s.textContent!.trim()))
    .toEqual(['Morning', 'Night']);
  expect(el().querySelector('.tl-now')).toBeNull();
  expect(el().querySelector('.tl-bar')!.getAttribute('aria-label')).toMatch(/^Day timeline, Running 12h 0m 0s/);

  // a finished day does not change: the minute's refresh asks nothing
  vi.advanceTimersByTime(5 * 60_000);
  expect(charts.getTimeline).toHaveBeenCalledTimes(1);
});

test('the jobs in turn: a block each on the bar, and what each made against its standard', () => {
  make({ machineId: 7, date: '2026-12-07', shiftId: null }, pastDay());
  const blocks = [...el().querySelectorAll<HTMLElement>('[data-testid="timeline-jobs-lane"] .tl-job')];
  expect(blocks.map(b => b.textContent!.trim())).toEqual(['Gear Housing', 'FL-300']);
  expect(blocks.map(b => b.className)).toEqual([expect.stringContaining('tl-job-a'), expect.stringContaining('tl-job-b')]);
  expect(parseFloat(blocks[1].style.left)).toBeCloseTo(20.83, 1);        // 1 pm on an 8 am – 8 am day

  const rows = [...el().querySelectorAll('[data-testid="timeline-jobs"] tbody tr')]
    .map(r => [...r.querySelectorAll('td')].map(c => c.textContent!.replace(/\s+/g, ' ').trim()));
  expect(rows).toEqual([
    ['Gear HousingPart GH-2207 · Op 108:00 am – 1:00 pm', '8:00 am – 1:00 pm5h 00m', '120', '104 s 9 s slower than standard', '95 s'],
    ['FL-3001:00 pm – 8:00 pm', '1:00 pm – 8:00 pm7h 00m', '60', '90 s', 'Not set'],
    ['No job setparts made with no job on the machine', '—', '7', '—', '—']
  ]);
  expect(el().querySelector('[data-testid="timeline-jobs"] .is-warn')!.textContent).toContain('9 s slower than standard');
});

test('hovering a job names it, its parts and its pace', () => {
  make({ machineId: 7, date: '2026-12-07', shiftId: null }, pastDay());
  const lane = el().querySelector<HTMLElement>('[data-testid="timeline-jobs-lane"]')!;
  lane.getBoundingClientRect = () => ({ left: 0, width: 960, top: 0, right: 960, bottom: 22, height: 22, x: 0, y: 0, toJSON() {} });
  lane.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, bubbles: true }));     // 10:30 am
  fixture.detectChanges();
  const tip = el().querySelector('.tl-tip')!.textContent!.replace(/\s+/g, ' ');
  expect(tip).toContain('5h 00m');
  expect(tip).toContain('Gear Housing');
  expect(tip).toContain('8:00 am – 1:00 pm');
  expect(tip).toContain('Part GH-2207 · Op 10');
  expect(tip).toContain('120 parts, 104 s a part (standard 95 s)');
});

test('a shift not started yet says when it starts and draws nothing; it is asked again until it starts', () => {
  const soon = { ...pastDay(), shift: { id: 1, code: 'A', name: 'Morning', start: at('08:00', '2026-12-09'), end: at('20:00', '2026-12-09') },
                 window: { kind: 'shift', date: '2026-12-09', start: at('08:00', '2026-12-09'), end: at('20:00', '2026-12-09') },
                 now: at('06:00', '2026-12-09'), upcoming: true, segments: [], jobs: [], totals: null };
  make({ machineId: 7, date: '2026-12-09', shiftId: 1 }, soon);
  expect(el().querySelector('[data-testid="timeline-upcoming"]')!.textContent!.replace(/\s+/g, ' ').trim())
    .toBe('Nothing to show yet: Morning starts at 8:00 am on 9 Dec.');
  expect(el().querySelector('.tl-bar')).toBeNull();
  vi.advanceTimersByTime(61_000);
  expect(charts.getTimeline).toHaveBeenCalledTimes(2);
});

test('the machine page\'s shift: elapsed so far, the "now" line, refreshed each minute', () => {
  make({ machineId: 7 }, liveShift());
  expect(text()).toContain('Shift Timeline · Morning (8:00 am – 8:00 pm)');
  expect(text()).toContain('Elapsed : 4h 0m 0s');
  expect(el().querySelector('.tl-now')).not.toBeNull();
  expect(el().querySelector('[data-testid="timeline-jobs"]')).toBeNull();     // an API before 8 Dec sends no jobs
  vi.advanceTimersByTime(61_000);
  expect(dash.getTimeline).toHaveBeenCalledTimes(2);
});

test('new filters on the Charts page draw the new day at once', () => {
  make({ machineId: 7, date: '2026-12-07', shiftId: null }, pastDay());
  fixture.componentRef.setInput('date', '2026-12-06');
  fixture.detectChanges();
  vi.advanceTimersByTime(0);
  expect(charts.getTimeline).toHaveBeenLastCalledWith(7, '2026-12-06', null);
  fixture.componentRef.setInput('machineId', 9);
  fixture.detectChanges();
  vi.advanceTimersByTime(0);
  expect(charts.getTimeline).toHaveBeenLastCalledWith(9, '2026-12-06', null);
});
