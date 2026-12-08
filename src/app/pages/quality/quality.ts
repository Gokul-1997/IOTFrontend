import { StoredImageDirective } from '../../shared/stored-image.directive';
import { Component, ViewChild, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgApexchartsModule, ChartComponent } from "ng-apexcharts";
import { QualityService } from './quality.service';
import { AuthService } from '../../core/services/auth.service';
import { ReportDateDirective, plantToday } from '../../shared/report-date.directive';
import { MetricHelpComponent } from '../../shared/metric-help/metric-help.component';
import { StateComponent } from '../../shared/state/state.component';
import { AutoApplyDirective } from '../../shared/auto-apply.directive';
import { Subscription, forkJoin, catchError, of } from 'rxjs';
import { SearchSelectDirective } from '../../shared/search-select.directive';

/** A rejected or rework line: how many parts, and why (8 Dec 2026). */
export type QualityKind = 'REJECT' | 'REWORK';
export interface QualityLine { qty: any; reason: string; }
export interface SavedQualityLine { kind: QualityKind; qty: number; reason: string | null; }
/** The most lines of one kind a shift takes — the API's own limit. */
export const MAX_QUALITY_LINES = 30;

@Component({
  selector: 'app-quality',
  standalone: true,
  imports: [StoredImageDirective, MetricHelpComponent, StateComponent, ReportDateDirective, AutoApplyDirective, CommonModule, FormsModule, NgApexchartsModule, SearchSelectDirective],
  templateUrl: './quality.html',
  styleUrl: './quality.scss'
})
export class Quality implements OnInit, OnDestroy {
  private dashSub?: Subscription;
  private initSub?: Subscription;
  private saveSub?: Subscription;
  savingQuality = false;
  qualitySaveError = '';
  ngOnDestroy(): void { [this.dashSub, this.initSub, this.saveSub].forEach(s => s?.unsubscribe()); }


  @ViewChild("chart") chart!: ChartComponent;

  /* Every machine of the company, by name — one list, as on every other page
     (21 Oct 2026: no Line filter and no "Bay 1 / Bay 2" groups here). */
  machines: any[] = [];
  shifts: any[] = [];

  selectedMachine!: number;
  selectedShift!: number;

  today = plantToday();
  selectedDate!: string;

  dashboardData: any = null;

  // Shown on the tiles; edited in the dialog (it used to turn the tile's figure into an input)
  rejectedValue: number = 0;
  reworkValue: number = 0;
  editingQuality = false;
  /*
   * Each reason with its own quantity (8 Dec 2026, the user: "2 rejected —
   * hole was big, and 1 more rejected — not fit; same for rework"). The
   * dialog edits the shift's lines of each kind; the tiles show their sums.
   */
  readonly kinds: { key: QualityKind; title: string; reason: string; list: string; example: string; add: string }[] = [
    { key: 'REJECT', title: 'Rejected parts', reason: 'Rejection reason', list: 'qeRejectReasons', example: 'e.g. Hole oversize', add: 'Add a reject reason' },
    { key: 'REWORK', title: 'Rework parts', reason: 'Rework reason', list: 'qeReworkReasons', example: 'e.g. Burr on the edge', add: 'Add a rework reason' }
  ];
  readonly maxLines = MAX_QUALITY_LINES;
  qualityLines: Record<QualityKind, QualityLine[]> = { REJECT: [], REWORK: [] };
  lineErrors: Record<QualityKind, string[]> = { REJECT: [], REWORK: [] };
  /** The lines together are more than the shift made (the API refuses that too). */
  overProduced = false;

  /** The last load: an empty shift is an answer, a failed request is not. */
  loadState: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  hourCount = 0;

  public hourPerformOptions: any = {
    series: [],
    chart: {
      type: "area",
      height: 250,
      toolbar: { show: false }
    },
    stroke: { curve: "smooth", width: 3 },
    dataLabels: { enabled: false },
    xaxis: { categories: [] }
  };

  constructor(private service: QualityService,
    private cdr: ChangeDetectorRef,
    public  auth: AuthService
  ) { }

  ngOnInit() {
    this.selectedDate = plantToday();   // toISOString() is UTC: yesterday before 05:30 IST

    this.loadInitialData();

  }

  ////////////////////////////////////////////////////
  // INITIAL LOAD FLOW
  ////////////////////////////////////////////////////

  /* Each step hands on to the next. A failed step used to have no error
     handler, so one refused request left the whole page empty; now a failed
     list simply shows as empty. */
  loadInitialData() {
    this.initSub?.unsubscribe();
    this.initSub = forkJoin({
      machines: this.service.getAllMachines().pipe(catchError(() => of({ data: [] }))),
      shifts: this.service.getShifts().pipe(catchError(() => of({ data: [] })))
    }).subscribe(({ machines, shifts }) => {
      this.machines = machines.data || []; this.shifts = shifts.data || [];
      this.selectedMachine = this.machines[0]?.id;
      this.selectedShift = this.shifts[0]?.id;
      this.loadDashboard(); this.cdr.detectChanges();
    });
  }

  ////////////////////////////////////////////////////
  // DASHBOARD API
  ////////////////////////////////////////////////////

  loadDashboard() {

    if (!this.selectedMachine || !this.selectedShift || !this.selectedDate) return;

    this.loadState = 'loading';
    /* The filters apply themselves, so a newer choice can come while the last
       answer is on its way: the older request is dropped and only the latest
       machine, shift and date are ever shown. */
    this.dashSub?.unsubscribe();
    this.dashSub = this.service.getDashboard({
      machine_id: this.selectedMachine,
      shift_id: this.selectedShift,
      date: this.selectedDate
    }).subscribe({
      next: res => {
        if (!res?.success) { this.loadState = 'error'; this.cdr.detectChanges(); return; }

        this.dashboardData = res.data;
        this.loadState = 'ready';

        this.rejectedValue = res.data.production?.reject ?? 0;
        this.reworkValue = res.data.production?.rework ?? 0;

        this.updateChart(res.data.hourly || []);
        this.cdr.detectChanges();
      },
      // a failed read must not leave the previous machine's figures up
      error: () => { this.dashboardData = null; this.loadState = 'error'; this.updateChart([]); this.cdr.detectChanges(); }
    });
  }

  ////////////////////////////////////////////////////
  // CHART UPDATE
  ////////////////////////////////////////////////////

  ////////////////////////////////////////////////////
  // REJECTED / REWORK EDITING
  ////////////////////////////////////////////////////

  /** The shift's saved lines; from an API before 8 Dec 2026, one line of each kind from its total and reason. */
  get savedLines(): SavedQualityLine[] {
    const d = this.dashboardData;
    if (Array.isArray(d?.quality_lines)) return d.quality_lines;
    const out: SavedQualityLine[] = [];
    if (this.rejectedValue > 0) out.push({ kind: 'REJECT', qty: this.rejectedValue, reason: d?.quality_reasons?.rejection || null });
    if (this.reworkValue > 0) out.push({ kind: 'REWORK', qty: this.reworkValue, reason: d?.quality_reasons?.rework || null });
    return out;
  }

  /** Reasons the company has used lately, to pick from. */
  suggestions(kind: QualityKind): string[] {
    const s = this.dashboardData?.reason_suggestions;
    const list = kind === 'REJECT' ? s?.rejection : s?.rework;
    return Array.isArray(list) ? list : [];
  }

  /** The dialog opens on the shift's lines; a kind with none gets one empty line to type into. */
  openQualityEdit(focus: QualityKind = 'REJECT') {
    if (!this.auth.hasAction('quality', 'edit') || !this.dashboardData) return;
    const saved = this.savedLines;
    for (const { key } of this.kinds) {
      const mine = saved.filter(l => l.kind === key).map(l => ({ qty: l.qty, reason: l.reason || '' }));
      this.qualityLines[key] = mine.length ? mine : [{ qty: '', reason: '' }];
      this.lineErrors[key] = [];
    }
    this.overProduced = false;
    this.qualitySaveError = '';
    this.editingQuality = true;
    this.cdr.detectChanges();
    this.focusLine(focus, 0);
  }

  addLine(kind: QualityKind) {
    if (this.qualityLines[kind].length >= MAX_QUALITY_LINES) return;
    this.qualityLines[kind].push({ qty: '', reason: '' });
    this.cdr.detectChanges();
    this.focusLine(kind, this.qualityLines[kind].length - 1);
  }

  removeLine(kind: QualityKind, index: number) {
    this.qualityLines[kind].splice(index, 1);
    this.lineErrors[kind].splice(index, 1);
    this.cdr.detectChanges();
    // focus stays in the section: the line that took this one's place, or the one before, or Add
    const left = this.qualityLines[kind].length;
    if (left) this.focusLine(kind, Math.min(index, left - 1));
    else document.getElementById(`qe-${kind}-add`)?.focus();
  }

  private focusLine(kind: QualityKind, index: number) {
    document.getElementById(`qe-${kind}-qty-${index}`)?.focus();
  }

  /** The parts on a kind's lines as typed so far (a line still blank or wrong counts as none). */
  lineTotal(kind: QualityKind): number {
    return this.qualityLines[kind].reduce((n, l) => n + (wholePart(l.qty) ?? 0), 0);
  }

  /** What is left good of what the shift made, with the lines as typed. */
  get acceptedAfter(): number | null {
    const produced = Number(this.dashboardData?.production?.produced);
    if (!Number.isFinite(produced) || produced <= 0) return null;
    return produced - this.lineTotal('REJECT') - this.lineTotal('REWORK');
  }

  closeQualityEdit() {
    if (this.savingQuality) return;
    this.editingQuality = false;
    this.qualitySaveError = '';
  }

  /** "VMC - 2 - F · Shift A · 15 Oct 2026": which counts the dialog changes. */
  get qualityContext(): string {
    const machine = this.dashboardData?.machine?.machine_serial_no;
    const picked = this.shifts.find(s => s.id == this.selectedShift);
    const shift = picked?.shift_name || picked?.shift_code;
    const [y, m, d] = String(this.selectedDate || '').split('-').map(Number);
    const day = y && m && d ? new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    return [machine, shift, day].filter(Boolean).join(' · ');
  }

  /** Every line checked: an empty line is dropped, one with a reason needs its parts. */
  saveQualityEdit() {
    const lines: SavedQualityLine[] = [];
    let first: [QualityKind, number] | null = null;
    for (const { key } of this.kinds) {
      this.lineErrors[key] = this.qualityLines[key].map((l, i) => {
        const reason = String(l.reason ?? '').replace(/\s+/g, ' ').trim();
        const blank = (l.qty === '' || l.qty === null || l.qty === undefined) && !reason;
        if (blank) return '';
        const qty = wholePart(l.qty);
        const error = qty === null || qty < 1 ? 'Enter how many parts: a whole number, 1 or more.'
          : reason.length > 500 ? 'Use 500 characters or fewer for the reason.' : '';
        if (error) { first ??= [key, i]; return error; }
        lines.push({ kind: key, qty: qty!, reason: reason || null });
        return '';
      });
    }
    if (first) { this.focusLine(first[0], first[1]); return; }
    const reject = lines.filter(l => l.kind === 'REJECT').reduce((n, l) => n + l.qty, 0);
    const rework = lines.filter(l => l.kind === 'REWORK').reduce((n, l) => n + l.qty, 0);
    const produced = Number(this.dashboardData?.production?.produced);
    this.overProduced = Number.isFinite(produced) && produced > 0 && reject + rework > produced;
    if (this.overProduced) return;
    this.saveQuality(lines, reject, rework);
  }

  private saveQuality(lines: SavedQualityLine[], reject: number, rework: number) {
    if (this.savingQuality || !this.auth.hasAction('quality', 'edit')) return;
    const machine = this.selectedMachine, shift = this.selectedShift, date = this.selectedDate;
    this.savingQuality = true; this.qualitySaveError = '';
    // the totals and joined reasons too, for an API before 8 Dec 2026 that reads only those
    const joined = (kind: QualityKind) => [...new Set(lines.filter(l => l.kind === kind && l.reason).map(l => l.reason!))].join('; ').slice(0, 500);
    this.saveSub = this.service.saveQuality({ machine_id: machine, shift_id: shift, date, lines,
      reject_qty: reject, rework_qty: rework, rejection_reason: joined('REJECT'), rework_reason: joined('REWORK') }).subscribe({
      next: res => {
        this.savingQuality = false;
        if (res?.success) {
          this.editingQuality = false;
          this.rejectedValue = reject;
          this.reworkValue = rework;
          if (machine === this.selectedMachine && shift === this.selectedShift && date === this.selectedDate) this.loadDashboard();
        } else {
          this.qualitySaveError = res?.message || 'Could not save quality counts. Try again.';
        }
        this.cdr.detectChanges();
      },
      error: error => {
        this.savingQuality = false;
        this.qualitySaveError = error.error?.message || 'Could not save quality counts. Try again.';
        this.cdr.detectChanges();
      }
    });
  }

  ////////////////////////////////////////////////////
  // CHART UPDATE
  ////////////////////////////////////////////////////

  updateChart(hourly: any[]) {
    this.hourCount = hourly.length;

    const categories = hourly.map(h =>
      new Date(h.hour)
        .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    );

    this.hourPerformOptions.series = [
      { name: "OEE", data: hourly.map(h => this.chartNumber(h.oee)) },
      { name: "Availability", data: hourly.map(h => this.chartNumber(h.availability)) },
      { name: "Performance", data: hourly.map(h => this.chartNumber(h.performance)) },
      { name: "Quality", data: hourly.map(h => this.chartNumber(h.quality)) }
    ];

    this.hourPerformOptions.xaxis = { categories };
  }

  kindWord(kind: QualityKind): string { return kind === 'REJECT' ? 'Rejection' : 'Rework'; }
  percent(value: unknown): string { const number = this.chartNumber(value); return number == null ? '—' : `${number}%`; }
  private chartNumber(value: unknown): number | null { return value == null || !Number.isFinite(Number(value)) ? null : Number(value); }
}

/** A whole number of parts as typed, or null. */
function wholePart(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
