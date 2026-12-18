import { Component, OnInit, OnDestroy, OnChanges, SimpleChanges, Input, ChangeDetectorRef, inject, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject, Subscription, takeUntil, catchError, of, Subject as RxSubject, debounceTime, distinctUntilChanged } from 'rxjs';
import { PreventiveDashboardService } from './preventive-dashboard.service';
import { ToastService } from '../../core/services/toast.service';
import { AuthService } from '../../core/services/auth.service';
import { SkeletonComponent } from '../../shared/skeleton/skeleton';
import { MexaPagerComponent } from '../../shared/mexa-pager/mexa-pager';
import { DashPart, DashTab, DashViewHooks, DashViews, TileDrill } from '../../shared/dash-view/dash-view';
import { ConfirmService } from '../../shared/confirm/confirm.service';
import { SearchSelectDirective } from '../../shared/search-select.directive';
import { MEXA_TABLE } from '../../shared/table/mexa-table';
import { TableState, codes } from '../../shared/table/table-state';

const TABS: DashTab[] = [
  { key: 'breakdown', label: 'Breakdown', icon: 'build', parts: ['kpis', 'table'] }
];

@Component({
  selector: 'app-preventive-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, SkeletonComponent, MexaPagerComponent, SearchSelectDirective, ...MEXA_TABLE],
  templateUrl: './preventive-dashboard.component.html',
  styleUrl: './preventive-dashboard.component.scss'
})
export class PreventiveDashboardComponent implements OnInit, OnDestroy, OnChanges, DashViewHooks {
  /** "Are you sure?" in the app's own dialog, not the browser's confirm() box. */
  private readonly confirm = inject(ConfirmService);


  readonly views = new DashViews(this, TABS);
  @Input() machines: any[] = [];
  @Input() selectedMachine: number | null = null;
  readonly rulesEvaluated = output<void>();
  readonly fromDate = this.istDate(-6);
  readonly toDate = this.istDate(0);
  search       = '';
  page         = 1;
  limit = 10;

  /* ── state ── */
  /** The page's data, each part merged in as it arrives. */
  data: any = null;
  /** Something on screen is waiting for its data ("Updating…"). */
  get loading(): boolean { return this.views.loading; }
  errorMsg  = '';

  /* ── threshold rules ── */
  thresholds: any[] = [];

  /* The tables' headers (shared/table, 29 Oct 2026): the Breakdown tickets are paged
     by the API, which sorts and filters them; the alarm rules are all here. */
  readonly ticketTable = new TableState<any>([
    { key: 'ticket' },
    { key: 'machine', filter: 'list', options: () => (this.machines || []).map((m: any) => ({ value: m.machine_serial_no, label: m.machine_serial_no })) },
    { key: 'alarm' },
    { key: 'priority', filter: 'list', options: codes(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']) },
    { key: 'triggered' }, { key: 'due' },
    { key: 'status', filter: 'list', options: codes(['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']) },
    { key: 'age' }
  ], { mode: 'server', onChange: () => { this.page = 1; this.load(); } });
  readonly ruleTable = new TableState<any>([
    { key: 'scope', value: r => r.machine_serial_no || r.scope_machine || 'All machines', filter: 'list' },
    { key: 'alarm_type', value: r => r.alarm_type || 'Any', filter: 'list' },
    { key: 'threshold_count', type: 'number' }, { key: 'window_hours', type: 'number' }, { key: 'due_hours', type: 'number' },
    { key: 'priority', filter: 'list', label: v => v.charAt(0) + v.slice(1).toLowerCase() },
    { key: 'tickets_created', type: 'number' },
    { key: 'active', value: r => (r.is_active ? 'Active' : 'Off'), filter: 'list' }
  ]);
  showRules = false;
  get canViewRules(): boolean { return this.auth.hasAction('analytics-preventive', 'rules'); }
  get canEditRules(): boolean { return this.canViewRules && this.auth.hasAction('analytics-preventive', 'edit'); }
  get canDeleteRules(): boolean { return this.canViewRules && this.auth.hasAction('analytics-preventive', 'delete'); }
  get canManageCompanyRules(): boolean { return this.auth.isCompanyAdmin() || !this.auth.getUser().plant_id; }
  get canRunRules(): boolean {
    return this.auth.hasAction('analytics-preventive', 'generate') && this.canManageCompanyRules;
  }
  /** The rules were asked for (they are company-wide: once is enough until one changes). */
  private rulesAsked = false;
  private rulesSub = Subscription.EMPTY;
  savingRule = false;
  runningRules = false;
  editingRule = false;
  ruleForm: any = this.blankRule();

  private destroy$ = new Subject<void>();
  private search$  = new RxSubject<string>();

  constructor(
    private svc: PreventiveDashboardService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef,
    public auth: AuthService
  ) {}

  /* ── KPI tile → the records behind its number (shared/dash-view TileDrill) ── */
  readonly drill = new TileDrill<'open' | 'completed' | 'resolved' | 'raised'>('pvTickets', 'pvTicketsTitle');
  readonly drillLabels: Record<string, string> = {
    open:      'open Breakdown tickets',
    completed: 'completed Breakdown tickets',
    resolved:  'resolved Breakdown tickets — what the average resolution time is taken over',
    raised:    'every PM ticket'
  };

  openTile(kind: 'open' | 'completed'): void {
    this.drill.pick(kind);
    this.page = 1;
    this.load();
  }

  clearTile(): void { this.drill.clear(); this.page = 1; this.load(); }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['selectedMachine'] && !changes['selectedMachine'].firstChange) {
      this.page = 1;
      this.load();
    }
  }

  ngOnInit(): void {
    /* debounced so typing in the ticket search does not fire a request per
       keystroke against a paginated endpoint */
    this.search$
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(() => { this.page = 1; this.load(); });

    this.load();
  }

  ngOnDestroy(): void {
    this.views.cancel();
    this.destroy$.next();
    this.destroy$.complete();
  }

  onSearchInput(): void { this.search$.next(this.search); }

  reset(): void {
    this.search = '';
    this.drill.clear();
    this.ticketTable.reset();
  }

  /** From the shared pager: jump to a page, or change how many rows a page holds. */
  goTo(p: number): void { this.page = p; this.load(); }
  setLimit(n: number): void { this.limit = n || 10; this.page = 1; this.load(); }

  changePage(delta: number): void {
    const next = this.page + delta;
    if (next < 1 || next > (this.data?.tickets?.totalPages || 1)) return;
    this.page = next;
    this.load();
  }

  /** Bring what is on screen up to date with the filters; the other tab follows when it is opened. */
  load(): void {
    this.errorMsg = '';
    this.views.load();
    this.cdr.markForCheck();
  }

  /** A rule changed, or tickets were raised: every part loads again. */
  private reloadAll(): void {
    this.views.stale();
    this.load();
  }

  /* What each part depends on: the tiles and charts on the dates and the
     machine; the ticket list — the backlog, not bounded by the dates — on
     the machine, its search and its page. */
  partKeys(): Record<DashPart, string> {
    const window = JSON.stringify([this.fromDate, this.toDate, this.selectedMachine]);
    // a tile's narrowing is bounded by the dates, as the tiles are; the backlog is not
    const tile = this.drill.kind ? [this.drill.kind, this.fromDate, this.toDate] : null;
    return { kpis: window, charts: window, table: JSON.stringify([this.selectedMachine, this.search, tile, this.ticketTable.params(), this.page, this.limit]) };
  }

  fetchParts(parts: DashPart[]) {
    const table = parts.includes('table')
      ? { search: this.search, show: this.drill.kind || null, page: this.page, limit: this.limit, table: this.ticketTable.params() } : {};
    return this.svc.getPreventive({ from: this.fromDate, to: this.toDate, machine_id: this.selectedMachine, ...table, part: parts.join(',') })
      .pipe(takeUntil(this.destroy$));
  }

  applyParts(parts: DashPart[], res: any, err?: any): boolean {
    if (!res || res.status !== 'success' || !res.data) {
      this.errorMsg = err?.error?.message || (err ? 'Unable to load breakdown data.' : 'No breakdown data available.');
      this.cdr.markForCheck();
      return false;
    }
    const d = res.data;
    const next: any = { ...(this.data ?? {}) };
    if (parts.includes('kpis')) next.kpis = {
      critical_alarms: 0, critical_alarms_open: 0, pm_generated: 0, pm_open: 0,
      pm_completed: 0, pm_overdue: 0, avg_resolution_hours: null, resolved_count: 0, ...(d.kpis ?? {})
    };
    if (parts.includes('table')) next.tickets = { data: [], total: 0, page: 1, limit: this.limit, totalPages: 1, ...(d.tickets ?? {}) };
    this.data = next;
    if (parts.includes('table')) this.drill.revealIfAsked();
    this.cdr.markForCheck();
    return true;
  }

  /** The Alarm rules button: the rules are asked for when they are first shown, never on landing. */
  toggleRules(): void {
    if (!this.canViewRules) return;
    this.showRules = !this.showRules;
    this.ensureRules();
    this.cdr.markForCheck();
  }

  private ensureRules(): void {
    if (!this.canViewRules || !this.showRules || this.rulesAsked) return;
    this.rulesAsked = true;
    this.rulesSub.unsubscribe();
    this.rulesSub = this.svc.getThresholds()
      .pipe(takeUntil(this.destroy$), catchError(() => { this.rulesAsked = false; return of(null); }))
      .subscribe(res => {
        this.thresholds = res?.data ?? [];
        this.cdr.markForCheck();
      });
  }

  /** A rule was saved or deleted: the rules load again (they are on screen — that is where it happened). */
  private reloadRules(): void {
    this.rulesAsked = false;
    this.ensureRules();
  }

  blankRule() {
    return { alarm_type: '', machine_id: null, threshold_count: 3, window_hours: 24, due_hours: 48, priority: 'MEDIUM', is_active: true };
  }

  saveRule(): void {
    if (!this.canEditRules || this.savingRule) return;
    if (!this.canManageCompanyRules && !this.ruleForm.machine_id) {
      this.toast.error('Choose a machine for this rule');
      return;
    }
    if (!this.ruleForm.alarm_type?.trim()) {
      this.toast.error('Alarm name is required');
      return;
    }
    this.savingRule = true;
    this.cdr.markForCheck();
    this.svc.saveThreshold(this.ruleForm)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.savingRule = false;
          this.resetRule();
          this.toast.success('Rule saved');
          this.reloadRules();
          this.reloadAll();
        },
        error: err => {
          this.savingRule = false;
          this.cdr.markForCheck();
          this.toast.error(err?.error?.message || 'Could not save the rule');
        }
      });
  }

  async deleteRule(r: any): Promise<void> {
    if (!this.canDeleteRules || (!this.canManageCompanyRules && !r.machine_id)) return;
    const yes = await this.confirm.ask({
      title: `Delete the rule for "${r.alarm_type}"?`,
      message: 'Tickets it already raised are kept.',
      confirmText: 'Delete rule',
      icon: 'delete_forever'
    });
    if (!yes || !this.canDeleteRules) return;
    this.svc.deleteThreshold(r.id)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => { this.resetRule(); this.toast.success('Rule deleted'); this.reloadRules(); this.reloadAll(); },
        error: err => this.toast.error(err?.error?.message || 'Could not delete the rule')
      });
  }

  editRule(rule: any): void {
    if (!this.canEditRules || this.savingRule || !rule.is_active || (!this.canManageCompanyRules && !rule.machine_id)) return;
    const { machine_id, alarm_type, threshold_count, window_hours, due_hours, priority } = rule;
    this.ruleForm = { machine_id, alarm_type, threshold_count, window_hours, due_hours, priority, is_active: true };
    this.editingRule = true;
  }

  resetRule(): void {
    this.ruleForm = this.blankRule();
    this.editingRule = false;
  }

  runRules(): void {
    if (!this.canRunRules || this.runningRules) return;
    this.runningRules = true;
    this.svc.runEngine().pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        this.runningRules = false;
        this.toast.success(res?.message || 'Alarm rules evaluated');
        this.rulesEvaluated.emit();
        this.reloadRules();
        this.reloadAll();
        this.cdr.markForCheck();
      },
      error: err => {
        this.runningRules = false;
        this.toast.error(err?.error?.message || 'Could not run the alarm rules');
        this.cdr.markForCheck();
      }
    });
  }

  age(h: number | null | undefined): string {
    const n = Number(h || 0);
    return n < 24 ? `${n}h` : `${Math.floor(n / 24)}d ${n % 24}h`;
  }

  /** A date in plant time, `offset` days from today. The old helper
   *  converted back to UTC, so before 05:30 IST "today" was yesterday. */
  private istDate(offset: number): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })
      .format(new Date(Date.now() + offset * 86_400_000));
  }

  priorityBadge(p: string): string {
    switch (String(p).toUpperCase()) {
      case 'CRITICAL':
      case 'HIGH':   return 'mexa-badge-bad';
      case 'MEDIUM': return 'mexa-badge-warn';
      default:       return 'mexa-badge-good';
    }
  }

  statusBadge(s: string): string {
    switch (String(s).toUpperCase()) {
      case 'OPEN':        return 'mexa-badge-warn';
      case 'ASSIGNED':
      case 'IN_PROGRESS': return 'mexa-badge-violet';
      default:            return 'mexa-badge-info';
    }
  }

  /** IN_PROGRESS reads badly in a pill; the underscore is not for users. */
  statusWord(s: string): string {
    const v = String(s || '').toUpperCase();
    if (v === 'IN_PROGRESS') return 'In Progress';
    return v ? v.charAt(0) + v.slice(1).toLowerCase() : '--';
  }
}
