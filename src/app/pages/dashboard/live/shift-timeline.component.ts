import { Component, ChangeDetectionStrategy, ChangeDetectorRef, Input, OnChanges, OnDestroy, OnInit, ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { EMPTY, Observable, Subscription, catchError, of } from 'rxjs';
import { DashboardService } from '../dashboard.service';
import { ChartsService } from '../../charts/charts.service';
import { AuthService } from '../../../core/services/auth.service';
import { visibleRefresh } from '../../../shared/visible-refresh';
import { againstStandard, cycleText } from './cycle-time-panel.component';

type State = 'RUNNING' | 'IDLE' | 'ALARM' | 'OFF';
interface Seg { state: State; from: number; to: number; }
interface Brk { name: string; from: number; to: number; }
/** A downtime reason booked on the machine: from its controller, or entered by a person. */
interface Why { from: number; to: number; open: boolean; code: string | null; name: string | null;
                category: string | null; source: 'controller' | 'manual'; by: string | null; }
interface WhyTotal { code: string | null; name: string | null; category: string | null; ms: number; count: number; }
/** A job run on the machine (8 Dec 2026): the component, when, and what it made. */
interface Job { id: number; from: number; to: number; open: boolean; part_name: string | null; part_number: string | null;
                operation_number: string | null; standard_seconds: number | null; parts: number; run_ms: number;
                avg_cycle_seconds: number | null; }
interface Span { start: number; end: number; }
interface ShiftSpan extends Span { id: number; code: string; name: string; }

const POLL_MS = 60_000;
const COLOR: Record<State, string> = { RUNNING: '#22c55e', IDLE: '#f5a623', ALARM: '#e03131', OFF: '#94a3b8' };
/** Jobs one after another take turns of these two, so where one ends and the next begins shows. */
const JOB_TONES = ['tl-job-a', 'tl-job-b'];
const dayFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const WORD: Record<State, string> = { RUNNING: 'Running', IDLE: 'Idle', ALARM: 'Alarm', OFF: 'Off' };
const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

/*
 * The current shift as one bar: Running / Idle / Alarm / Off periods from
 * the machine's own samples, the shift's breaks hatched across it, and the
 * part of the shift still to come left blank. Hover (or tap) for a period's
 * length and times; with the keyboard, focus the bar and step through the
 * periods with the arrow keys — each one is read out.
 *
 * The colours are the machine list's: an Alarm period is the red card, Off
 * is the grey one.
 *
 * Under the bar, the downtime reasons booked this shift (7 Dec 2026: a reason
 * entered on the controller reached the banner and the Downtime page, never
 * this bar): each one named where it fits, in full on hover. Below, the time
 * on each reason and the idle time nobody gave a reason for.
 *
 * 8 Dec 2026, the user: "one machine runs 2 or 3 components in a day — show
 * the full flow". Between the bar and the reasons, the jobs that ran: one
 * block per component in turn, and under the totals a line for each — its
 * parts, and its running time per part against its standard.
 *
 * The same card on the Charts page (the user: "Shift Timeline — I need it on
 * the Charts page, same chart"): given a `date`, it draws that day's shift
 * (`shiftId`) or the whole production day, and refreshes only while that
 * stretch is still running.
 */
@Component({
  selector: 'app-shift-timeline',
  standalone: true,
  imports: [CommonModule, RouterModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    .tl-bar { position: relative; height: 36px; border-radius: 8px; overflow: hidden; outline: none;
              background: repeating-linear-gradient(135deg, rgba(148,163,184,.14) 0 6px, rgba(148,163,184,.26) 6px 12px); }
    .tl-bar:focus-visible { box-shadow: 0 0 0 3px #2b3a8f; }
    .tl-seg { position: absolute; top: 0; bottom: 0; }
    .tl-seg + .tl-seg { box-shadow: inset 1px 0 0 rgba(255,255,255,.55); }
    .tl-seg.is-focus { box-shadow: inset 0 0 0 2px #111827; z-index: 2; }
    .tl-break { position: absolute; top: 0; bottom: 0; z-index: 1; pointer-events: none;
                background: repeating-linear-gradient(135deg, rgba(255,255,255,.62) 0 4px, rgba(255,255,255,0) 4px 9px);
                border-left: 2px solid rgba(17,24,39,.55); border-right: 2px solid rgba(17,24,39,.55); }
    .tl-now { position: absolute; top: -4px; bottom: -4px; width: 2px; background: #111827; z-index: 3; pointer-events: none; }
    .tl-tip { position: absolute; bottom: calc(100% + 10px); transform: translateX(-50%); z-index: 5; pointer-events: none;
              white-space: nowrap; border-radius: 10px; padding: .45rem .7rem;
              background: #fff; color: #1f2430; border: 1px solid #d5d9e4; box-shadow: 0 6px 18px rgba(17,20,45,.16); }
    .tl-tip::after { content: ''; position: absolute; top: 100%; left: 50%; transform: translateX(-50%);
                     border: 7px solid transparent; border-top-color: #fff; }
    .tl-axis { position: relative; height: 18px; margin: 4px 20px 0px 20px; }
    .tl-tick { position: absolute; top: 0; transform: translateX(-50%); font-size: 11px; font-weight: 600;
               color: var(--mexa-ink-3, #5d6679); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .tl-tick::before { content: ''; position: absolute; left: 50%; top: -4px; width: 1px; height: 4px; background: currentColor; }
    .tl-swatch { width: .75rem; height: .75rem; border-radius: 3px; flex: none; }
    .tl-swatch-break { background: repeating-linear-gradient(135deg, #cbd5e1 0 3px, #fff 3px 6px); border: 1px solid #64748b; }
    :host-context(.dark) .tl-tip { background: #1d2230; color: #e8ebf2; border-color: #353c4d; }
    :host-context(.dark) .tl-tip::after { border-top-color: #1d2230; }
    :host-context(.dark) .tl-now { background: #e8ebf2; }
    :host-context(.dark) .tl-seg.is-focus { box-shadow: inset 0 0 0 2px #fff; }
    :host-context(.dark) .tl-bar:focus-visible { box-shadow: 0 0 0 3px #9fb3ff; }
    .tl-lane { position: relative; height: 22px; margin-top: 4px; border-radius: 6px; background: rgba(148,163,184,.12); }
    .tl-why { position: absolute; top: 0; bottom: 0; min-width: 3px; border-radius: 4px; container-type: inline-size;
              background: #2b3a8f; color: #fff; box-shadow: inset 0 0 0 1px rgba(255,255,255,.35); }
    .tl-why.is-none { background: repeating-linear-gradient(135deg, #94a3b8 0 4px, #cbd5e1 4px 8px); color: #1f2937; }
    .tl-why-label { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
                    padding: 0 6px; font-size: 11px; font-weight: 600; line-height: 22px; }
    @container (max-width: 44px) { .tl-why-label { display: none; } }
    .tl-swatch-why { background: #2b3a8f; }
    .tl-gap { color: #92400e; }
    :host-context(.dark) .tl-why, :host-context(.dark) .tl-swatch-why { background: #8ea0ff; color: #0f1530; }
    :host-context(.dark) .tl-gap { color: #f7c667; }
    .tl-job { position: absolute; top: 0; bottom: 0; min-width: 3px; border-radius: 4px; border-left: 3px solid; container-type: inline-size; }
    .tl-job-a { background: #ccfbf1; color: #134e4a; border-color: #0d9488; }
    .tl-job-b { background: #ede9fe; color: #4c1d95; border-color: #7c3aed; }
    :host-context(.dark) .tl-job-a { background: #134e4a; color: #ccfbf1; border-color: #2dd4bf; }
    :host-context(.dark) .tl-job-b { background: #3b1d77; color: #ede9fe; border-color: #a78bfa; }
    .tl-swatch-job { background: linear-gradient(90deg, #0d9488 50%, #7c3aed 50%); }
    .tl-shifts { position: relative; height: 18px; margin-bottom: 3px; }
    .tl-shift { position: absolute; top: 0; bottom: 0; padding-left: 5px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
                font-size: 11px; font-weight: 700; line-height: 18px; color: var(--mexa-ink-3, #5d6679); border-left: 2px solid rgba(100,116,139,.55); }
    .tl-swatch-tone { border-left: 3px solid; }
    .tl-jobs { margin-top: 1rem; }
    .tl-jobs td { padding-top: 6px; padding-bottom: 6px; }
    .tl-jobs .sub { display: block; font-size: .72rem; font-weight: 500; color: var(--mexa-ink-3, #5d6679); }
    /* on a phone the Time column gives way (.col-md) and the job's time moves under its name */
    .tl-jobs .sub.on-phone { display: none; }
    @media (max-width: 767.98px) { .tl-jobs .sub.on-phone { display: block; } }
    :host-context(.dark) .tl-shift, :host-context(.dark) .tl-jobs .sub { color: #c7cbd6; }
  `],
  template: `
  <section class="bg-white bg-inner rounded-xl p-4 shadow-xl mt-2 shift_timeline" aria-labelledby="tlTitle">
    <h3 *ngIf="!data" id="tlTitle" class="text-base font-semibold mb-3">{{ isDay ? 'Day Timeline' : 'Shift Timeline' }}</h3>
    <div *ngIf="loading && !data" class="h-9 rounded-lg bg-gray-100 dark:bg-gray-800 animate-pulse" role="status" aria-busy="true" aria-label="Loading the shift timeline"></div>
    <p *ngIf="error && !data" class="text-sm text-red-700 dark:text-red-400" role="alert">{{ error }}</p>
    <p *ngIf="unreadable && !data && !error" class="text-sm text-gray-600 dark:text-gray-400">
      No timeline to show for this machine{{ date ? ' on this day' : ' now' }}.</p>

    <ng-container *ngIf="data as d">
    <div class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 mb-1">
      <h3 id="tlTitle" class="text-base font-semibold">
        {{ isDay ? 'Day Timeline' : 'Shift Timeline' }}<span *ngIf="span" class="font-normal text-gray-600 dark:text-gray-400">
          · {{ spanHead }} <span class="whitespace-nowrap">{{ spanRange }}</span></span>
      </h3>

      <p *ngIf="d.totals" class="text-xs text-gray-700 dark:text-gray-300">
        {{ isLive ? 'Elapsed' : 'Length' }} : <strong>{{ dur(d.totals.elapsed) }}</strong>
        <span class="mx-2 text-gray-300 dark:text-gray-600" aria-hidden="true">|</span>
        Break : <strong>{{ d.breaks.length ? dur(d.totals.breaks) : 'none set' }}</strong>
        <ng-container *ngIf="d.totals.parts !== undefined && d.totals.parts !== null">
          <span class="mx-2 text-gray-300 dark:text-gray-600" aria-hidden="true">|</span>
          Parts : <strong>{{ d.totals.parts }}</strong>
        </ng-container>
      </p>
    </div>

    <div *ngIf="loading && !data" class="h-9 rounded-lg bg-gray-100 dark:bg-gray-800 animate-pulse" role="status" aria-busy="true" aria-label="Loading the shift timeline"></div>
    <p *ngIf="error" class="text-sm text-red-700 dark:text-red-400" role="alert">{{ error }}</p>
    <p *ngIf="!span" class="text-sm text-gray-600 dark:text-gray-400">No shift is running now.</p>
    <p *ngIf="span && d.upcoming" class="text-sm text-gray-600 dark:text-gray-400" data-testid="timeline-upcoming">
      Nothing to show yet: {{ isDay ? 'the first shift' : (d.shift?.name || 'this shift') }} starts at {{ t(span.start) }} on {{ day(span.start) }}.</p>

    <ng-container *ngIf="span && !d.upcoming">
      <div class="relative p-1">
        <!-- the day's shifts, named over their part of the bar -->
        <div *ngIf="isDay && (d.shifts?.length || 0) > 1" class="tl-shifts" aria-hidden="true" data-testid="timeline-shifts">
          <span *ngFor="let s of d.shifts" class="tl-shift" [style.left.%]="pct(s.start)" [style.width.%]="pct(s.end) - pct(s.start)">{{ s.name || s.code }}</span>
        </div>
        <div #bar class="tl-bar" tabindex="0" role="group" aria-roledescription="timeline"
             [attr.aria-label]="(isDay ? 'Day timeline, ' : 'Shift timeline, ') + summary + '. Use the left and right arrow keys to step through the periods.'"
             (mousemove)="onPointer($event)" (click)="onPointer($event)" (mouseleave)="clearHover()"
             (keydown)="onKey($event)" (blur)="clearHover()">
          <div *ngFor="let s of d.segments; let i = index; trackBy: bySeg" class="tl-seg"
               [class.is-focus]="i === focusIdx"
               [style.left.%]="pct(s.from)" [style.width.%]="pct(s.to) - pct(s.from)" [style.background]="color(s.state)"></div>
          <div *ngFor="let b of d.breaks" class="tl-break"
               [style.left.%]="pct(b.from)" [style.width.%]="pct(b.to) - pct(b.from)"></div>
          <div *ngIf="isLive && nowPct < 100" class="tl-now" [style.left.%]="nowPct"></div>
        </div>

        <!-- the jobs that ran, one block per component in turn; each listed in full under the totals -->
        <div *ngIf="d.jobs?.length" #jobLane class="tl-lane" aria-hidden="true" data-testid="timeline-jobs-lane"
             (mousemove)="onJobLane($event)" (click)="onJobLane($event)" (mouseleave)="clearHover()">
          <div *ngFor="let j of d.jobs; let i = index; trackBy: byJob" class="tl-job" [ngClass]="jobTone(i)"
               [style.left.%]="pct(j.from)" [style.width.%]="pct(j.to) - pct(j.from)">
            <span class="tl-why-label">{{ jobName(j) }}</span>
          </div>
        </div>

        <!-- the downtime reasons booked this shift, on the same scale; read out in the summary below -->
        <div *ngIf="d.reasons?.length" #lane class="tl-lane" aria-hidden="true" data-testid="timeline-reasons"
             (mousemove)="onLane($event)" (click)="onLane($event)" (mouseleave)="clearHover()">
          <div *ngFor="let r of d.reasons; trackBy: byWhy" class="tl-why" [class.is-none]="!r.name"
               [style.left.%]="pct(r.from)" [style.width.%]="pct(r.to) - pct(r.from)">
            <span class="tl-why-label">{{ r.name || 'No reason' }}</span>
          </div>
        </div>

        <div *ngIf="tip" class="tl-tip" [style.left.px]="tip.x" aria-hidden="true">
          <div class="flex items-center gap-2">
            <strong class="text-lg leading-none">{{ tip.len }}</strong>
            <span class="text-sm font-semibold">{{ tip.title }}</span>
          </div>
          <div class="text-xs text-gray-600 dark:text-gray-300 mt-0.5">{{ tip.when }}</div>
          <div *ngIf="tip.why" class="text-xs font-semibold mt-0.5">{{ tip.why }}</div>
          <div *ngIf="tip.note" class="text-xs font-semibold mt-0.5">{{ tip.note }}</div>
        </div>
      </div>

      <div class="tl-axis" aria-hidden="true">
        <span *ngFor="let k of axis" class="tl-tick" [ngClass]="{ 'max-md:hidden': !k.always }" [style.left.%]="k.pct">{{ k.label }}</span>
      </div>

      <!-- spoken when the keyboard steps to a period -->
      <p class="sr-only" aria-live="polite">{{ spoken }}</p>
    <div class="text-center flex flex-wrap gap-x-8 gap-y-2 pt-4 justify-center items-center mt-4">
      <div class="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 mt-0 text-sm text-gray-700 dark:text-gray-300">
        <span *ngFor="let s of states" class="inline-flex items-center gap-1.5">
          <i class="tl-swatch" [style.background]="color(s)" aria-hidden="true"></i>
          {{ word(s) }} <strong class="tabular-nums">{{ dur(d.totals[s]) }}</strong>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <i class="tl-swatch tl-swatch-break" aria-hidden="true"></i> Break
        </span>
        <span *ngIf="d.jobs?.length" class="inline-flex items-center gap-1.5">
          <i class="tl-swatch tl-swatch-job" aria-hidden="true"></i> Job
        </span>
        <span *ngIf="d.reasons?.length" class="inline-flex items-center gap-1.5">
          <i class="tl-swatch tl-swatch-why" aria-hidden="true"></i> Downtime reason
        </span>
      </div>

      <p *ngIf="d.breaks.length" class="text-xs text-center text-gray-600 dark:text-gray-400">
        Breaks:
        <span *ngFor="let b of d.breaks; let last = last">{{ b.name }} {{ t(b.from) }}–{{ t(b.to) }}{{ last ? '' : ' · ' }}</span>
      </p>
      <p *ngIf="!d.breaks.length" class="text-xs text-center text-gray-600 dark:text-gray-400">
        <ng-container *ngIf="d.breaks_configured; else notSetUp">
          No break times entered for {{ d.shift ? (d.shift.name || d.shift.code) : 'these shifts' }}<ng-container *ngIf="canEditShifts"> —
            <a routerLink="/shifts" class="underline font-semibold">add them under Shifts</a></ng-container>.
        </ng-container>
        <ng-template #notSetUp>Break times will show here once they are set up.</ng-template>
      </p>

      <!-- why it stopped: the time on each reason, and the idle time nobody gave one for -->
      <p *ngIf="reasonTotals && (reasonTotals.length || idleNoReason >= 60000)"
         class="basis-full text-xs text-center text-gray-700 dark:text-gray-300" data-testid="timeline-reason-summary">
        <ng-container *ngIf="reasonTotals.length; else noReasons">
          Reasons:
          <span *ngFor="let r of reasonTotals; let last = last"><strong>{{ r.name || r.code }}</strong>
            {{ short(r.ms) }}<ng-container *ngIf="r.count > 1"> ({{ r.count }} stops)</ng-container>{{ last ? '' : ' · ' }}</span>
        </ng-container>
        <ng-template #noReasons>No downtime reason entered this {{ isDay ? 'day' : 'shift' }}</ng-template>
        <ng-container *ngIf="idleNoReason >= 60000">
          <span class="mx-2 text-gray-300 dark:text-gray-600" aria-hidden="true">|</span>
          <span class="tl-gap font-semibold">Idle with no reason: {{ short(idleNoReason) }}</span>
          <ng-container *ngIf="canRecordReasons"> —
            <a routerLink="/downtime" class="underline font-semibold">Record reasons</a></ng-container>
        </ng-container>
      </p>
      </div>

      <!-- the jobs in turn: what each made, and its running time per part against its standard -->
      <div *ngIf="d.jobs?.length" class="tl-jobs mexa-tablewrap" tabindex="0" role="region"
           aria-label="Jobs — scroll sideways to see every column" data-testid="timeline-jobs">
        <table class="mexa-table" style="min-width:0">
          <caption class="sr-only">Jobs this {{ isDay ? 'day' : 'shift' }}, in the order they ran</caption>
          <thead><tr>
            <th scope="col">Job</th>
            <th scope="col" class="col-md">Time</th>
            <th scope="col" class="qty">Parts</th>
            <th scope="col" class="qty">Avg cycle</th>
            <th scope="col" class="qty col-md">Standard</th>
          </tr></thead>
          <tbody>
            <tr *ngFor="let j of d.jobs; let i = index; trackBy: byJob">
              <td class="strong"><span class="inline-flex items-center gap-1.5"><i class="tl-swatch tl-swatch-tone" [ngClass]="jobTone(i)" aria-hidden="true"></i>{{ jobName(j) }}</span>
                <span *ngIf="jobMeta(j)" class="sub">{{ jobMeta(j) }}</span>
                <span class="sub on-phone">{{ jobWhen(j) }}</span></td>
              <td class="col-md">{{ jobWhen(j) }}<span class="sub">{{ short(j.to - j.from) }}</span></td>
              <td class="num qty">{{ j.parts }}</td>
              <td class="num qty">{{ cycle(j.avg_cycle_seconds) }}
                <span *ngIf="pace(j) as p" class="sub" [class.is-warn]="p.tone === 'warn'">{{ p.text }}</span></td>
              <td class="num qty col-md" [class.muted]="!j.standard_seconds">{{ j.standard_seconds ? cycle(j.standard_seconds) : 'Not set' }}</td>
            </tr>
            <tr *ngIf="d.totals?.parts_without_job">
              <td class="strong">No job set<span class="sub">parts made with no job on the machine</span></td>
              <td class="muted col-md">—</td>
              <td class="num qty">{{ d.totals.parts_without_job }}</td>
              <td class="muted qty">—</td>
              <td class="muted qty col-md">—</td>
            </tr>
          </tbody>
        </table>
      </div>
    </ng-container>
    </ng-container>
  </section>
  `
})
export class ShiftTimelineComponent implements OnInit, OnChanges, OnDestroy {
  @Input({ required: true }) machineId!: number;
  /** The Charts page: the plant date to draw (YYYY-MM-DD); none is the shift running now. */
  @Input() date: string | null = null;
  /** With a date: one shift of it; none is the whole production day. */
  @Input() shiftId: number | null = null;
  @ViewChild('bar') bar?: ElementRef<HTMLElement>;
  @ViewChild('lane') lane?: ElementRef<HTMLElement>;
  @ViewChild('jobLane') jobLane?: ElementRef<HTMLElement>;

  /** `reasons` and the reason totals come from the API since 7 Dec 2026, the jobs, `window`, `shifts`,
   *  `live` and `upcoming` since 8 Dec 2026; an older one sends none of them. */
  data: { shift: any; now: number; segments: Seg[]; breaks: Brk[]; breaks_configured: boolean; reasons?: Why[];
          jobs?: Job[]; window?: Span & { kind: 'shift' | 'day'; date: string }; shifts?: ShiftSpan[];
          live?: boolean; upcoming?: boolean; totals: any } | null = null;
  loading = true;
  error = '';
  /** The answer was not a timeline (an unexpected reply): said quietly, never drawn from. */
  unreadable = false;
  tip: { x: number; len: string; title: string; when: string; why: string; note: string } | null = null;
  focusIdx = -1;
  spoken = '';
  axis: { pct: number; label: string; always: boolean }[] = [];
  readonly states: State[] = ['RUNNING', 'IDLE', 'ALARM', 'OFF'];
  private sub?: Subscription;
  private started = false;

  constructor(private svc: DashboardService, private charts: ChartsService, private auth: AuthService,
              private cdr: ChangeDetectorRef) {}

  get canEditShifts(): boolean { return this.auth.hasPermission('page:shifts'); }
  /** Reasons are entered on the Downtime page. */
  get canRecordReasons(): boolean { return this.auth.hasPermission('page:downtime'); }

  ngOnInit(): void { this.started = true; this.load(); }
  /** The Charts page's filters changed: draw the new machine, day or shift. */
  ngOnChanges(): void { if (this.started) this.load(); }

  private load(): void {
    this.sub?.unsubscribe();
    this.data = null; this.error = ''; this.unreadable = false; this.tip = null; this.focusIdx = -1; this.axis = []; this.spoken = '';
    this.loading = Number.isSafeInteger(this.machineId) && this.machineId > 0;
    this.cdr.markForCheck();
    if (!this.loading) return;
    this.sub = visibleRefresh(() => {
      // a shift that is over does not change: it is read once, not every minute
      if (this.date && this.data && !this.data.live && !this.data.upcoming) return EMPTY;
      return this.request().pipe(catchError(err => {
        this.error = err?.error?.message || `Could not load the ${this.isDay ? 'day' : 'shift'} timeline.`;
        return of(null);
      }));
    }, POLL_MS).subscribe((res: any) => {
      this.loading = false;
      const d = res?.data;
      if (d && typeof d === 'object' && Array.isArray(d.segments)) {
        this.error = '';
        this.unreadable = false;
        this.data = { ...d, breaks: Array.isArray(d.breaks) ? d.breaks : [] };
        this.axis = this.buildAxis();
        if (this.focusIdx >= d.segments.length) this.focusIdx = -1;
      } else if (res && !this.data) {
        this.unreadable = true;
      }
      this.cdr.markForCheck();
    });
  }

  private request(): Observable<any> {
    return this.date ? this.charts.getTimeline(this.machineId, this.date, this.shiftId)
                     : this.svc.getTimeline(this.machineId);
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  /** The stretch the bar covers: the day or shift asked for, or the shift running now. */
  get span(): Span | null { return this.data?.window ?? this.data?.shift ?? null; }
  /** A whole day, not one shift (the Charts page with All Shifts). */
  get isDay(): boolean { return this.data?.window?.kind === 'day' || (!!this.date && !this.shiftId && !this.data); }
  /** Still running: the machine page always, the Charts page for today's shift until it ends. */
  get isLive(): boolean { return this.date ? !!this.data?.live : true; }

  /* ── geometry ── */
  pct(ms: number): number {
    const s = this.span!;
    return Math.min(100, Math.max(0, ((ms - s.start) / (s.end - s.start)) * 100));
  }
  get nowPct(): number { return this.span ? this.pct(this.data!.now) : 100; }

  /** A label each hour; on a phone every third, so they do not collide. */
  private buildAxis(): { pct: number; label: string; always: boolean }[] {
    if (!this.span || this.data?.upcoming) return [];
    const { start, end } = this.span;
    const out = [];
    const hours = Math.round((end - start) / 3_600_000);
    const step = hours > 12 ? 2 : 1;
    for (let h = 0; h <= hours; h += step) {
      const at = start + h * 3_600_000;
      out.push({ pct: this.pct(at), label: this.t(at).replace(':00', ''), always: h % (3 * step) === 0 });
    }
    return out;
  }

  /* ── hover / tap ── */
  onPointer(ev: MouseEvent): void {
    const el = this.bar?.nativeElement;
    if (!el || !this.span) return;
    const rect = el.getBoundingClientRect();
    const x = Math.min(Math.max(ev.clientX - rect.left, 0), rect.width);
    const s = this.span;
    const at = s.start + (x / rect.width) * (s.end - s.start);
    const i = this.segAt(at);
    this.showTip(i, at, x, rect.width);
  }

  /** Hover or tap on a job: the component, when, what it made and how fast. */
  onJobLane(ev: MouseEvent): void {
    const el = this.jobLane?.nativeElement;
    if (!el || !this.span) return;
    const rect = el.getBoundingClientRect();
    const x = Math.min(Math.max(ev.clientX - rect.left, 0), rect.width);
    const s = this.span;
    const at = s.start + (x / rect.width) * (s.end - s.start);
    const j = (this.data?.jobs || []).find(job => at >= job.from && at < job.to);
    if (!j) { this.tip = null; this.focusIdx = -1; this.cdr.markForCheck(); return; }
    const pace = j.avg_cycle_seconds !== null ? `, ${this.cycle(j.avg_cycle_seconds)} a part` : '';
    const std = j.standard_seconds ? ` (standard ${this.cycle(j.standard_seconds)})` : '';
    this.tip = { x: this.clampX(x, rect.width), len: this.short(j.to - j.from), title: this.jobName(j),
                 when: this.jobWhen(j), why: this.jobMeta(j),
                 note: `${j.parts} ${j.parts === 1 ? 'part' : 'parts'}${pace}${std}` };
    this.focusIdx = -1;
    this.cdr.markForCheck();
  }

  /** Hover or tap on the reasons under the bar: the reason, how long, who or what entered it. */
  onLane(ev: MouseEvent): void {
    const el = this.lane?.nativeElement;
    if (!el || !this.span) return;
    const rect = el.getBoundingClientRect();
    const x = Math.min(Math.max(ev.clientX - rect.left, 0), rect.width);
    const s = this.span;
    const at = s.start + (x / rect.width) * (s.end - s.start);
    const r = this.whyAt(at);
    if (!r) { this.tip = null; this.focusIdx = -1; this.cdr.markForCheck(); return; }
    this.tip = { x: this.clampX(x, rect.width), len: this.short(r.to - r.from), title: r.name || 'No reason given',
                 when: `${this.t(r.from)} – ${r.open ? 'now' : this.t(r.to)}`, why: this.whySource(r), note: '' };
    this.focusIdx = -1;
    this.cdr.markForCheck();
  }

  clearHover(): void { this.tip = null; this.focusIdx = -1; this.cdr.markForCheck(); }

  /* ── keyboard: step through the periods ── */
  onKey(ev: KeyboardEvent): void {
    const n = this.data?.segments.length ?? 0;
    if (!n) return;
    let i = this.focusIdx;
    if (ev.key === 'ArrowRight') i = Math.min(n - 1, i + 1);
    else if (ev.key === 'ArrowLeft') i = i < 0 ? n - 1 : Math.max(0, i - 1);
    else if (ev.key === 'Home') i = 0;
    else if (ev.key === 'End') i = n - 1;
    else if (ev.key === 'Escape') { this.clearHover(); return; }
    else return;
    ev.preventDefault();
    const seg = this.data!.segments[i];
    const width = this.bar?.nativeElement.getBoundingClientRect().width || 0;
    const mid = (seg.from + seg.to) / 2;
    this.showTip(i, mid, (this.pct(mid) / 100) * width, width, true);
  }

  private showTip(i: number, at: number, x: number, width: number, fromKeyboard = false): void {
    const d = this.data!;
    const brk = d.breaks.find(b => at >= b.from && at < b.to);
    if (i < 0) {
      // the part of the shift still to come
      if (!brk) { this.tip = null; this.focusIdx = -1; this.cdr.markForCheck(); return; }
      this.tip = { x: this.clampX(x, width), len: this.short(brk.to - brk.from), title: brk.name,
                   when: `${this.t(brk.from)} – ${this.t(brk.to)}`, why: '', note: 'Planned break' };
      this.focusIdx = -1;
    } else {
      const seg = d.segments[i];
      // a stopped period names its reason; a running one never borrows the one beside it
      const why = seg.state === 'RUNNING' ? null : this.whyAt(at);
      this.tip = { x: this.clampX(x, width), len: this.short(seg.to - seg.from), title: this.word(seg.state),
                   when: `${this.t(seg.from)} – ${this.t(seg.to)}`,
                   why: why ? `Reason: ${why.name || 'not given'}` : '',
                   note: brk ? `During ${brk.name} (${this.t(brk.from)} – ${this.t(brk.to)})` : '' };
      this.focusIdx = fromKeyboard ? i : -1;
      if (fromKeyboard) {
        const extra = [this.tip.why, this.tip.note].filter(Boolean).map(s => ` ${s}.`).join('');
        this.spoken = `${this.tip.title}, ${this.dur(seg.to - seg.from)}, ${this.tip.when}.${extra} Period ${i + 1} of ${d.segments.length}.`;
      }
    }
    this.cdr.markForCheck();
  }

  /** Keep the tooltip inside the card near the bar's ends. */
  private clampX(x: number, width: number): number { return Math.min(Math.max(x, 90), Math.max(90, width - 90)); }

  /** Binary search: the period containing a moment, or -1 (still to come). */
  private segAt(at: number): number {
    const segs = this.data!.segments;
    let lo = 0, hi = segs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (at < segs[mid].from) hi = mid - 1;
      else if (at >= segs[mid].to) lo = mid + 1;
      else return mid;
    }
    return -1;
  }

  /** The reason booked at a moment, the latest one if two overlap. */
  private whyAt(at: number): Why | null {
    const list = this.data?.reasons || [];
    for (let k = list.length - 1; k >= 0; k--) if (at >= list[k].from && at < list[k].to) return list[k];
    return null;
  }

  /** "Unplanned · from the machine, code 31" / "Quality · entered by Murugan S". */
  whySource(r: Why): string {
    const kind = r.category ? r.category.charAt(0) + r.category.slice(1).toLowerCase() : '';
    const from = r.source === 'controller' ? `from the machine${r.code ? ', code ' + r.code : ''}`
      : r.by ? `entered by ${r.by}` : 'entered on the Downtime page';
    const text = kind ? `${kind} · ${from}` : from.charAt(0).toUpperCase() + from.slice(1);
    return r.open ? `${text} · still stopped` : text;
  }

  /* ── words ── */
  color(s: State): string { return COLOR[s]; }
  word(s: State): string { return WORD[s]; }
  bySeg = (_: number, s: Seg) => s.from;
  byWhy = (_: number, r: Why) => `${r.from}|${r.name}`;
  byJob = (_: number, j: Job) => `${j.id}|${j.from}`;
  t(ms: number): string { return clock.format(new Date(ms)); }
  /** "24 Sep", in plant time. */
  day(ms: number): string { return dayFmt.format(new Date(ms)); }
  /** The stretch ends on the next calendar day (a night shift, or a day that starts at 8 am). */
  nextDay(s: Span): boolean { return this.day(s.start) !== this.day(s.end - 1); }
  cycle(seconds: number | null): string { return cycleText(seconds); }

  jobTone(i: number): string { return JOB_TONES[i % JOB_TONES.length]; }
  /** "8:00 am – 1:00 pm"; a job still on the machine runs to "now". */
  jobWhen(j: Job): string { return `${this.t(j.from)} – ${j.open && this.isLive ? 'now' : this.t(j.to)}`; }
  jobName(j: Job): string { return j.part_name || j.part_number || 'Unnamed part'; }
  /** "Part GH-2207 · Op 10", what the name leaves out. */
  jobMeta(j: Job): string {
    return [j.part_name && j.part_number ? `Part ${j.part_number}` : '', j.operation_number ? `Op ${j.operation_number}` : '']
      .filter(Boolean).join(' · ');
  }
  /** Running time per part against the job's standard, in the Cycle Time card's words. */
  pace(j: Job): { text: string; tone: string } | null {
    return againstStandard(j.avg_cycle_seconds ?? null, j.standard_seconds ?? null);
  }

  /** "Morning, 24 Sep": the shift and, on the Charts page, the day. */
  get spanHead(): string {
    const sp = this.span;
    if (!sp) return '';
    const name = this.data?.shift ? (this.data.shift.name || this.data.shift.code) : '';
    return [name, this.date ? this.day(sp.start) : ''].filter(Boolean).join(', ');
  }
  /** "(8:00 am – 8:00 pm)"; a stretch past midnight says so. */
  get spanRange(): string {
    const sp = this.span;
    return sp ? `(${this.t(sp.start)} – ${this.t(sp.end)}${this.nextDay(sp) ? ', next day' : ''})` : '';
  }

  /** "7h 15m 20s", as the totals read. */
  dur(ms: number): string {
    const n = Math.max(0, Math.round((ms || 0) / 1000));
    const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
    return h ? `${h}h ${m}m ${s}s` : m ? `${m}m ${s}s` : `${s}s`;
  }
  /** "15m" / "1h 05m" for the tooltip's headline. */
  short(ms: number): string {
    const m = Math.max(0, Math.round(ms / 60000));
    if (m < 1) return `${Math.max(1, Math.round(ms / 1000))}s`;
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }

  /** Time on each reason, longest first; null from an API that does not send it. */
  get reasonTotals(): WhyTotal[] | null {
    const r = this.data?.totals?.reasons;
    return Array.isArray(r) ? r : null;
  }
  /** Idle time outside every reason and break (ms); 0 from an API that does not send it. */
  get idleNoReason(): number { return Number(this.data?.totals?.idle_without_reason) || 0; }

  get summary(): string {
    const tt = this.data?.totals;
    if (!tt) return '';
    return this.states.map(s => `${this.word(s)} ${this.dur(tt[s])}`).join(', ');
  }
}
