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

/** A rejected or rework line: how many parts, and why (8 Dec 2026) — and, when
 *  the machine ran more than one component, which component they were. */
export type QualityKind = 'REJECT' | 'REWORK';
export interface QualityLine { qty: any; reason: string; component_id: number | null; }
export interface SavedQualityLine {
  kind: QualityKind; qty: number; reason: string | null; component_id?: number | null; component_name?: string | null;
}
/** A component a line can be for; `ran`: the machine ran it in the shift shown. */
export interface QualityComponent { id: number; name: string; part_number: string | null; operation_number: string | null; ran: boolean; }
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
  /** Which dialog is open: Rejected and Rework each have their own (8 Dec 2026). */
  editKind: QualityKind = 'REJECT';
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

  /* ── components (8 Dec 2026, the user: "in case 2 components run that time,
     select which component; the reason list shows the component name") ── */

  /** What a line can be for: the components the machine ran in the shift, then its others. */
  get components(): QualityComponent[] {
    const list = this.dashboardData?.components;
    return Array.isArray(list) ? list : [];
  }
  get ranComponents(): QualityComponent[] { return this.components.filter(c => c.ran); }
  get otherComponents(): QualityComponent[] { return this.components.filter(c => !c.ran); }

  /** Components saved on a line that the machine no longer lists (deleted or moved): still a choice for that line. */
  get earlierComponents(): { id: number; name: string }[] {
    const known = new Set(this.components.map(c => c.id));
    const out = new Map<number, string>();
    for (const l of this.savedLines) {
      if (l.component_id != null && !known.has(l.component_id)) out.set(l.component_id, l.component_name || 'Component no longer listed');
    }
    return [...out].map(([id, name]) => ({ id, name }));
  }

  /** Two or more ran in the shift: each line must say which. */
  get componentRequired(): boolean { return this.ranComponents.length >= 2; }

  /** The component column shows once the machine has components, or a line names one. */
  get showComponents(): boolean {
    return this.components.length > 0 || this.savedLines.some(l => l.component_id != null || !!l.component_name);
  }

  /** "Gear housing · 45-221 · Op 20" */
  componentLabel(c: QualityComponent): string {
    return [c.name, c.part_number && c.part_number !== c.name ? c.part_number : '', c.operation_number ? `Op ${c.operation_number}` : '']
      .filter(Boolean).join(' · ');
  }

  /** "Part 45-221 · Op 20" under a component's name in the reasons list, when it is still listed. */
  componentDetail(id: number | null | undefined): string {
    const c = this.components.find(x => x.id === id);
    if (!c) return '';
    return [c.part_number && c.part_number !== c.name ? `Part ${c.part_number}` : '', c.operation_number ? `Op ${c.operation_number}` : '']
      .filter(Boolean).join(' · ');
  }

  /** A new line is for the one component that ran, or the component of the line above it. */
  private blankLine(kind: QualityKind): QualityLine {
    const ran = this.ranComponents;
    const above = this.qualityLines[kind].at(-1)?.component_id ?? null;
    return { qty: '', reason: '', component_id: ran.length === 1 ? ran[0].id : above };
  }

  /** The dialog of one kind opens on that kind's lines; with none, on one empty line to type into. */
  openQualityEdit(kind: QualityKind = 'REJECT') {
    if (!this.auth.hasAction('quality', 'edit') || !this.dashboardData) return;
    this.editKind = kind;
    const mine = this.savedLines.filter(l => l.kind === kind)
      .map(l => ({ qty: l.qty, reason: l.reason || '', component_id: l.component_id ?? null }));
    this.qualityLines[kind] = [];   // a first empty line takes nothing from an earlier dialog
    this.qualityLines[kind] = mine.length ? mine : [this.blankLine(kind)];
    this.lineErrors[kind] = [];
    this.overProduced = false;
    this.qualitySaveError = '';
    this.editingQuality = true;
    this.cdr.detectChanges();
    this.focusLine(kind, 0);
  }

  addLine(kind: QualityKind) {
    if (this.qualityLines[kind].length >= MAX_QUALITY_LINES) return;
    this.qualityLines[kind].push(this.blankLine(kind));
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

  private focusLine(kind: QualityKind, index: number, field: 'qty' | 'comp' = 'qty') {
    document.getElementById(`qe-${kind}-${field}-${index}`)?.focus();
  }

  /** The parts on a kind's lines as typed so far (a line still blank or wrong counts as none). */
  lineTotal(kind: QualityKind): number {
    return this.qualityLines[kind].reduce((n, l) => n + (wholePart(l.qty) ?? 0), 0);
  }

  /** The other kind's parts as saved: this dialog does not change them. */
  savedTotal(kind: QualityKind): number {
    return this.savedLines.filter(l => l.kind === kind).reduce((n, l) => n + (Number(l.qty) || 0), 0);
  }

  /** The open dialog's lines as typed, with the other kind's saved parts. */
  get editTotal(): number {
    const other: QualityKind = this.editKind === 'REJECT' ? 'REWORK' : 'REJECT';
    return this.lineTotal(this.editKind) + this.savedTotal(other);
  }

  /** What is left good of what the shift made, with the lines as typed. */
  get acceptedAfter(): number | null {
    const produced = Number(this.dashboardData?.production?.produced);
    if (!Number.isFinite(produced) || produced <= 0) return null;
    return produced - this.editTotal;
  }

  /** The open dialog's words: "Rejected parts", its reason label… */
  get editing() { return this.kinds.find(k => k.key === this.editKind)!; }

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

  /** The open dialog's lines checked: an empty line is dropped; one with a reason
   *  needs its parts, and its component when two or more ran in the shift. */
  saveQualityEdit() {
    const kind = this.editKind;
    const mine: SavedQualityLine[] = [];
    let first: [number, 'qty' | 'comp'] | null = null;
    this.lineErrors[kind] = this.qualityLines[kind].map((l, i) => {
      const reason = String(l.reason ?? '').replace(/\s+/g, ' ').trim();
      const blank = (l.qty === '' || l.qty === null || l.qty === undefined) && !reason;
      if (blank) return '';
      const qty = wholePart(l.qty);
      const component = l.component_id ?? null;
      const [error, field]: [string, 'qty' | 'comp'] =
          qty === null || qty < 1 ? ['Enter how many parts: a whole number, 1 or more.', 'qty']
        : reason.length > 500 ? ['Use 500 characters or fewer for the reason.', 'qty']
        : this.componentRequired && component === null ? ['Choose which component these parts are from.', 'comp']
        : ['', 'qty'];
      if (error) { first ??= [i, field]; return error; }
      mine.push({ kind, qty: qty!, reason: reason || null, component_id: component });
      return '';
    });
    if (first) { this.focusLine(kind, first[0], first[1]); return; }
    /* The other kind's lines go as saved: the API changes only this kind's,
       and an API from before the two dialogs, which replaces every line,
       keeps them that way. */
    const other: QualityKind = kind === 'REJECT' ? 'REWORK' : 'REJECT';
    const kept: SavedQualityLine[] = this.savedLines.filter(l => l.kind === other)
      .map(l => ({ kind: other, qty: l.qty, reason: l.reason ?? null, component_id: l.component_id ?? null }));
    const lines = kind === 'REJECT' ? [...mine, ...kept] : [...kept, ...mine];
    const reject = lines.filter(l => l.kind === 'REJECT').reduce((n, l) => n + l.qty, 0);
    const rework = lines.filter(l => l.kind === 'REWORK').reduce((n, l) => n + l.qty, 0);
    const produced = Number(this.dashboardData?.production?.produced);
    this.overProduced = Number.isFinite(produced) && produced > 0 && reject + rework > produced;
    if (this.overProduced) return;
    this.saveQuality(kind, lines, reject, rework);
  }

  private saveQuality(kind: QualityKind, lines: SavedQualityLine[], reject: number, rework: number) {
    if (this.savingQuality || !this.auth.hasAction('quality', 'edit')) return;
    const machine = this.selectedMachine, shift = this.selectedShift, date = this.selectedDate;
    this.savingQuality = true; this.qualitySaveError = '';
    // the totals and joined reasons too, for an API before 8 Dec 2026 that reads only those
    const joined = (k: QualityKind) => [...new Set(lines.filter(l => l.kind === k && l.reason).map(l => l.reason!))].join('; ').slice(0, 500);
    this.saveSub = this.service.saveQuality({ machine_id: machine, shift_id: shift, date, kind, lines,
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
