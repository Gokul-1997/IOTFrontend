import { StoredImageDirective } from '../../shared/stored-image.directive';
import { Component, ViewChild, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { NgApexchartsModule, ChartComponent } from "ng-apexcharts";
import { QualityService } from './quality.service';
import { AuthService } from '../../core/services/auth.service';
import { ReportDateDirective, plantToday } from '../../shared/report-date.directive';
import { MetricHelpComponent } from '../../shared/metric-help/metric-help.component';
import { StateComponent } from '../../shared/state/state.component';
import { AutoApplyDirective } from '../../shared/auto-apply.directive';
import { Subscription, forkJoin, catchError, of } from 'rxjs';
import { SearchSelectDirective } from '../../shared/search-select.directive';
import { ConfirmService } from '../../shared/confirm/confirm.service';

/** A rejected or rework line: how many parts, and why (8 Dec 2026) — and, when
 *  the machine ran more than one component, which component they were. */
export type QualityKind = 'REJECT' | 'REWORK';
export interface QualityLine { qty: any; reason: string; component_id: number | null; }
export interface SavedQualityLine {
  kind: QualityKind; qty: number; reason: string | null; component_id?: number | null; component_name?: string | null;
}
/** A component a line can be for; `ran`: the machine ran it in the shift shown,
 *  and `made` the parts its jobs made in it (10 Dec 2026; null: no job for it). */
export interface QualityComponent {
  id: number; name: string; part_number: string | null; operation_number: string | null; ran: boolean; made?: number | null;
}
/** What the shift made (10 Dec 2026): in all, and with no job on record. */
export interface ShiftMade { started: boolean; live: boolean; total: number; without_job: number; }
/** A limit the lines break — the API's own checks, made before asking it. */
export interface QualityLimit {
  scope: 'not_started' | 'nothing_made' | 'component' | 'no_job' | 'shift';
  limit: number; entered: number; component_id?: number; component_ids?: number[];
}
/** One row of "parts made" in the dialog: a component that ran, or the parts made with no job. */
export interface MadeRow { key: string; label: string; made: number; used: number; }
/** The most lines of one kind a shift takes — the API's own limit. */
export const MAX_QUALITY_LINES = 30;
type LineField = 'qty' | 'reason' | 'comp';

@Component({
  selector: 'app-quality',
  standalone: true,
  imports: [StoredImageDirective, MetricHelpComponent, StateComponent, ReportDateDirective, AutoApplyDirective, CommonModule, FormsModule, RouterLink, NgApexchartsModule, SearchSelectDirective],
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
  /** Which field of a line its error is about, to mark and focus that one. */
  lineErrorField: Record<QualityKind, (LineField | '')[]> = { REJECT: [], REWORK: [] };
  /** A limit of the whole shift the lines break (the API refuses it too): said at the top of the dialog. */
  limitError = '';
  /** The lines were changed by someone else after this dialog opened (the API said so). */
  changedElsewhere = false;
  /** The version of the lines the dialog opened on, sent back with the save. */
  private editVersion: string | null = null;
  /** The lines as the dialog opened, to tell whether closing it loses anything. */
  private openedAs = '';
  /** Open this dialog again once the latest lines are loaded. */
  private reopenKind: QualityKind | null = null;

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
    public  auth: AuthService,
    private confirm: ConfirmService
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
        // "Load the latest" after someone else's change: the dialog opens again on their lines
        const again = this.reopenKind;
        this.reopenKind = null;
        if (again) this.openQualityEdit(again);
      },
      // a failed read must not leave the previous machine's figures up
      error: () => { this.reopenKind = null; this.dashboardData = null; this.loadState = 'error'; this.updateChart([]); this.cdr.detectChanges(); }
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

  /** A component that ran, as the dropdown lists it: with the parts it made, when known. */
  ranLabel(c: QualityComponent): string {
    return typeof c.made === 'number' ? `${this.componentLabel(c)} — ${c.made} made` : this.componentLabel(c);
  }

  /** "Part 45-221 · Op 20" under a component's name in the reasons list, when it is still listed. */
  componentDetail(id: number | null | undefined): string {
    const c = this.components.find(x => x.id === id);
    if (!c) return '';
    return [c.part_number && c.part_number !== c.name ? `Part ${c.part_number}` : '', c.operation_number ? `Op ${c.operation_number}` : '']
      .filter(Boolean).join(' · ');
  }

  /* ── what the shift made (10 Dec 2026, the user: "for one component, only as
     many rejected and rework parts as it made — equal or below") ── */

  /** The shift's parts as the API counted them; null from an API before 10 Dec 2026, or when it could not read them. */
  get made(): ShiftMade | null {
    const m = this.dashboardData?.made;
    return m && typeof m === 'object' && Number.isFinite(Number(m.total))
      ? { started: m.started !== false, live: !!m.live, total: Number(m.total), without_job: Math.max(0, Number(m.without_job) || 0) }
      : null;
  }

  /** The parts made in the shift, the most it can take: the API's count, or else the page's produced figure. */
  get madeTotal(): number | null {
    if (this.made) return this.made.total;
    const produced = Number(this.dashboardData?.production?.produced);
    return Number.isFinite(produced) ? produced : null;
  }

  /** A later shift than now: nothing made yet, so nothing to record. */
  get notStarted(): boolean { return this.made?.started === false; }
  /** The shift has run but no part is on record. */
  get nothingMade(): boolean { return !!this.made && this.made.started && this.made.total <= 0; }
  /** New lines only where parts were made. */
  get canAddLines(): boolean { return !this.notStarted && !this.nothingMade; }
  /** Something to save: new lines can be added, or lines are (or were) there to change or remove. */
  get canSave(): boolean {
    return this.canAddLines || this.qualityLines[this.editKind].length > 0 || this.savedLines.some(l => l.kind === this.editKind);
  }

  /** What a dropdown option can take: a component that made nothing, or one with no job when every
   *  part was made on a job, takes none — unless the line already has it (a line saved before). */
  optionDisabled(c: QualityComponent, line: QualityLine): boolean {
    if (!this.made || line.component_id === c.id) return false;
    return c.ran ? c.made === 0 : this.ranComponents.length > 0 && this.made.without_job <= 0;
  }

  /** The machine's other components, labelled by what they can take. */
  get otherGroupLabel(): string {
    if (!this.ranComponents.length) return 'Components of this machine';
    if (!this.made) return 'Other components of this machine';
    const w = this.made.without_job;
    return w > 0 ? `No job in this shift — ${w} ${w === 1 ? 'part' : 'parts'} made with no job` : 'No job in this shift — none to choose';
  }

  /** The lines after this dialog's save: the other kind as saved, and this one's as typed (a line still wrong counts as none). */
  private linesAfter(kind: QualityKind): SavedQualityLine[] {
    const other: QualityKind = kind === 'REJECT' ? 'REWORK' : 'REJECT';
    const typed: SavedQualityLine[] = [];
    for (const l of this.qualityLines[kind]) {
      const qty = wholePart(l.qty);
      if (qty !== null && qty >= 1) typed.push({ kind, qty, reason: null, component_id: l.component_id ?? null });
    }
    return [...this.savedLines.filter(l => l.kind === other), ...typed];
  }

  /** "Gear housing: 3 of the 12 it made", for each component that ran, and the parts made with no job. */
  get madeRows(): MadeRow[] {
    const made = this.made;
    const ran = this.ranComponents;
    // nothing made yet: the warning above says so, a table of noughts adds nothing
    if (!made || !this.canAddLines || !ran.length || !this.editingQuality) return [];
    const after = this.linesAfter(this.editKind);
    const used = (test: (l: SavedQualityLine) => boolean) => after.reduce((n, l) => n + (test(l) ? Number(l.qty) || 0 : 0), 0);
    const ranIds = new Set(ran.map(c => c.id));
    const rows: MadeRow[] = ran.map(c => ({ key: `c${c.id}`, label: this.componentLabel(c), made: c.made ?? 0, used: used(l => l.component_id === c.id) }));
    const offJob = used(l => l.component_id != null && !ranIds.has(l.component_id));
    if (made.without_job > 0 || offJob > 0) rows.push({ key: 'no-job', label: 'Made with no job started', made: made.without_job, used: offJob });
    return rows;
  }

  /**
   * The first limit `mine` (this dialog's lines) breaks, with the other kind as
   * saved — the API's own rule: in all no more than the shift made; for a
   * component that ran, no more than it made; for components with no job in
   * the shift, together no more than what was made with no job. A limit
   * already broken before (lines saved before these checks) stops only a
   * change that makes it worse.
   */
  private limitProblem(mine: SavedQualityLine[]): QualityLimit | null {
    const other: QualityKind = this.editKind === 'REJECT' ? 'REWORK' : 'REJECT';
    const after = [...this.savedLines.filter(l => l.kind === other), ...mine];
    const before = this.savedLines;
    const count = (lines: SavedQualityLine[], test: (l: SavedQualityLine) => boolean) =>
      lines.reduce((n, l) => n + (test(l) ? Number(l.qty) || 0 : 0), 0);
    const broken = (test: (l: SavedQualityLine) => boolean, limit: number) => {
      const entered = count(after, test);
      return entered > limit && entered > count(before, test) ? entered : null;
    };
    const any = () => true;
    const made = this.made;
    if (!made) {
      // an API before 10 Dec 2026: the shift's produced figure, when there is one
      const produced = this.madeTotal;
      const total = count(after, any);
      return produced !== null && produced > 0 && total > produced ? { scope: 'shift', limit: produced, entered: total } : null;
    }
    if (!made.started || made.total <= 0) {
      const entered = broken(any, 0);
      return entered === null ? null : { scope: made.started ? 'nothing_made' : 'not_started', limit: 0, entered };
    }
    const ranIds = new Set<number>();
    for (const c of this.ranComponents) {
      ranIds.add(c.id);
      const entered = broken(l => l.component_id === c.id, c.made ?? 0);
      if (entered !== null) return { scope: 'component', component_id: c.id, limit: c.made ?? 0, entered };
    }
    const offJob = (l: SavedQualityLine) => l.component_id != null && !ranIds.has(l.component_id);
    const offJobEntered = broken(offJob, made.without_job);
    if (offJobEntered !== null) {
      return { scope: 'no_job', component_ids: [...new Set(after.filter(offJob).map(l => l.component_id!))], limit: made.without_job, entered: offJobEntered };
    }
    const total = broken(any, made.total);
    return total === null ? null : { scope: 'shift', limit: made.total, entered: total };
  }

  /** A component's name for a message: as listed, or as saved on a line. */
  private nameOf(id: number): string {
    return this.components.find(c => c.id === id)?.name
      || this.savedLines.find(l => l.component_id === id)?.component_name
      || 'A component';
  }

  /** The limit broken, in words, with its figures — the API says the same. */
  limitMessage(p: QualityLimit): string {
    const made = this.made?.live ? 'made so far in this shift' : 'made in this shift';
    const parts = (n: number) => `${n} ${n === 1 ? 'part' : 'parts'}`;
    switch (p.scope) {
      case 'not_started': return NOT_STARTED;
      case 'nothing_made': return NOTHING_MADE;
      case 'component':
        return `${this.nameOf(p.component_id!)}: ${p.entered} rejected and rework parts, but only ${p.limit} ${p.limit === 1 ? 'was' : 'were'} ${made}.`;
      case 'no_job': {
        const ids = p.component_ids || [];
        const who = ids.map(id => this.nameOf(id)).join(', ');
        const it = ids.length === 1 ? 'it' : 'them';
        return p.limit > 0
          ? `${who}: no job was started for ${it} in this shift. Only the ${parts(p.limit)} made with no job on record can be rejected or reworked for ${it} — ${p.entered} entered.`
          : `${who}: no job was started for ${it} in this shift, so no parts of ${it} are on record. Choose the component that ran.`;
      }
      default:
        return `Rejected and rework parts (${p.entered}) are more than the ${parts(p.limit)} ${made}. Check the quantities.`;
    }
  }

  readonly notStartedText = NOT_STARTED;
  readonly nothingMadeText = NOTHING_MADE;

  /** A new line is for the one component that ran, or the component of the line above it. */
  private blankLine(kind: QualityKind): QualityLine {
    const ran = this.ranComponents;
    const above = this.qualityLines[kind].at(-1)?.component_id ?? null;
    return { qty: '', reason: '', component_id: ran.length === 1 ? ran[0].id : above };
  }

  /** The dialog of one kind opens on that kind's lines; with none, on one empty line to type into
   *  (none at all where nothing can be recorded: a shift not started, or one that made nothing). */
  openQualityEdit(kind: QualityKind = 'REJECT') {
    if (!this.auth.hasAction('quality', 'edit') || !this.dashboardData) return;
    this.editKind = kind;
    const mine = this.savedLines.filter(l => l.kind === kind)
      .map(l => ({ qty: l.qty, reason: l.reason || '', component_id: l.component_id ?? null }));
    this.qualityLines[kind] = [];   // a first empty line takes nothing from an earlier dialog
    this.qualityLines[kind] = mine.length ? mine : this.canAddLines ? [this.blankLine(kind)] : [];
    this.lineErrors[kind] = [];
    this.lineErrorField[kind] = [];
    this.limitError = '';
    this.qualitySaveError = '';
    this.changedElsewhere = false;
    this.editVersion = this.dashboardData?.versions?.[kind] ?? null;
    this.openedAs = this.linesKey(kind);
    this.editingQuality = true;
    this.cdr.detectChanges();
    if (this.qualityLines[kind].length) this.focusLine(kind, 0);
  }

  addLine(kind: QualityKind) {
    if (this.qualityLines[kind].length >= MAX_QUALITY_LINES || !this.canAddLines) return;
    this.qualityLines[kind].push(this.blankLine(kind));
    this.cdr.detectChanges();
    this.focusLine(kind, this.qualityLines[kind].length - 1);
  }

  removeLine(kind: QualityKind, index: number) {
    this.qualityLines[kind].splice(index, 1);
    this.lineErrors[kind].splice(index, 1);
    this.lineErrorField[kind].splice(index, 1);
    this.cdr.detectChanges();
    // focus stays in the section: the line that took this one's place, or the one before, or Add
    // (where no new line can be added, Save: removing the last line is saved from there)
    const left = this.qualityLines[kind].length;
    if (left) this.focusLine(kind, Math.min(index, left - 1));
    else (document.getElementById(`qe-${kind}-add`) ?? document.querySelector<HTMLElement>('.ui-dialog button[type="submit"]'))?.focus();
  }

  private focusLine(kind: QualityKind, index: number, field: LineField = 'qty') {
    document.getElementById(`qe-${kind}-${field}-${index}`)?.focus();
  }

  /** Is this field of the line the one its error is about? */
  fieldInvalid(kind: QualityKind, index: number, field: LineField): boolean {
    return !!this.lineErrors[kind][index] && this.lineErrorField[kind][index] === field;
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

  /** What is left good of what the shift made, with the lines as typed (negative: more than made). */
  get acceptedAfter(): number | null {
    const made = this.madeTotal;
    if (made === null || made <= 0) return null;
    return made - this.editTotal;
  }

  /** The open dialog's words: "Rejected parts", its reason label… */
  get editing() { return this.kinds.find(k => k.key === this.editKind)!; }

  /** The lines of a kind as typed, to compare with how the dialog opened. */
  private linesKey(kind: QualityKind): string {
    return JSON.stringify(this.qualityLines[kind].map(l =>
      [String(l.qty ?? '').trim(), String(l.reason ?? '').replace(/\s+/g, ' ').trim(), l.component_id ?? null]));
  }

  /** Something typed that closing would lose. */
  get editDirty(): boolean { return this.editingQuality && this.linesKey(this.editKind) !== this.openedAs; }

  /** Close the dialog; with changes typed, only once the person says to drop them. */
  async closeQualityEdit() {
    if (this.savingQuality) return;
    if (this.editDirty) {
      const drop = await this.confirm.ask({
        title: `Discard the changes to ${this.editing.title.toLowerCase()}?`,
        message: 'The lines you typed have not been saved.',
        confirmText: 'Discard changes', cancelText: 'Keep editing', tone: 'danger', icon: 'edit_off'
      });
      if (!drop) return;
    }
    this.editingQuality = false;
    this.qualitySaveError = '';
    this.cdr.detectChanges();
  }

  /** Someone else changed these lines: drop the dialog's copy and open it again on theirs. */
  loadLatest() {
    if (this.savingQuality) return;
    this.reopenKind = this.editKind;
    this.editingQuality = false;
    this.qualitySaveError = '';
    this.changedElsewhere = false;
    this.loadDashboard();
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

  /**
   * The open dialog's lines checked before anything is sent (10 Dec 2026: the
   * same checks the API makes). An empty line is dropped. Every other line
   * needs its parts, its reason in words, its component when two or more ran,
   * and no twin (the same reason for the same component is one line). Then the
   * parts: no more than were made — for each component, and in all.
   */
  saveQualityEdit() {
    const kind = this.editKind;
    const mine: SavedQualityLine[] = [];
    const rows: number[] = [];                 // the dialog line of each in `mine`
    const seen = new Map<string, number>();
    let first: [number, LineField] | null = null;
    const fields: (LineField | '')[] = [];
    this.limitError = '';
    this.lineErrors[kind] = this.qualityLines[kind].map((l, i) => {
      const reason = String(l.reason ?? '').replace(/\s+/g, ' ').trim();
      const blank = (l.qty === '' || l.qty === null || l.qty === undefined) && !reason;
      fields[i] = '';
      if (blank) return '';
      const qty = wholePart(l.qty);
      const component = l.component_id ?? null;
      const twin = `${component ?? ''}|${reason.toLocaleLowerCase('en-IN')}`;
      const [error, field]: [string, LineField] =
          qty === null || qty < 1 ? ['Enter how many parts: a whole number, 1 or more.', 'qty']
        : !reason ? ['Enter the reason for these parts.', 'reason']
        : reason.length < 2 || !/\p{L}/u.test(reason) ? ['Write the reason in words, e.g. “Hole oversize”.', 'reason']
        : reason.length > 500 ? ['Use 500 characters or fewer for the reason.', 'reason']
        : this.componentRequired && component === null ? ['Choose which component these parts are from.', 'comp']
        : seen.has(twin) ? [`Line ${seen.get(twin)! + 1} has the same reason for the same component: put these parts on that line.`, 'qty']
        : ['', 'qty'];
      if (error) { first ??= [i, field]; fields[i] = field; return error; }
      seen.set(twin, i);
      mine.push({ kind, qty: qty!, reason, component_id: component });
      rows.push(i);
      return '';
    });
    this.lineErrorField[kind] = fields;
    if (first) { this.focusLine(kind, first[0], first[1]); return; }

    // no more than were made: a component's limit is said on its first line, the shift's at the top
    const problem = this.limitProblem(mine);
    if (problem) {
      const message = this.limitMessage(problem);
      const at = problem.scope === 'component' ? mine.findIndex(l => l.component_id === problem.component_id)
        : problem.scope === 'no_job' ? mine.findIndex(l => l.component_id != null && problem.component_ids!.includes(l.component_id))
        : -1;
      if (at >= 0) {
        this.lineErrors[kind][rows[at]] = message;
        this.lineErrorField[kind][rows[at]] = 'qty';
        this.focusLine(kind, rows[at]);
      } else {
        this.limitError = message;
        if (rows.length) this.focusLine(kind, rows[0]);
      }
      return;
    }

    /* The other kind's lines go as saved: the API changes only this kind's,
       and an API from before the two dialogs, which replaces every line,
       keeps them that way. */
    const other: QualityKind = kind === 'REJECT' ? 'REWORK' : 'REJECT';
    const kept: SavedQualityLine[] = this.savedLines.filter(l => l.kind === other)
      .map(l => ({ kind: other, qty: l.qty, reason: l.reason ?? null, component_id: l.component_id ?? null }));
    const lines = kind === 'REJECT' ? [...mine, ...kept] : [...kept, ...mine];
    const reject = lines.filter(l => l.kind === 'REJECT').reduce((n, l) => n + l.qty, 0);
    const rework = lines.filter(l => l.kind === 'REWORK').reduce((n, l) => n + l.qty, 0);
    this.saveQuality(kind, lines, reject, rework);
  }

  private saveQuality(kind: QualityKind, lines: SavedQualityLine[], reject: number, rework: number) {
    if (this.savingQuality || !this.auth.hasAction('quality', 'edit')) return;
    const machine = this.selectedMachine, shift = this.selectedShift, date = this.selectedDate;
    this.savingQuality = true; this.qualitySaveError = ''; this.changedElsewhere = false;
    // the totals and joined reasons too, for an API before 8 Dec 2026 that reads only those
    const joined = (k: QualityKind) => [...new Set(lines.filter(l => l.kind === k && l.reason).map(l => l.reason!))].join('; ').slice(0, 500);
    this.saveSub = this.service.saveQuality({ machine_id: machine, shift_id: shift, date, kind, lines,
      ...(this.editVersion ? { version: this.editVersion } : {}),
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
        // 409: someone else saved these lines meanwhile — theirs are loaded on request, never overwritten
        this.changedElsewhere = error?.status === 409 || error?.error?.code === 'QUALITY_CHANGED';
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

const NOT_STARTED = 'This shift has not started yet: rejected and rework parts can be recorded once it has made parts.';
const NOTHING_MADE = 'No parts are recorded as made on this machine in this shift, so none can be rejected or reworked. '
  + 'If parts were made, check that the machine is connected and counting its parts.';
