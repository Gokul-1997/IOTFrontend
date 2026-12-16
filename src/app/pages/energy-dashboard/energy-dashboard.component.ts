import { Component, OnInit, OnDestroy, ChangeDetectorRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { NgApexchartsModule } from 'ng-apexcharts';
import { Subject, takeUntil, catchError, of, Subject as RxSubject, debounceTime, distinctUntilChanged } from 'rxjs';
import { EnergyDashboardService } from './energy-dashboard.service';
import { takeLinkedFilters } from '../../shared/linked-filters';
import { ToastService } from '../../core/services/toast.service';
import { AuthService } from '../../core/services/auth.service';
import { ChartMemo } from '../../shared/chart-memo';
import { SkeletonComponent } from '../../shared/skeleton/skeleton';
import { ReportDateDirective } from '../../shared/report-date.directive';
import { FilterPanelDirective } from '../../shared/filter-panel.directive';
import { AutoApplyDirective } from '../../shared/auto-apply.directive';
import { updatedLabel } from '../../shared/updated-label';
import { compactQty, qty } from '../../shared/format-number';
import { BAR_HOVER, barFigures, columnFigures } from '../../shared/bar-figures';
import { MeterPanelComponent } from '../../shared/meter-panel/meter-panel.component';
import { MetricHelpComponent } from '../../shared/metric-help/metric-help.component';
import { MexaPagerComponent } from '../../shared/mexa-pager/mexa-pager';
import { DashPart, DashTab, DashViewHooks, DashViews, viewInUrl, TileDrill } from '../../shared/dash-view/dash-view';
import { DashViewTabsComponent } from '../../shared/dash-view/dash-view-tabs.component';
import { SearchSelectDirective } from '../../shared/search-select.directive';
import { MEXA_TABLE } from '../../shared/table/mexa-table';
import { TableState } from '../../shared/table/table-state';

/** Charts | Machine Detail | Energy Meter, under the tiles all three share. The meter
 *  panel fetches its own readings, so its tab needs nothing more from this page. */
const TABS: DashTab[] = [
  { key: 'charts',  label: 'Charts',         icon: 'bar_chart',  parts: ['kpis', 'charts'] },
  { key: 'details', label: 'Machine Detail', icon: 'table_rows', parts: ['kpis', 'table'] },
  { key: 'meter',   label: 'Energy Meter',   icon: 'bolt',       parts: ['kpis'] }
];

/* ─────────────────────────────────────────────────────────────
   Phase 2 · Screen 9 — Energy Monitoring

   Devices report energy as a cumulative Units counter, so consumption is
   a difference between readings, never a sum of them. When a machine does not send
   that counter, this screen reports "not reporting" rather than
   zeros that would read as a remarkably efficient factory.

   Kept to what can be read at a glance (6 Oct 2026): a value and at most
   one short line per tile, the definitions behind each (i). A chart is
   drawn again only when its own figures change, and Day / Week / Month
   regroup what is already loaded — no request.
───────────────────────────────────────────────────────────── */

@Component({
  selector: 'app-energy-dashboard',
  standalone: true,
  imports: [DashViewTabsComponent, MexaPagerComponent, MetricHelpComponent, AutoApplyDirective, FilterPanelDirective, ReportDateDirective, CommonModule, RouterModule, FormsModule, MatIconModule, NgApexchartsModule, SkeletonComponent, MeterPanelComponent, SearchSelectDirective, ...MEXA_TABLE],
  templateUrl: './energy-dashboard.component.html'
})
export class EnergyDashboardComponent implements OnInit, OnDestroy, DashViewHooks {
  get isDarkMode(): boolean {
  return document.documentElement.classList.contains('dark');
}

  /* ── Charts | Machine Detail | Energy Meter ──
     Each part of the page is asked for only while it is on screen and out
     of date (shared/dash-view). */
  private url = viewInUrl(TABS);
  readonly views = new DashViews(this, TABS, this.url.initial);
  /** Chart options keep their reference until their own figures change (deps). */
  private charts = new ChartMemo();

  machines: any[] = [];
  f: any = this.blankFilters();
  page = 1;
  readonly limit = 20;

  /** The Machine Detail table's header (shared/table, 29 Oct 2026): the API sorts and filters the machines. */
  readonly machineTable = new TableState<any>([
    { key: 'machine' }, { key: 'model' },
    { key: 'energy' }, { key: 'run' }, { key: 'produced' }, { key: 'kwh_per_part' }, { key: 'cost' }, { key: 'peak' },
    { key: 'status', filter: 'list', options: [{ value: 'overload', label: 'Overload' }, { value: 'normal', label: 'No overload' }] }
  ], { mode: 'server', onChange: () => { this.page = 1; this.load(); } });

  /** The page's data, each part merged in as it arrives. */
  data: any = null;
  /** Something on screen is waiting for its data ("Updating…"). */
  get loading(): boolean { return this.views.loading; }
  errorMsg = '';
  updatedAt = '';
  exporting = '';


  trendSeries: any[] = [];
  trendCategories: string[] = [];
  machineSeries: any[] = [];
  machineCategories: string[] = [];
  shiftDonutSeries: number[] = [];
  shiftTotal = 0;
  monthSeries: any[] = [];
  monthCategories: string[] = [];
  costTrendIsCost = false;
  private receivedKeys: Partial<Record<DashPart, string>> = {};

  private destroy$ = new Subject<void>();
  private search$ = new RxSubject<string>();

  constructor(
    private svc: EnergyDashboardService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef,
    private auth: AuthService
  ) {}

  /** Export is its own grant — a company can have this page without being able to take data off it. */
  get canExport(): boolean { return this.auth.hasAction('analytics-energy', 'export'); }
  get canEditSettings(): boolean { return this.auth.hasAction('analytics-energy', 'settings'); }

  /** Open a tab; nothing is asked for that is already up to date. */
  setView(tab: string): void {
    if (tab === this.views.tab) return;
    this.errorMsg = '';
    this.views.show(tab);
    this.url.write(tab);
    this.cdr.markForCheck();
  }

  ngOnInit(): void {
    this.svc.getMeta()
      .pipe(takeUntil(this.destroy$), catchError(() => of(null)))
      .subscribe(res => { this.machines = res?.data?.machines ?? []; this.cdr.markForCheck(); });

    this.search$
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(() => { this.page = 1; this.load(); });

    // a Factory Overall tile opens this on its day and machine
    const linked = takeLinkedFilters(this.route, this.router);
    if (linked.from) { this.f.from = linked.from; this.f.to = linked.to; }
    if (linked.machine_id) this.f.machine_id = linked.machine_id;
    this.load();
  }

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  ngOnDestroy(): void { this.views.cancel(); this.destroy$.next(); this.destroy$.complete(); }

  blankFilters() {
    const today = this.todayStr();
    const fiveDaysFrom = new Date(Date.parse(today + 'T00:00:00Z') - 4 * 86_400_000).toISOString().slice(0, 10);
    return { from: fiveDaysFrom, to: today, machine_id: null, search: '' };
  }

  onSearchInput(): void { this.search$.next(this.f.search); }
  submit(): void { this.page = 1; this.load(); }
  reset(): void { this.f = this.blankFilters(); this.drill.clear(); this.page = 1; this.load(); }

  /* ── KPI tile → Machine Detail (shared/dash-view TileDrill): every tile adds
     up or averages the machines' figures, so it opens them all; Overload
     Alerts opens the overloaded ones. ── */
  readonly drill = new TileDrill<'overload'>('enDetails', 'enDetailsTitle');
  readonly drillLabels: Record<string, string> = { overload: 'machines over their overload limit' };

  openTile(kind: '' | 'overload'): void {
    this.drill.pick(kind);
    this.page = 1;
    if (this.views.tab !== 'details') this.setView('details');
    else this.load();
    if (!this.views.loading) this.drill.revealIfAsked();
  }

  clearTile(): void { this.drill.clear(); this.page = 1; this.load(); }

  changePage(delta: number): void {
    const next = this.page + delta;
    if (next < 1 || next > (this.data?.machines?.totalPages || 1)) return;
    this.page = next;
    this.load();
  }

  /** Bring what is on screen up to date with the filters; the other tabs follow when they are opened. */
  load(): void {
    this.errorMsg = '';
    if (this.receivedKeys.kpis !== this.partKeys().kpis) this.updatedAt = '';
    this.views.load();
    this.cdr.markForCheck();
  }

  /* What each part depends on: the tiles and charts on the filters (the
     machine search narrows the totals too); the table on those and its page. */
  partKeys(): Record<DashPart, string> {
    const shared = JSON.stringify(this.f);
    return { kpis: shared, charts: shared, table: JSON.stringify([shared, this.drill.kind, this.machineTable.params(), this.page, this.limit]) };
  }

  fetchParts(parts: DashPart[]) {
    const paging = parts.includes('table') ? { ...this.machineTable.params(), show: this.drill.kind || null, page: this.page, limit: this.limit } : {};
    return this.svc.getEnergy({ ...this.f, ...paging, part: parts.join(',') }).pipe(takeUntil(this.destroy$));
  }

  applyParts(parts: DashPart[], res: any, err?: any): boolean {
    if (!res || res.status !== 'success' || !res.data) {
      this.errorMsg = err?.error?.message || (err ? 'Unable to load energy data.' : 'No energy data available.');
      this.cdr.markForCheck();
      return false;
    }
    const d = res.data;
    const next: any = { ...(this.data ?? {}), currency: d.currency || 'INR', rate_per_kwh: d.rate_per_kwh ?? null,
      cost_basis: d.cost_basis, energy_source: d.energy_source, by_shift_source: d.by_shift_source };
    if (parts.includes('kpis')) {
      next.kpis = { total_kwh: null, total_operating_seconds: 0, total_produced: 0, kwh_per_part: null,
                    total_cost: null, overload_alerts: 0, ...(d.kpis ?? {}) };
      const bounded = (value: any, maximum: number) => this.measured(value) !== null && Number(value) >= 0 && Number(value) <= maximum ? Number(value) : null;
      next.kpis.avg_voltage = bounded(next.kpis.avg_voltage, 2000);
      next.kpis.avg_current = bounded(next.kpis.avg_current, 10000);
      if (next.kpis.overload_top && bounded(next.kpis.overload_top.exceeded_kw, 2000) === null) {
        next.kpis.overload_top = null;
        next.kpis.overload_alerts = null;
      }
      next.coverage = { machines: 0, reporting: 0, tariff_configured: false, note: '', ...(d.coverage ?? {}) };
    }
    if (parts.includes('charts')) Object.assign(next, this.normalise(d));
    if (parts.includes('table')) next.machines = { data: [], total: 0, page: 1, limit: this.limit, totalPages: 1, ...(d.machines ?? {}) };
    this.data = next;
    if (parts.includes('table')) this.drill.revealIfAsked();
    if (parts.includes('charts')) this.applyCharts(next);
    this.updatedAt = updatedLabel(d.updated_at);
    for (const part of parts) this.receivedKeys[part] = this.partKeys()[part];
    this.cdr.markForCheck();
    return true;
  }

  /** The charts' series: the same arrays while the figures are the same, so no chart is drawn again for nothing. */
  private applyCharts(d: any): void {

    /* keep(): the same arrays as last time when the figures are the same, so
       paging or searching the machine table redraws no chart. */
    this.trendCategories = this.charts.keep('trendCats', (d.trend || []).map((t: any) =>
      this.calendarLabel(t.day)));
    const trendValues = (d.trend || []).map((t: any) => this.measured(t.kwh));
    this.trendSeries = this.charts.keep('trendSeries', trendValues.some((v: any) => v !== null) ? [{ name: 'Units', data: trendValues }] : []);

    /* The five machines that used the most, over every machine — not the
       table's page. Only machines that report a counter are in it: a zero
       bar would read as a machine using no electricity. */
    const top = (d.top_consumers || []).filter((m: any) => this.measured(m.kwh) !== null);
    this.machineCategories = this.charts.keep('machineCats', top.map((m: any) => m.machine_serial_no));
    this.machineSeries = this.charts.keep('machineSeries', top.length ? [{ name: 'Units', data: top.map((m: any) => m.kwh) }] : []);

    /* A donut needs a flat array of numbers, not a {name,data} series —
       passing the series shape renders an empty chart with no error. */
    this.shiftDonutSeries = this.charts.keep('shiftSeries', (d.by_shift || []).map((s: any) => this.measured(s.kwh)!));
    this.shiftTotal = this.shiftDonutSeries.reduce((a, b) => a + b, 0);

    this.buildCostTrend();
  }

  /** The charts' part, filled in where the payload is short. (The tiles and the table: applyParts.) */
  private normalise(d: any): any {
    return {
      trend:     d?.trend     ?? [],
      by_shift:  (d?.by_shift ?? []).filter((s: any) => this.measured(s.kwh) !== null),
      by_month:  d?.by_month  ?? [],
      top_consumers: d?.top_consumers ?? [],
      overloads: d?.overloads ?? []
    };
  }


  export(format: 'xlsx' | 'csv' | 'pdf'): void {
    this.exporting = format;
    this.cdr.markForCheck();
    this.svc.exportAs(format, { ...this.f, ...this.machineTable.params(), show: this.drill.kind || null })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: blob => {
          this.exporting = '';
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url; a.download = `energy_${this.todayStr()}.${format}`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
          this.cdr.markForCheck();
        },
        error: () => {
          this.exporting = '';
          this.cdr.markForCheck();
          this.toast.error('No machines match these filters');
        }
      });
  }




  /* ── view helpers ── */

  /** True when not one machine reports a counter — a device gap, not an
   *  empty filter result, and worth saying plainly. */
  get noEnergyData(): boolean {
    return this.data?.coverage?.machines > 0 && this.data?.coverage?.reporting === 0;
  }

  // Use server-priced, scoped values only. The machine table can be paged
  // independently and the company rate may have machine-specific overrides.
  get partialCost(): boolean {
    const k = this.data?.kpis;
    return k?.total_cost == null && k?.measured_cost != null;
  }

  get matchedParts(): { kwh: number; produced: number; kwh_per_part: number } | null {
    const k = this.data?.kpis;
    return k?.kwh_per_part == null && k?.matched?.kwh_per_part != null ? k.matched : null;
  }

  get costUnavailableReason(): string {
    const c = this.data?.coverage;
    if (!c?.reporting) return 'No measured energy';
    if (c.currency_consistent === false) return 'Different tariff currencies';
    if (c.missing_tariffs > 0) return 'Some machines need a tariff';
    return 'Cost unavailable for the full selection';
  }

  /** Unknown shows as a dash, never 0 — they are different claims. */
  num(v: number | null | undefined, unit = ''): string {
    return this.measured(v) === null ? '--' : `${qty(v, 3)}${unit}`;
  }

  /** "₹8,926" — rupees as the plant reads them; another currency by its code. */
  money(v: number | null | undefined, digits = 0): string {
    if (this.measured(v) === null) return '--';
    const cur = this.data?.currency || 'INR';
    return `${cur === 'INR' ? '₹' : cur + ' '}${qty(v, digits)}`;
  }

  /** An overload is only judged against a limit; 0 alerts with none set is no all-clear. */
  /** Judged over every machine (the server says), not just the page of the table on show. */
  get overloadLimitSet(): boolean {
    return !!this.data?.kpis?.overload_limit_set;
  }

  hours(seconds: number | null | undefined): string {
    const n = Number(seconds) || 0;
    const h = Math.floor(n / 3600);
    const m = Math.floor((n % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }

  hasCurrent(part: DashPart): boolean {
    return this.views.has(part) && this.receivedKeys[part] === this.partKeys()[part];
  }

  private measured(value: any): number | null {
    return value == null || (typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  }

  private calendarLabel(value: any, month = false): string {
    const day = String(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
    return new Date(day + 'T12:00:00Z').toLocaleDateString('en-IN', {
      timeZone: 'UTC', ...(month ? { month: 'short', year: '2-digit' } as const : { day: '2-digit', month: 'short' } as const)
    });
  }

  private todayStr(): string {
    return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  }

  get trendChart(): any {
    return this.charts.memo('trendChart', () => {
    return {
      chart:  { type: 'area', height: 200, toolbar: { show: false }, fontFamily: 'inherit' },
      stroke: { width: 2, curve: 'smooth' },
      fill:   { type: 'gradient', gradient: { shadeIntensity: 0.3, opacityFrom: 0.35, opacityTo: 0.05 } },
      colors: ['#b45309'],
      dataLabels: { enabled: false },
      xaxis:  { categories: this.trendCategories },
      yaxis:  { title: { text: 'Units' }, labels: { formatter: compactQty } },
      grid:   { borderColor: 'rgba(148,163,184,.25)' },
      tooltip:{ theme: 'light' },
      noData: { text: 'No measured energy in this period' }
    };
  }, this.charts.sig('trendCats') + this.charts.sig('trendSeries'));
  }

  /** The MEXA palette, in the order the design cycles it. */
  private readonly palette = ['#151458', '#073B9D', '#471E87', '#0B7267', '#3B414D', '#9D8248', '#0079AF'];

  donutColour(i: number): string { return this.palette[i % this.palette.length]; }

  /** Share of a total, guarding the empty-period divide-by-zero. */
  sharePct(value: number | null | undefined, total: number): string {
    const n = this.measured(value);
    if (!total || n === null) return '--';
    return `${Math.round((n / total) * 1000) / 10}%`;
  }

  /* A figure that does not fit its bar — one machine far ahead of the rest
     leaves the others tiny — is left off; a hover on its row shows it
     (shared/bar-figures, 26 Oct 2026). */
  get machineChart(): any {
    return this.charts.memo('machineChart', () => {
    const fig = barFigures(this.machineSeries[0]?.data || [], v => this.num(v), { bar: { borderRadius: 3, barHeight: '60%', distributed: true } });
    return {
      chart:  { type: 'bar', height: 300, toolbar: { show: false }, fontFamily: 'inherit', events: fig.events },
      plotOptions: fig.plotOptions,
      colors: this.palette,
      dataLabels: fig.dataLabels,
      // distributed repeats every machine in the legend; the axis names them
      legend: { show: false },
      xaxis:  { categories: this.machineCategories, title: { text: 'Units' }, ...fig.xaxis },
      grid:   { borderColor: 'rgba(148,163,184,.25)' },
      tooltip:{ theme: this.isDarkMode ? 'dark' : 'light', ...fig.tooltip,
                y: { formatter: (v: number) => `${this.num(v)} Units`, title: { formatter: () => 'Energy:' } } },
      noData: { text: 'No measured energy in this period' }
    };
  }, this.charts.sig('machineCats') + this.charts.sig('machineSeries') + this.isDarkMode);
  }

  get shiftDonut(): any {
    return this.charts.memo('shiftDonut', () => {
    return {
      chart: { type: 'donut', height: 200, fontFamily: 'inherit', class: 'shift-donut-chart' },
      labels: (this.data?.by_shift || []).map((s: any) => s.shift_name),
      colors: this.palette,
      plotOptions: {
        pie: { donut: { size: '66%', labels: {
          show: true,
          // the figure in the middle, rounded: unrounded, a hovered shift's
          // 751.2939999999998 ran out of the ring (27 Nov 2026)
          value: { formatter: (v: string) => qty(v, 1) },
          total: { show: true, label: 'Units', fontSize: '.8rem',
                   formatter: () => qty(this.shiftTotal, 1) }
        } } }
      },
      dataLabels: { enabled: false },
      // the key list beside the donut already names every shift
      legend: { show: false },
      tooltip: { y: { formatter: (v: number) => `${this.num(v)} Units` } },
      noData: { text: 'Nothing recorded by shift' }
    };
  }, JSON.stringify(this.data?.by_shift ?? []));
  }

  /** Energy Cost Trend grouping: the design's Day | Week | Month. */
  costBy: 'day' | 'week' | 'month' = 'day';
  readonly costPeriods = [
    { key: 'day', label: 'Day' }, { key: 'week', label: 'Week' }, { key: 'month', label: 'Month' }
  ] as const;

  /** Regroups the figures already loaded: no request, and no other chart is redrawn. */
  setCostBy(p: 'day' | 'week' | 'month'): void {
    if (p === this.costBy) return;
    this.costBy = p;
    this.buildCostTrend();
    this.cdr.markForCheck();
  }

  /* Costs are priced by the API using each machine's effective tariff.
     Missing readings stay gaps; regrouping never replaces them with zero. */
  private buildCostTrend(): void {
    const source = this.costBy === 'month' ? this.data?.by_month || [] : this.data?.trend || [];
    const known = source.filter((r: any) => this.measured(r.kwh) !== null);
    this.costTrendIsCost = known.length > 0 && known.every((r: any) => r.cost_complete === true && this.measured(r.cost) !== null);
    const value = (r: any) => this.measured(this.costTrendIsCost ? r.cost : r.kwh);
    let rows: { label: string; value: number | null }[];
    if (this.costBy === 'week') {
      const weeks = new Map<string, { label: string; value: number | null }>();
      for (const point of source) {
        const day = new Date(String(point.day).slice(0, 10) + 'T12:00:00Z');
        day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
        const key = day.toISOString().slice(0, 10), amount = value(point);
        const week = weeks.get(key) || { label: `Wk ${this.calendarLabel(key)}`, value: 0 };
        week.value = week.value === null || amount === null ? null : week.value + amount;
        weeks.set(key, week);
      }
      rows = [...weeks.values()];
    } else {
      rows = source.map((r: any) => ({ label: this.calendarLabel(r.month || r.day, this.costBy === 'month'), value: value(r) }));
    }
    this.monthCategories = this.charts.keep('monthCats', rows.map(r => r.label));
    this.monthSeries = this.charts.keep('monthSeries', rows.some(r => r.value !== null)
      ? [{ name: this.costTrendIsCost ? 'Cost' : 'Units', data: rows.map(r => r.value === null ? null : Number(r.value.toFixed(2))) }] : []);
  }

  /** "↑ 12.5%" / "↓ 3.4%". */
  change(v: number | null | undefined): string {
    if (v === null || v === undefined) return '';
    return `${v > 0 ? '↑' : v < 0 ? '↓' : ''} ${Math.abs(v)}%`;
  }

  get monthChart(): any {
    return this.charts.memo('monthChart', () => {
    return {
      chart: { type: 'bar', height: 260, toolbar: { show: false }, fontFamily: 'inherit' },
      plotOptions: { bar: { borderRadius: 4, columnWidth: '50%', distributed: true } },
      colors: this.palette,
      // a column too short or narrow for its figure shows it on hover
      dataLabels: columnFigures(v => this.costTrendIsCost ? this.money(v) : qty(v, 1)),
      legend: { show: false },
      xaxis: { categories: this.monthCategories },
      yaxis: { title: { text: this.costTrendIsCost ? `Cost (${this.data?.currency || 'INR'})` : 'Units' },
               labels: { formatter: compactQty } },
      grid:  { borderColor: 'rgba(148,163,184,.25)' },
      tooltip: { theme: 'light', ...BAR_HOVER, y: { formatter: (v: number) => this.costTrendIsCost ? this.money(v) : `${qty(v, 1)} Units` } },
      noData: { text: 'Nothing recorded for this period' }
    };
  }, `${this.costBy}|${this.costTrendIsCost}|${this.data?.currency}|${this.charts.sig('monthCats')}|${this.charts.sig('monthSeries')}`);
  }
}
