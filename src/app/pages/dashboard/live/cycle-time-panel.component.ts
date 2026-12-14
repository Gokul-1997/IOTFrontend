import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { NgApexchartsModule } from 'ng-apexcharts';
import { BehaviorSubject, Subject, catchError, filter, of, switchMap, takeUntil } from 'rxjs';
import { DashboardService } from '../dashboard.service';
import { AuthService } from '../../../core/services/auth.service';
import { visibleRefresh } from '../../../shared/visible-refresh';

const HOUR = 3_600_000;
const n0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const hourLabel = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: true, timeZone: 'Asia/Kolkata' });

/** One hour of the chart: parts made, the running time per part in the chart's unit, and the
 *  standard of the job that ran in the hour (8 Dec 2026), with its part. */
export interface CycleHour { at: number; label: string; parts: number | null; cycle: number | null; seconds: number | null;
                             std: number | null; stdCycle: number | null; part: string; }
export interface CycleView {
  unit: 'Sec' | 'Min';
  hours: CycleHour[];
  /** parts made on the day; null when the API sent no counts */
  parts: number | null;
  hoursWithParts: number;
  /** the day's running time ÷ its parts, in seconds */
  avgSeconds: number | null;
  latest: { label: string; parts: number; seconds: number } | null;
  /** the standard of the job on the machine now */
  standard: { seconds: number; part: string } | null;
  /** the different standards the day's hours with parts ran to, lowest first — two or more when it changed jobs */
  standards: number[];
  /** the average and the standard over the hours that have both, the standard weighted by each hour's parts */
  measured: { avg: number; std: number } | null;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v));

/** "95 s", "95.4 s", "12.5 min" — one way of writing a cycle time everywhere on the panel. */
export function cycleText(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--';
  if (seconds >= 600) return `${Math.round(seconds / 6) / 10} min`;
  return `${seconds >= 100 ? Math.round(seconds) : Math.round(seconds * 10) / 10} s`;
}

/**
 * The hours of the day as the chart draws them: every hour from the first
 * to the last the machine reported (a gap is an hour with no parts, not a
 * line straight across it), the parts in each, and the cycle time —
 * running time ÷ parts — in seconds, or minutes when any hour is over ten.
 * The day's average is its total running time ÷ its total parts: a part
 * that took longer than an hour is counted once, in full.
 */
export function cycleView(points: any[], standard?: any): CycleView {
  const rows = (Array.isArray(points) ? points : [])
    .filter(p => Number.isFinite(Date.parse(p?.hour_start)))
    .map(p => ({ at: Date.parse(p.hour_start), parts: num(p.produced), run: num(p.run_seconds), cycle: num(p.cycle_seconds),
                 std: num(p.standard_seconds) || null, part: partName(p) }))
    .sort((a, b) => a.at - b.at);

  const byHour = new Map(rows.map(r => [r.at, r]));
  const hours: { at: number; parts: number | null; seconds: number | null; std: number | null; part: string }[] = [];
  if (rows.length) {
    for (let at = rows[0].at; at <= rows[rows.length - 1].at && hours.length < 48; at += HOUR) {
      const r = byHour.get(at);
      hours.push({ at, parts: r ? r.parts : 0, seconds: r ? r.cycle : null, std: r ? r.std : null, part: r ? r.part : '' });
    }
  }
  const unit = hours.some(h => h.seconds !== null && h.seconds > 600) ? 'Min' : 'Sec';
  const inUnit = (s: number | null) => (s === null ? null : Math.round((unit === 'Min' ? s / 60 : s) * 10) / 10);

  // each hour against its own job's standard: the hours that have parts, running time and a standard
  const both = rows.filter(r => (r.parts ?? 0) > 0 && r.run !== null && r.std !== null);
  const bothParts = both.reduce((n, r) => n + r.parts!, 0);
  const measured = bothParts > 0 ? {
    avg: Math.round(both.reduce((n, r) => n + r.run!, 0) / bothParts * 10) / 10,
    std: Math.round(both.reduce((n, r) => n + r.parts! * r.std!, 0) / bothParts * 10) / 10
  } : null;
  const standards = [...new Set(rows.filter(r => (r.parts ?? 0) > 0 && r.std !== null).map(r => r.std!))].sort((a, b) => a - b);

  const counted = rows.filter(r => r.parts !== null);
  const parts = counted.length ? counted.reduce((n, r) => n + r.parts!, 0) : null;
  // only hours whose running time is known, so a missing hour cannot shorten the average
  const timed = rows.filter(r => r.parts !== null && r.run !== null);
  const timedParts = timed.reduce((n, r) => n + r.parts!, 0);
  const avgSeconds = timedParts > 0 ? Math.round(timed.reduce((n, r) => n + r.run!, 0) / timedParts * 10) / 10 : null;

  const last = [...hours].reverse().find(h => h.seconds !== null && (h.parts ?? 0) > 0);
  const stdSeconds = num(standard?.seconds);

  return {
    unit,
    hours: hours.map(h => ({ at: h.at, label: hourLabel.format(new Date(h.at)), parts: h.parts, cycle: inUnit(h.seconds), seconds: h.seconds,
                             std: h.std, stdCycle: inUnit(h.std), part: h.part })),
    parts,
    hoursWithParts: hours.filter(h => (h.parts ?? 0) > 0).length,
    avgSeconds,
    latest: last ? { label: hourLabel.format(new Date(last.at)), parts: last.parts ?? 0, seconds: last.seconds! } : null,
    standard: stdSeconds && stdSeconds > 0 ? { seconds: stdSeconds, part: partName(standard) } : null,
    standards,
    measured
  };
}

/** "Gear Housing · GH-2207" — a job's part as the panel names it. */
function partName(p: any): string {
  return [p?.part_name, p?.part_number].filter(v => typeof v === 'string' && v.trim()).map((v: string) => v.trim()).join(' · ');
}

/** A cycle time as cycleText rounds it, in seconds — so a difference agrees with the figures beside it. */
const shown = (s: number) => (s >= 600 ? Math.round(s / 6) * 6 : s >= 100 ? Math.round(s) : Math.round(s * 10) / 10);

/** "3 s slower than standard" / "2 s faster" / "on standard" (within 2 %). */
export function againstStandard(avg: number | null, std: number | null): { text: string; tone: 'good' | 'warn' | '' } | null {
  if (avg === null || std === null || !(std > 0)) return null;
  const diff = Math.round((shown(avg) - shown(std)) * 10) / 10;
  if (Math.abs(diff) <= std * 0.02) return { text: 'On standard', tone: 'good' };
  return diff > 0 ? { text: `${cycleText(diff)} slower than standard`, tone: 'warn' }
                  : { text: `${cycleText(-diff)} faster than standard`, tone: 'good' };
}

/** A round top for an axis: 37 → 40, 182 → 200. */
function niceTop(v: number): number {
  if (!(v > 0)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => v / s <= 5) ?? 10 * mag;
  return Math.ceil(v / step) * step;
}

/*
 * The machine page's Cycle Time card (7 Dec 2026, the user: "not clear …
 * part count need show … best one"). Today's figures first — parts made,
 * the average cycle against the part's standard, the latest hour — then one
 * chart: the parts made in each hour as bars, counted on top, and the
 * hour's cycle time as a line, with the standard cycle time as a dashed line
 * to measure it against.
 *
 * 8 Dec 2026: always today — the date picker is gone (older days are on the
 * Charts page and in Reports). A machine that ran two or three components
 * today is measured hour by hour against each job's own standard: the dashed
 * line steps when the job changed.
 */
@Component({
  selector: 'app-cycle-time-panel', standalone: true,
  imports: [CommonModule, RouterModule, NgApexchartsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: block; min-width: 0; }
    apx-chart { display: block; min-width: 0; }
    .ct-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: .5rem .75rem; }
    .ct-sub { margin: .15rem 0 0; font-size: var(--fs-small, .75rem); color: var(--mexa-ink-3); }
    /* two by two on a phone (a lone last tile takes the row), one row from 900px */
    .ct-stats { display: grid; gap: .6rem; grid-template-columns: repeat(2, minmax(0, 1fr)); margin: .85rem 0 .5rem; }
    .ct-stats > .ct-stat:last-child:nth-child(odd) { grid-column: 1 / -1; }
    @media (min-width: 900px) {
      .ct-stats { grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }
      .ct-stats > .ct-stat:last-child:nth-child(odd) { grid-column: auto; }
    }
    .ct-stat { border-radius: 10px; padding: .55rem .75rem; min-width: 0; }
    .ct-stat dt { margin: 0; font-size: var(--fs-small, .75rem); font-weight: 600; color: #353f54; }
    .ct-stat dd { margin: .1rem 0 0; font-size: 1.3rem; font-weight: 700; line-height: 1.2; color: #1f2430; font-variant-numeric: tabular-nums; }
    .ct-stat dd small { font-size: .78rem; font-weight: 600; margin-left: .25rem; color: #3b4357; }
    .ct-stat p { margin: .15rem 0 0; font-size: var(--fs-small, .75rem); color: #353f54; overflow-wrap: anywhere; }
    .ct-stat p a { font-weight: 600; text-decoration: underline; color: inherit; }
    .ct-parts { background: #c5ccff; } .ct-avg { background: #bceaff; } .ct-std { background: #caefeb; } .ct-last { background: #e9c6ff; }
    .ct-warn { color: #92400e !important; font-weight: 600; } .ct-good { color: #166534 !important; font-weight: 600; }
    :host-context(.dark) .ct-parts { background: #2c3366; } :host-context(.dark) .ct-avg { background: #173b4c; }
    :host-context(.dark) .ct-std { background: #183d3a; } :host-context(.dark) .ct-last { background: #39244f; }
    :host-context(.dark) .ct-stat dt, :host-context(.dark) .ct-stat p, :host-context(.dark) .ct-stat dd small { color: #d5dbe8; }
    :host-context(.dark) .ct-stat dd { color: #f8fafc; }
    :host-context(.dark) .ct-warn { color: #fcd38d !important; } :host-context(.dark) .ct-good { color: #86efac !important; }
  `],
  template: `
    <section class="mexa-lift rounded-xl p-4 mt-2" aria-labelledby="cycleTimeTitle">
      <div class="ct-head">
        <div>
          <h2 id="cycleTimeTitle" class="mexa-card-title mexa-card-title-left">Cycle Time</h2>
          <p class="ct-sub">Parts made each hour today, and how long each part took</p>
        </div>
      </div>

      <p *ngIf="error" class="mexa-note mexa-note-bad" role="alert">{{ error }}</p>
      <p *ngIf="loading && !view" class="mexa-empty" role="status">Loading cycle times…</p>

      <ng-container *ngIf="view as v">
        <dl class="ct-stats" data-testid="cycle-stats">
          <div class="ct-stat ct-parts">
            <dt>Parts made</dt>
            <dd>{{ v.parts === null ? '--' : fmt(v.parts) }}<small *ngIf="v.parts !== null">{{ v.parts === 1 ? 'part' : 'parts' }}</small></dd>
            <p>{{ v.hoursWithParts ? 'in ' + v.hoursWithParts + (v.hoursWithParts === 1 ? ' hour' : ' hours') + ' with output' : 'No parts yet today' }}</p>
          </div>
          <div class="ct-stat ct-avg">
            <dt>Average cycle</dt>
            <dd>{{ cycleText(v.avgSeconds) }}</dd>
            <p *ngIf="compare as c; else avgBasis" [class.ct-warn]="c.tone === 'warn'" [class.ct-good]="c.tone === 'good'">{{ c.text }}</p>
            <ng-template #avgBasis><p>Running time ÷ parts, all day</p></ng-template>
          </div>
          <div class="ct-stat ct-std" data-testid="cycle-standard">
            <dt>Standard cycle</dt>
            <ng-container *ngIf="v.standards.length > 1; else oneStandard">
              <dd>{{ cycleText(v.standards[0]) }} – {{ cycleText(v.standards[v.standards.length - 1]) }}</dd>
              <p>{{ jobsToday }} jobs today — each hour against its own job's</p>
            </ng-container>
            <ng-template #oneStandard>
              <dd>{{ v.standard ? cycleText(v.standard.seconds) : v.standards.length ? cycleText(v.standards[0]) : 'Not set' }}</dd>
              <p *ngIf="v.standard">{{ v.standard.part || 'The job on the machine now' }}</p>
              <p *ngIf="!v.standard && v.standards.length">{{ earlierPart || 'The job that ran earlier today' }}</p>
              <p *ngIf="!v.standard && !v.standards.length">No job with a cycle time on the machine<ng-container *ngIf="canEditParts"> —
                <a routerLink="/component">set it under Components</a></ng-container></p>
            </ng-template>
          </div>
          <div class="ct-stat ct-last">
            <dt>Latest hour</dt>
            <dd>{{ v.latest ? cycleText(v.latest.seconds) : '--' }}</dd>
            <p>{{ v.latest ? fmt(v.latest.parts) + (v.latest.parts === 1 ? ' part' : ' parts') + ' at ' + v.latest.label : 'No cycle time yet' }}</p>
          </div>
        </dl>

        <div *ngIf="chart as c" role="img" [attr.aria-label]="chartLabel">
          <apx-chart [series]="c.series" [chart]="c.chart" [colors]="c.colors" [stroke]="c.stroke" [markers]="c.markers"
            [plotOptions]="c.plotOptions" [dataLabels]="c.dataLabels" [xaxis]="c.xaxis" [yaxis]="c.yaxis"
            [annotations]="c.annotations" [legend]="c.legend" [grid]="c.grid" [tooltip]="c.tooltip" [responsive]="c.responsive"></apx-chart>
        </div>
        <p *ngIf="!chart && !error" class="mexa-empty">No parts produced yet today, so there is no cycle time to show.</p>
      </ng-container>

      <p class="mexa-card-hint">Bars: parts made in the hour. Line: the hour's running time ÷ its parts{{ standardHint }}. An hour without parts has no cycle time.</p>
    </section>`
})
export class CycleTimePanelComponent implements OnInit, OnChanges, OnDestroy {
  @Input() machineId!: number;
  view: CycleView | null = null;
  chart: any = null;
  /** the jobs run on the machine today, from an API since 8 Dec 2026 */
  jobsToday = 0;
  loading = true; error = '';
  readonly cycleText = cycleText;
  private sig = '';
  private selection = new BehaviorSubject<number | null>(null);
  private destroy = new Subject<void>();

  constructor(private svc: DashboardService, private cdr: ChangeDetectorRef, private auth: AuthService) {}

  /** Today in plant time, worked out on every refresh so a page left open rolls over at midnight. */
  private static today(): string { return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); }
  get canEditParts(): boolean { return this.auth.hasPermission('page:component'); }
  /** Each hour against its own job's standard; the job on now when the hours carry none (an older API). */
  get compare() {
    const v = this.view;
    if (!v) return null;
    return v.measured ? againstStandard(v.measured.avg, v.measured.std) : againstStandard(v.avgSeconds, v.standard?.seconds ?? null);
  }
  /** The part of the one job that ran today, when it is no longer on the machine. */
  get earlierPart(): string { return this.view?.hours.find(h => h.std !== null && h.part)?.part ?? ''; }
  get standardHint(): string {
    const v = this.view;
    if (!v) return '';
    if (v.standards.length > 1) return '; dashed: the standard cycle time of the job that ran in each hour';
    return v.standard || v.standards.length ? '; dashed: the standard cycle time' : '';
  }
  fmt(v: number): string { return n0.format(v); }

  get chartLabel(): string {
    const v = this.view;
    if (!v) return '';
    const hrs = v.hours.filter(h => (h.parts ?? 0) > 0)
      .map(h => `${h.label}: ${h.parts} ${h.parts === 1 ? 'part' : 'parts'}, ${cycleText(h.seconds)} per part`);
    return `Parts and cycle time by hour. ${hrs.join('; ')}.`;
  }

  ngOnChanges(): void { this.reload(); }
  ngOnInit(): void {
    this.selection.pipe(filter((value): value is number => value !== null),
      switchMap(machineId => visibleRefresh(() => this.svc.getCycleTime(machineId, CycleTimePanelComponent.today()).pipe(
        catchError(() => of(null))), 30_000)), takeUntil(this.destroy)).subscribe(response => {
      this.loading = false;
      if (response?.status !== 'success') {
        // keep what is on screen; say the refresh failed
        this.error = 'Unable to load cycle times.';
        this.cdr.markForCheck();
        return;
      }
      this.error = '';
      this.apply(response.data?.points || [], response.data?.standard ?? null, response.data?.jobs);
      this.cdr.markForCheck();
    });
    if (!this.selection.value) this.reload();
  }

  /** New figures rebuild the whole chart; the same figures keep the one drawn (ApexCharts adds a tooltip node on every series-only update). */
  private apply(points: any[], standard: any, jobs: unknown): void {
    const dark = document.documentElement.classList.contains('dark');
    const sig = JSON.stringify([points, standard, jobs, dark]);
    if (sig === this.sig) return;
    this.sig = sig;
    this.jobsToday = Array.isArray(jobs) ? jobs.length : 0;
    this.view = cycleView(points, standard);
    this.chart = this.view.hours.some(h => h.cycle !== null || (h.parts ?? 0) > 0) ? this.buildChart(this.view, dark) : null;
  }

  private buildChart(v: CycleView, dark: boolean): any {
    const ink = dark ? '#c7cbd6' : '#4b5262';
    const inUnit = (s: number) => Math.round((v.unit === 'Min' ? s / 60 : s) * 10) / 10;
    // a day on more than one job steps the standard with the job; one standard is a line across, labelled
    const stepped = v.standards.length > 1;
    const flatSeconds = stepped ? null : v.standard?.seconds ?? v.standards[0] ?? null;
    const std = flatSeconds === null ? null : inUnit(flatSeconds);
    const unitWord = v.unit === 'Min' ? 'min' : 's';
    const partsTop = niceTop(Math.max(...v.hours.map(h => h.parts ?? 0), 1) * 1.2);
    const cycleTop = niceTop(Math.max(...v.hours.map(h => Math.max(h.cycle ?? 0, stepped ? h.stdCycle ?? 0 : 0)), std ?? 0, 1) * 1.15);
    const stdColor = dark ? '#4ade80' : '#15803d';
    const lineName = `Cycle time (${unitWord} per part)`;
    const stepName = 'Standard (by job)';
    return {
      series: [
        { name: 'Parts made', type: 'column', data: v.hours.map(h => h.parts) },
        { name: lineName, type: 'line', data: v.hours.map(h => h.cycle) },
        ...(stepped ? [{ name: stepName, type: 'line', data: v.hours.map(h => h.stdCycle) }] : [])
      ],
      chart: { type: 'line', height: 300, toolbar: { show: false }, zoom: { enabled: false }, animations: { enabled: false },
               fontFamily: 'inherit', foreColor: ink },
      // GokulDemo's forest series (Gokul's were lavender and navy)
      colors: dark ? ['#3c5142', '#b9dc9e', stdColor] : ['#b7cfc4', '#123f32', stdColor],
      stroke: stepped ? { width: [0, 3, 2], curve: ['straight', 'straight', 'stepline'], dashArray: [0, 0, 6] }
                      : { width: [0, 3], curve: 'straight' },
      markers: { size: stepped ? [0, 4, 0] : [0, 4], strokeWidth: 0, hover: { size: 6 } },
      // the count sits at the foot of its bar, clear of the line and the standard drawn across the top
      plotOptions: { bar: { columnWidth: '58%', borderRadius: 4, borderRadiusApplication: 'end', dataLabels: { position: 'bottom' } } },
      dataLabels: { enabled: true, enabledOnSeries: [0], offsetY: -4, background: { enabled: false },
                    style: { fontSize: '11px', fontWeight: 700, colors: [dark ? '#e8ebf2' : '#1f2430'] },
                    formatter: (val: number | null) => (val ? n0.format(val) : '') },
      xaxis: { categories: v.hours.map(h => h.label), tooltip: { enabled: false },
               labels: { rotate: 0, hideOverlappingLabels: true, style: { fontSize: '11px' } } },
      yaxis: [
        { seriesName: 'Parts made', min: 0, max: partsTop, tickAmount: 4, forceNiceScale: false,
          title: { text: 'Parts', style: { fontSize: '11px', fontWeight: 600 } },
          labels: { formatter: (x: number) => n0.format(x) } },
        { seriesName: lineName, opposite: true, min: 0, max: cycleTop, tickAmount: 4, forceNiceScale: false,
          title: { text: v.unit === 'Min' ? 'Minutes per part' : 'Seconds per part', style: { fontSize: '11px', fontWeight: 600 } },
          labels: { formatter: (x: number) => (Math.round(x * 10) / 10).toString() } },
        // the stepped standard on the same scale, its own hidden axis: sharing one would stack the two in the legend
        ...(stepped ? [{ seriesName: stepName, opposite: true, min: 0, max: cycleTop, tickAmount: 4, forceNiceScale: false, show: false }] : [])
      ],
      annotations: { yaxis: std === null ? [] : [{
        y: std, yAxisIndex: 1, borderColor: stdColor, strokeDashArray: 5,
        label: { text: `Standard ${cycleText(flatSeconds)}`, borderWidth: 0,
                 style: { background: stdColor, color: dark ? '#0f1a12' : '#fff', fontSize: '11px', fontWeight: 600 } } }] },
      legend: { show: true, position: 'top', horizontalAlign: 'right', fontSize: '12px', markers: { size: 5 } },
      grid: { borderColor: dark ? 'rgba(148,163,184,.18)' : 'rgba(148,163,184,.3)', padding: { right: 8 } },
      // the hour names the part that ran in it, when the job is known
      tooltip: { shared: true, intersect: false,
                 x: { formatter: (label: string, o: any) => {
                        const h = v.hours[o?.dataPointIndex ?? -1];
                        return h?.part ? `${h.label} · ${h.part}` : (h?.label ?? label);
                      } },
                 y: { formatter: (val: number | null, o: any) => o?.seriesIndex === 0
                        ? (val === null || val === undefined ? 'not counted' : `${n0.format(val)} ${val === 1 ? 'part' : 'parts'}`)
                        : o?.seriesIndex === 2
                          ? (val === null || val === undefined ? 'no job set' : `${val} ${unitWord} per part`)
                          : (val === null || val === undefined ? 'no parts, no cycle time' : `${val} ${unitWord} per part`) } },
      // a phone fits the bars but not a count over each of a full day's
      responsive: [{ breakpoint: 640, options: { chart: { height: 260 }, dataLabels: { enabled: v.hours.length <= 8 },
                                                 plotOptions: { bar: { columnWidth: '72%' } } } }]
    };
  }

  private reload(): void {
    this.view = null; this.chart = null; this.sig = ''; this.error = ''; this.loading = true; this.jobsToday = 0;
    if (Number.isSafeInteger(this.machineId) && this.machineId > 0) this.selection.next(this.machineId);
  }
  ngOnDestroy(): void { this.destroy.next(); this.destroy.complete(); this.selection.complete(); }
}
