import { ChangeDetectionStrategy, ChangeDetectorRef, Component, NgZone, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { EMPTY, Subject, Subscription, distinctUntilChanged, map, merge, switchMap, takeUntil } from 'rxjs';
import { visibleRefresh } from '../../../shared/visible-refresh';
import { NO_PERSON, StoredImageDirective } from '../../../shared/stored-image.directive';
import { initialsOf, isPerson } from '../../../shared/initials';
import { PhotoViewerService } from '../../../shared/photo-viewer/photo-viewer.service';
import { BackService } from '../../../core/services/back.service';
import { DashboardService } from '../dashboard.service';
import { ChartsService } from '../../charts/charts.service';
import { SocketService } from '../../../core/services/socket.service';
import { AuthService } from '../../../core/services/auth.service';
import { ProductionChartComponent, HourlyReading } from './production-chart.component';
import { ShiftTimelineComponent } from './shift-timeline.component';
import { SpindlePanelComponent } from './spindle-panel.component';
import { MetricHelpComponent } from '../../../shared/metric-help/metric-help.component';
import { MatIconModule } from '@angular/material/icon';
import { MachineSwitcherComponent } from './machine-switcher.component';
import { CycleTimePanelComponent } from './cycle-time-panel.component';

/* ─────────────────────────────────────────
   SOCKET  → machine_status, rpm, feed_rate ONLY
             instant live needle updates

   API 30s → run_time, idle_time, utilization,
             achieved_qty, target_qty, oee,
             quality, production data
───────────────────────────────────────── */

const POLL_MS = 30_000;
const SOCKET_FRESH_MS = 45_000;
const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

/** The last downtime reason booked on the machine this shift, as the API sends it (7 Dec 2026). */
interface LastDowntime {
  reason: { code: string | null; name: string; category: string | null } | null;
  started_at: string; ended_at: string | null; source: 'controller' | 'manual'; entered_by: string | null;
}
/** The chip beside a stopped machine's status. */
export interface StopReason { name: string; when: string; current: boolean; detail: string; }

/** Numeric sensors may be absent. Keep missing data distinct from a measured zero. */
export function reading(value: unknown): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function durationSeconds(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value))) return reading(value);
  const match = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(String(value));
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0) : null;
}

/** Spindle load uses a 0–150 % comparison; a reading above 100 % is an overload. */
export const LOAD_MAX = 150;

@Component({
  standalone: true,
  selector: 'app-live',
  imports: [CommonModule, RouterModule, MatIconModule, ProductionChartComponent, ShiftTimelineComponent, SpindlePanelComponent, MetricHelpComponent, MachineSwitcherComponent, StoredImageDirective, CycleTimePanelComponent],
  templateUrl: './live.component.html',
  styleUrl: './live.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LiveComponent implements OnInit, OnDestroy {
  private destroy$ = new Subject<void>();
  private refresh$ = new Subject<void>();
  private hourlyRequest?: Subscription;
  private clockInterval?: ReturnType<typeof setInterval>;
  private socketFields = new Map<string, number>();
  private unsubscribeLive?: () => void;

  machineId = 0;
  machine: any = {};
  operator: any = {};
  job: any = {};
  oee: any = {};
  shift: any = {};
  quality: any = {};
  power: any = {};
  production: any = {};
  runTime: string | number | null = null;
  idleTime: string | number | null = null;
  liveStatus = 'UNKNOWN';
  liveMode = '';
  liveSpindleLoad: number | null = null;
  liveFeed: number | null = null;
  /** When the live feed last brought load and feed (ms; 0 = not yet) — the spindle panel's "as of". */
  liveAt = 0;
  livePartCount: number | null = null;
  alarmActive = false;
  /** Open alarms on this machine (code, text, since when), from the API; the socket carries only the flag. */
  activeAlarms: any[] = [];
  loading = true;
  loadError = false;
  lastUpdated: Date | null = null;
  currentTime = '';
  currentDateStr = '';
  hourlyDate = '';
  hourly: HourlyReading[] = [];
  hourlyLoading = false;
  hourlyError = false;
  /* The readings called out around the machine. Spindle load passes 100%
     on an overload; feed is the actual feed in mm/min, its bar drawn on
     0–6,000, which holds almost all cutting. The spindle panel beside the
     machine has the full story: units, when each was read, and the trend. */
  readonly FEED_SCALE = 6000;
  readonly spindleText = (v: number | null) => (v === null ? '--' : `${Math.round(v)}%`);
  readonly number = reading;

  /* The operator's photo, or initials; a click on the operator's or the machine's
     photo shows it in full, in the one photo viewer every page uses. */
  readonly noPerson = NO_PERSON;
  readonly initialsOf = initialsOf;
  readonly isPerson = isPerson;

  /** The machine's number as the page shows it (the API sends it as `name`). */
  get machineName(): string {
    return String(this.machine?.machine_serial_no || this.machine?.name || '');
  }

  viewOperatorPhoto(): void {
    const id = String(this.operator?.employee_id ?? '').trim();
    this.photos.open({ kind: 'person', src: this.operator?.photo_url, title: this.operator?.operator_name,
                       subtitle: id && id !== '--' ? `ID ${id}` : null });
  }

  viewMachinePhoto(): void {
    this.photos.open({ kind: 'machine', src: this.machine?.image_url || this.machine?.image, title: this.machineName });
  }

  /* ── Why a stopped machine is stopped ── */
  private controllerDowntimeValue: number | null = null;
  private controllerDowntimeAt = 0;
  private controllerReasonNames = new Map<number, string>();
  private controllerReasonKinds = new Map<number, string>();
  /** The last downtime reason booked this shift, from the API. */
  lastDowntime: LastDowntime | null = null;
  get controllerDowntimeReason(): string | null {
    const signal = this.controllerDowntimeSignal;
    return signal === null ? null : this.controllerReasonNames.get(signal) || null;
  }

  /**
   * The small chip beside a stopped machine's status: the reason its
   * controller reports now, else the last one booked this shift — entered on
   * the controller or on the Downtime page. Nothing while it runs.
   */
  get stopReason(): StopReason | null {
    if (this.liveStatus === 'RUNNING' || this.liveStatus === 'UNKNOWN') return null;
    const last = this.lastDowntime;
    const lastName = last?.reason?.name?.trim() || '';
    const at = (iso: string | null) => (iso && Number.isFinite(Date.parse(iso)) ? clock.format(new Date(iso)) : '');
    const kind = (c: string | null | undefined) => (c ? c.charAt(0) + c.slice(1).toLowerCase() + ' · ' : '');

    const live = this.controllerDowntimeReason;
    if (live) {
      const signal = this.controllerDowntimeSignal;
      // the event the same reason has been running in, for its start
      const since = last && !last.ended_at && lastName === live ? at(last.started_at) : '';
      return { name: live, when: since ? `since ${since}` : 'now', current: true,
               detail: `${kind(this.controllerReasonKinds.get(signal!))}from the machine, code ${signal}` };
    }
    if (!last || !lastName) return null;
    const by = last.source === 'controller' ? `from the machine${last.reason?.code ? ', code ' + last.reason.code : ''}`
      : last.entered_by ? `entered by ${last.entered_by}` : 'entered on the Downtime page';
    if (!last.ended_at) {
      return { name: lastName, when: `since ${at(last.started_at)}`, current: true, detail: `${kind(last.reason?.category)}${by}` };
    }
    const span = `${at(last.started_at)} – ${at(last.ended_at)}`;
    return { name: lastName, when: span, current: false, detail: `${kind(last.reason?.category)}${by} · ${span}` };
  }

  /** Raw controller signal only; a reason requires the PLC's configured mapping. */
  get controllerDowntimeSignal(): number | null {
    const age = Date.now() - this.controllerDowntimeAt;
    return this.liveStatus === 'OFFLINE' || this.liveStatus === 'UNKNOWN' ||
      !this.controllerDowntimeAt || age < 0 || age > 60_000 ? null : this.controllerDowntimeValue;
  }

  private setControllerDowntime(value: unknown, observedAt: unknown): void {
    this.controllerDowntimeValue = typeof value === 'number' && Number.isFinite(value) && value !== 0 ? value : null;
    // Socket timestamps are event seconds; the API may provide the same
    // epoch clock or a database ISO timestamp. Invalid clocks remain unknown.
    const at = typeof observedAt === 'number' ? observedAt * 1000 :
      typeof observedAt === 'string' ? Date.parse(observedAt) : NaN;
    this.controllerDowntimeAt = Number.isFinite(at) ? at : 0;
  }

  constructor(
    private route: ActivatedRoute,
    private dashboardService: DashboardService,
    private socketService: SocketService,
    private zone: NgZone,
    private cdr: ChangeDetectorRef,
    public auth: AuthService,
    private chartsService: ChartsService,
    private photos: PhotoViewerService,
    private backTo: BackService
  ) {}

  /** Back to the page the person came from; the Live Dashboard when they opened this one directly.
   *  A click with a modifier key, or the middle button, opens the Live Dashboard as a link would. */
  goBack(event: MouseEvent): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.backTo.back('/dashboard');
  }

  ngOnInit(): void {
    // REST remains available even when the independent socket cannot connect.
    void this.socketService.connect().catch(() => {});
    const plantId = this.auth.getUser()?.plant_id;
    if (plantId) this.socketService.joinPlant(plantId);
    this.unsubscribeLive = this.socketService.onMachineUpdate((data: any) => this.handleSocket(data));

    // Angular can reuse this component when moving directly between machine URLs.
    this.route.paramMap.pipe(
      map(params => Number(params.get('id'))), distinctUntilChanged(),
      switchMap(id => {
        this.resetMachine(id);
        if (!Number.isInteger(id) || id <= 0) {
          this.loading = false;
          this.loadError = true;
          return EMPTY;
        }
        // paused while the tab is hidden, asked again when it returns or the live link comes back
        return visibleRefresh(() => this.dashboardService.getMachineDetail(id), POLL_MS, merge(this.refresh$, this.socketService.connected$), () => {
          this.loading = false;
          this.loadError = true;
          this.cdr.markForCheck();
        });
      }), takeUntil(this.destroy$)
    ).subscribe(res => this.applyApiData(res));

    const tick = () => {
      if (document.hidden) return;
      const now = new Date();
      this.currentTime = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
      this.currentDateStr = now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
      this.cdr.markForCheck();
    };
    tick();
    this.clockInterval = setInterval(tick, 1000);
  }

  private resetMachine(id: number): void {
    this.hourlyRequest?.unsubscribe();
    this.machineId = id;
    // the server sends live updates only for the machines a page asks for
    if (Number.isInteger(id) && id > 0) this.socketService.setMachineScope('detail', [id]);
    this.machine = {}; this.operator = {}; this.job = {}; this.oee = {};
    this.shift = {}; this.quality = {}; this.power = {}; this.production = {};
    this.runTime = null; this.idleTime = null;
    this.liveStatus = 'UNKNOWN'; this.liveMode = '';
    this.liveSpindleLoad = null; this.liveFeed = null; this.liveAt = 0; this.livePartCount = null;
    this.alarmActive = false; this.activeAlarms = [];
    this.controllerDowntimeValue = null; this.controllerDowntimeAt = 0;
    this.controllerReasonNames.clear(); this.controllerReasonKinds.clear(); this.lastDowntime = null;
    this.socketFields.clear();
    this.loading = true; this.loadError = false; this.lastUpdated = null;
    this.hourly = []; this.hourlyLoading = false; this.hourlyError = false;
    this.hourlyDate = this.todayIST();
    this.cdr.markForCheck();
  }

  refresh(): void {
    if (this.machineId <= 0) return;
    this.loading = true;
    this.refresh$.next();
  }

  private applyApiData(res: any): void {
    const data = res?.data ?? res;
    this.loading = false;
    if (!data || Array.isArray(data) || typeof data !== 'object' || !data.machine) {
      this.loadError = true;
      this.cdr.markForCheck();
      return;
    }
    // a late answer for the machine shown before this one
    if (data.machine?.id != null && Number(data.machine.id) !== this.machineId) { this.cdr.markForCheck(); return; }
    this.loadError = false;
    const reason = data.live?.controller_downtime_reason;
    if (reason && Number.isSafeInteger(Number(reason.code)) && Number(reason.code) > 0 && typeof reason.name === 'string' && reason.name.trim()) {
      this.controllerReasonNames.set(Number(reason.code), reason.name.trim());
      if (typeof reason.category === 'string' && reason.category) this.controllerReasonKinds.set(Number(reason.code), reason.category);
    }
    // an API from before 7 Dec 2026 sends none
    this.lastDowntime = data.last_downtime && typeof data.last_downtime === 'object' ? data.last_downtime : null;
    this.machine = data.machine;
    this.operator = data.operator || {};
    this.job = data.job || {};
    this.oee = data.oee || {};
    this.shift = data.shift || {};
    this.quality = data.quality || {};
    this.power = data.power || {};
    this.production = data.production || {};
    this.runTime = data.production?.run_time ?? null;
    this.idleTime = data.production?.idle_time ?? null;

    // Counters from REST include reset offsets. Never replace them with raw socket counts.
    this.livePartCount = reading(data.live?.parts_count) ?? reading(this.job.achieved_qty);
    const live = data.live || {};
    const fresh = (field: string) => Date.now() - (this.socketFields.get(field) ?? 0) < SOCKET_FRESH_MS;
    if (!fresh('machine_status')) this.liveStatus = this.normalizeStatus(live.machine_status);
    if (!fresh('mode')) this.liveMode = live.mode || '';
    if (!fresh('alarm')) this.alarmActive = this.isAlarm(live.alarm);
    // which alarm it is always comes from the API
    this.activeAlarms = Array.isArray(live.active_alarms) ? live.active_alarms : [];
    if (!fresh('spindle_load')) this.liveSpindleLoad = reading(live.spindle_load);
    if (!fresh('feed_rate')) this.liveFeed = reading(live.feed_rate);
    if (!fresh('controller_downtime_value')) this.setControllerDowntime(live.controller_downtime_value, live.controller_downtime_observed_at);
    this.lastUpdated = new Date();
    this.loadHourly();
    this.cdr.markForCheck();
  }

  handleSocket(data: any): void {
    if (!data || Number(data.machine_id) !== this.machineId) return;
    this.zone.run(() => {
      for (const key of ['machine_status', 'mode', 'alarm', 'spindle_load', 'feed_rate', 'controller_downtime_value']) {
        if (data[key] !== undefined) this.socketFields.set(key, Date.now());
      }
      if (data.machine_status !== undefined) this.liveStatus = this.normalizeStatus(data.machine_status);
      if (data.mode !== undefined) this.liveMode = data.mode || '';
      if (data.alarm !== undefined) this.alarmActive = this.isAlarm(data.alarm);
      if (data.spindle_load !== undefined) { this.liveSpindleLoad = reading(data.spindle_load); this.liveAt = Date.now(); }
      if (data.feed_rate !== undefined) { this.liveFeed = reading(data.feed_rate); this.liveAt = Date.now(); }
      // every message carries the controller's downtime code: none (or 0) clears an earlier one
      this.setControllerDowntime(data.controller_downtime_value, data.controller_downtime_observed_at);
      if (data.energy !== undefined) this.power = { ...this.power, total_kwh: reading(data.energy) };
      this.cdr.markForCheck();
    });
  }

  get canViewHourly(): boolean {
    // Match the existing Charts page permission, including the legacy ADMIN role.
    const company = this.auth.getCompanyPermissions();
    const allowedByCompany = !company.length || company.some(p => p === 'page:charts' || p.startsWith('page:charts:'));
    return allowedByCompany && (this.auth.isAdmin() || this.auth.hasPermission('page:charts'));
  }

  loadHourly(): void {
    if (!this.canViewHourly || this.machineId <= 0) return;
    this.hourlyRequest?.unsubscribe();
    const date = this.todayIST();
    if (this.hourlyDate !== date) this.hourly = [];
    this.hourlyDate = date;
    this.hourlyLoading = true;
    // Daily history is explicitly labeled Today; do not mix an overnight shift with a calendar day.
    this.hourlyRequest = this.chartsService.getChartData({ machine_id: this.machineId, date }).pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        const rows = res?.data?.hourlyCount;
        this.hourly = Array.isArray(rows) ? rows.map(row => ({ hour: String(row.hour ?? ''), produced: reading(row.produced) })) : [];
        this.hourlyLoading = false;
        this.hourlyError = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.hourlyLoading = false;
        this.hourlyError = true;
        this.cdr.markForCheck();
      }
    });
  }

  private todayIST(): string { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); }
  private normalizeStatus(value: unknown): string {
    const status = String(value || 'UNKNOWN').toUpperCase();
    return ['RUNNING', 'IDLE', 'OFFLINE', 'ALARM'].includes(status) ? status : 'UNKNOWN';
  }
  private isAlarm(value: unknown): boolean { return value === true || value === 1 || value === '1' || value === 'true'; }
  /** The status pill's colour for a machine status. */
  statePill(status: string): string {
    return ({ RUNNING: 'run', IDLE: 'idle', ALARM: 'alarm' } as Record<string, string>)[status] || 'disc';
  }
  get displayStatus(): string { return this.alarmActive ? 'ALARM' : this.liveStatus; }
  /** The cockpit's lit state: an alarm outranks the status under it. */
  get stateClass(): string { return this.alarmActive ? 'alarm' : this.liveStatus.toLowerCase(); }
  get loadPercent(): number | null { return this.liveSpindleLoad === null ? null : Math.min(LOAD_MAX, this.liveSpindleLoad) / LOAD_MAX * 100; }
  get loadZone(): string {
    const v = this.liveSpindleLoad;
    return v === null ? 'none' : v > 100 ? 'bad' : v > 80 ? 'warn' : 'ok';
  }
  get loadWord(): string {
    return ({ none: 'No reading', ok: 'Normal', warn: 'High', bad: 'Overload' } as Record<string, string>)[this.loadZone];
  }
  /** No target yet (target_basis null) reads as none, not 0. */
  get target(): number | null { return this.job?.target_basis === null ? null : reading(this.job?.target_qty); }
  /** The target is an estimate: from the first cycle after Setting, or the configured cycle time. */
  get targetEstimate(): string | null {
    const basis = this.job?.target_basis;
    return basis === 'first_cycle_after_setting' ? 'Estimated from the first cycle after Setting'
      : basis === 'standard_cycle' ? 'Estimated from the configured cycle time' : null;
  }
  get attainment(): number | null { return this.target && this.livePartCount !== null ? this.livePartCount / this.target * 100 : null; }
  get remaining(): number | null { return this.target && this.livePartCount !== null ? Math.max(0, this.target - this.livePartCount) : null; }
  get overTarget(): number { return this.target && this.livePartCount !== null ? Math.max(0, this.livePartCount - this.target) : 0; }
  get recordedSeconds(): number { return (durationSeconds(this.runTime) ?? 0) + (durationSeconds(this.idleTime) ?? 0); }
  get runningShare(): number { return this.recordedSeconds ? (durationSeconds(this.runTime) ?? 0) / this.recordedSeconds * 100 : 0; }
  get timeComplete(): boolean { return durationSeconds(this.runTime) !== null && durationSeconds(this.idleTime) !== null; }
  get qualityTotal(): number | null {
    const accepted = reading(this.quality?.accepted), rejected = reading(this.quality?.rejected);
    return accepted !== null && rejected !== null ? accepted + rejected : null;
  }
  get acceptedShare(): number { return this.qualityTotal ? Number(this.quality.accepted) / this.qualityTotal * 100 : 0; }
  get oeeFactors(): { label: string; topic: string; value: number | null; color: string }[] {
    return [
      { label: 'Availability', topic: 'availability', value: reading(this.oee?.availability), color: 'var(--chart-blue)' },
      { label: 'Performance', topic: 'performance', value: reading(this.oee?.performance), color: 'var(--chart-violet)' },
      { label: 'Quality', topic: 'quality', value: reading(this.oee?.quality), color: 'var(--chart-green)' }
    ];
  }
  boundedPercent(value: unknown): number { return Math.max(0, Math.min(100, reading(value) ?? 0)); }
  formatDuration(value: unknown): string {
    const seconds = durationSeconds(value);
    if (seconds === null) return '—';
    const total = Math.floor(seconds);
    return `${String(Math.floor(total / 3600)).padStart(2, '0')}h ${String(Math.floor(total % 3600 / 60)).padStart(2, '0')}m ${String(total % 60).padStart(2, '0')}s`;
  }
  get setupTime(): string {
    const seconds = reading(this.production?.manual_seconds);
    if (seconds !== null) return this.formatDuration(seconds);
    const start = this.job?.setting_time_start, end = this.job?.setting_time_end;
    const delta = start && end ? (new Date(end).getTime() - new Date(start).getTime()) / 1000 : null;
    return this.formatDuration(delta);
  }
  ngOnDestroy(): void {
    this.destroy$.next(); this.destroy$.complete();
    this.hourlyRequest?.unsubscribe();
    this.unsubscribeLive?.();
    this.socketService.clearMachineScope('detail');
    clearInterval(this.clockInterval);
  }
}
