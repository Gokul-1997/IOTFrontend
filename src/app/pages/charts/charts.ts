import { Component, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgApexchartsModule } from 'ng-apexcharts';
import { ChartsService } from './charts.service';
import { AuthService } from '../../core/services/auth.service';
import { ReportDateDirective, plantToday } from '../../shared/report-date.directive';
import { columnFigure } from '../../shared/bar-figures';
import { FilterPanelDirective } from '../../shared/filter-panel.directive';
import { AutoApplyDirective } from '../../shared/auto-apply.directive';
import { Subscription } from 'rxjs';
import { StateComponent } from '../../shared/state/state.component';
import { SearchSelectDirective } from '../../shared/search-select.directive';
import { ShiftTimelineComponent } from '../dashboard/live/shift-timeline.component';

@Component({
  selector: 'app-charts',
  standalone: true,
  imports: [FilterPanelDirective, ReportDateDirective, AutoApplyDirective, CommonModule, FormsModule, NgApexchartsModule, StateComponent,
            SearchSelectDirective, ShiftTimelineComponent],
  templateUrl: './charts.html',
  styleUrl: './charts.scss'
})
export class Charts implements OnInit, OnDestroy {

  // ── Filters ───────────────────────────────────────────────
  machines: any[] = [];
  shifts:   any[] = [];
  metaState: 'loading' | 'ready' | 'error' = 'loading';
  partError = '';
  hourlyError = '';

  selectedMachine: number | null = null;
  selectedShift:   number | null = null;
  // the plant's date: toISOString() is UTC, which is still yesterday before 05:30 IST
  selectedDate = plantToday();
  today        = plantToday();

  /* The filters apply themselves, so a newer choice can come while the last
     one's charts are still loading: those requests are dropped. */
  private metaSub?: Subscription;
  private hourlySub?: Subscription;
  private partSub?: Subscription;
  private loadRevision = 0;
  private destroyed = false;

  totalProduced  = 0;
  totalRunMin    = 0;
  totalIdleMin   = 0;
  loadingParts   = false;
  loadingHourly  = false;

  partDataLoaded   = false;
  hourlyDataLoaded = false;

  /** What the timeline card draws: the filters as last applied (it loads and refreshes itself). */
  timelineFor: { machine: number | null; date: string; shift: number | null } | null = null;

  // ── Per-Part Timing (stacked bar) ─────────────────────────
  partSeries:   any[] = [];
  partCategories: string[] = [];
  partChartWidth = '100%';

  // ── Hourly Count (line/bar chart) ─────────────────────────
  hourlySeries:     any[] = [];
  hourlyCategories: string[] = [];

  private readonly MIN_BAR_PX = 24;
  private themeObserver!: MutationObserver;

  partChartOptions:   any = {};
  hourlyChartOptions: any = {};

  private get isDark(): boolean {
    return document.documentElement.classList.contains('dark');
  }

  private buildChartOptions(): void {
    const dark = this.isDark;
    const textColor = dark ? '#d1d5db' : '#374151';
    const gridColor = dark ? '#374151' : '#e9ecef';


    this.partChartOptions = {
      chart: { type: 'bar', height: 370, stacked: true, toolbar: { show: true }},
      plotOptions: { bar: { horizontal: false, columnWidth: '55%', borderRadius: 4 } },
      dataLabels: {
        enabled: true,
        // a piece too short for its minutes shows them on hover
        formatter: columnFigure(v => `${v}m`, 14),
        style: { fontSize: '11px', colors: ['#fff'] }
      },
      yaxis:  { title: { text: 'Time (minutes)', style: { color: textColor } }, min: 0,
                labels: { style: { colors: textColor } } },
      xaxis:  { labels: { style: { colors: textColor } } },
      legend: { position: 'top', labels: { colors: textColor } },
      fill:   { opacity: 1 },
      colors: ['#0CAD5D', '#C24B4B'],
      grid:   { borderColor: gridColor },
      theme:  { mode: dark ? 'dark' : 'light' },
      tooltip: {
        shared: true, intersect: false, theme: dark ? 'light' : 'light',
        y: {
          formatter: (val: number) => {
            const totalSec = Math.round(val * 60);
            const m = Math.floor(totalSec / 60);
            const s = totalSec % 60;
            return `${m} min ${s} sec`;
          }
        }
      }
    };

    this.hourlyChartOptions = {
      chart: {
        type: 'line', height: 350, toolbar: { show: false }, zoom: { enabled: false },
        dropShadow: { enabled: true, color: '#000', top: 18, left: 7, blur: 10, opacity: 0.15 }
      },
      colors:     ['#3564df'],
      dataLabels: { enabled: true, formatter: (val: number) => val > 0 ? String(val) : '' },
      stroke:     { curve: 'smooth', width: 3 },
      grid:       { borderColor: gridColor },
      markers:    { size: 5 },
      yaxis:      { min: 0, title: { text: 'Parts Count', style: { color: textColor } },
                    labels: { style: { colors: textColor } } },
      xaxis:      { labels: { style: { colors: textColor } } },
      legend:     { position: 'bottom', labels: { colors: textColor } },
      theme:      { mode: dark ? 'dark' : 'light' },
      tooltip:    { theme: dark ? 'light' : 'light', y: { formatter: (val: number) => `${val} pcs` } }
    };
  }

  constructor(
    private service: ChartsService,
    private cdr:     ChangeDetectorRef,
    public  auth:    AuthService
  ) {}

  ngOnInit() {
    this.buildChartOptions();

    // Re-build chart options whenever dark class toggles on <html>
    /* Schedule, don't force: the root's class can change while Angular is
       already rendering (the phone layout does it), and a forced render inside
       that one threw NG0100 (ExpressionChangedAfterItHasBeenChecked). */
    this.themeObserver = new MutationObserver(() => {
      this.buildChartOptions();
      this.cdr.markForCheck();
    });
    this.themeObserver.observe(document.documentElement, {
      attributes: true, attributeFilter: ['class']
    });

    this.loadMeta();
  }

  loadMeta() {
    this.metaSub?.unsubscribe();
    this.hourlySub?.unsubscribe();
    this.partSub?.unsubscribe();
    this.loadRevision++;
    this.metaState = 'loading';
    this.cdr.markForCheck();
    this.metaSub = this.service.getMeta().subscribe({
      next: res => {
        this.machines = Array.isArray(res?.data?.machines) ? res.data.machines : [];
        this.shifts = Array.isArray(res?.data?.shifts) ? res.data.shifts : [];
        this.selectedMachine = this.machines[0]?.id ?? null;
        this.selectedShift = this.shifts[0]?.id ?? null;
        this.metaState = 'ready';
        this.cdr.markForCheck();
        this.loadAll();
      },
      error: () => {
        this.metaState = 'error';
        this.cdr.markForCheck();
      }
    });
  }

  loadAll() {
    if (this.metaState !== 'ready' || !this.machines.length) return;
    const revision = ++this.loadRevision;
    this.timelineFor = { machine: this.selectedMachine, date: this.selectedDate, shift: this.selectedShift };
    this.hourlySub?.unsubscribe();
    this.partSub?.unsubscribe();
    this.partDataLoaded = false; this.hourlyDataLoaded = false;
    this.partError = ''; this.hourlyError = '';
    this.totalProduced = 0; this.totalRunMin = 0; this.totalIdleMin = 0;
    this.partSeries = []; this.partCategories = [];
    this.hourlySeries = []; this.hourlyCategories = [];
    this.loadingParts = !!this.selectedMachine;
    // Load hourly first to get authoritative totalProduced, then cap parts to that count
    this.loadHourlyChart(() => {
      if (!this.destroyed && revision === this.loadRevision) this.loadPartChart(this.totalProduced);
    });
  }

  // ── Per-part timing ────────────────────────────────────────
  loadPartChart(maxParts?: number) {
    if (!this.selectedMachine) { this.loadingParts = false; return; }
    this.loadingParts = true;
    this.partError = '';

    this.partSub = this.service.getPartTiming(this.selectedMachine, this.buildShiftStartEpoch(), this.buildShiftEndEpoch(), maxParts).subscribe({
      next: res => {
        const rows: any[] = Array.isArray(res?.data) ? res.data : [];
        this.totalRunMin  = res?.totalRunMin  ?? 0;
        this.totalIdleMin = res?.totalIdleMin ?? 0;
        this.partSeries = [
          { name: 'Running', data: rows.map((r: any) => r.run_min)  },
          { name: 'Idle',    data: rows.map((r: any) => r.idle_min) }
        ];
        this.partCategories  = rows.map((r: any) => `Part ${r.part_no}`);
        const needed = rows.length * this.MIN_BAR_PX;
        this.partChartWidth  = needed > window.innerWidth ? `${needed}px` : '100%';
        this.loadingParts    = false;
        this.partDataLoaded  = true;
        this.cdr.markForCheck();
      },
      error: () => {
        this.loadingParts = false;
        this.partDataLoaded = false;
        this.partError = 'Could not load per-part timing. Check the connection and try again.';
        this.cdr.markForCheck();
      }
    });
  }

  buildShiftStartEpoch(): number {
    const shift = this.shifts.find(s => s.id === this.selectedShift);
    if (shift) {
      // Use the selected shift's exact start time in IST
      const dt = new Date(`${this.selectedDate}T${shift.start_time}+05:30`);
      return Math.floor(dt.getTime() / 1000);
    }
    // No shift selected: use the earliest shift start of the day (in IST),
    // so night-shift carry-over from the previous day is excluded.
    if (this.shifts.length) {
      const earliest = this.shifts.reduce((min: any, s: any) => {
        const ep = Math.floor(new Date(`${this.selectedDate}T${s.start_time}+05:30`).getTime() / 1000);
        return ep < min ? ep : min;
      }, Infinity);
      return earliest;
    }
    // Fallback: midnight IST of selected date
    return Math.floor(new Date(`${this.selectedDate}T00:00:00+05:30`).getTime() / 1000);
  }

  buildShiftEndEpoch(): number | undefined {
    const shift = this.shifts.find(s => s.id === this.selectedShift);
    if (!shift) return undefined;
    // For overnight shifts (start > end), end is on the next day
    const isOvernight = shift.start_time > shift.end_time;
    const endDate = isOvernight
      ? this.addDays(this.selectedDate, 1)
      : this.selectedDate;
    return Math.floor(new Date(`${endDate}T${shift.end_time}+05:30`).getTime() / 1000);
  }

  private addDays(dateStr: string, days: number): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d + days);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  // ── Hourly count ───────────────────────────────────────────
  loadHourlyChart(onComplete?: () => void) {
    const params: any = { date: this.selectedDate };
    if (this.selectedMachine) params.machine_id = this.selectedMachine;
    if (this.selectedShift)   params.shift_id   = this.selectedShift;

    this.loadingHourly = true;
    this.hourlyError = '';
    this.hourlySub = this.service.getChartData(params).subscribe({
      next: res => {
        const rows: any[] = Array.isArray(res?.data?.hourlyCount) ? res.data.hourlyCount : [];
        this.totalProduced = Number.isFinite(Number(res?.data?.totalProduced)) ? Number(res.data.totalProduced) : 0;
        this.hourlySeries    = [{ name: 'Produced', data: rows.map((r: any) => r.produced) }];
        this.hourlyCategories = rows.map((r: any) => r.hour);
        this.loadingHourly   = false;
        this.hourlyDataLoaded = true;
        this.cdr.markForCheck();
        queueMicrotask(() => onComplete?.());   // after this render, not inside it
      },
      error: () => {
        this.loadingHourly = false;
        this.loadingParts = false;
        this.hourlyDataLoaded = false;
        this.hourlyError = 'Could not load hourly production. Check the connection and try again.';
        this.partError = 'Per-part timing needs the production totals. Retry loading production data.';
        this.cdr.markForCheck();
      }
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.loadRevision++;
    this.themeObserver?.disconnect();
    this.metaSub?.unsubscribe();
    this.hourlySub?.unsubscribe();
    this.partSub?.unsubscribe();
  }
}
