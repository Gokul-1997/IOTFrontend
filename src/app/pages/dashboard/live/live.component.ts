import { NO_PERSON, StoredImageDirective } from '../../../shared/stored-image.directive';
import { initialsOf, isPerson } from '../../../shared/initials';
import { PhotoViewerService } from '../../../shared/photo-viewer/photo-viewer.service';
import { BackService } from '../../../core/services/back.service';
import {
  Component,
  OnInit,
  OnDestroy,
  NgZone,
  ChangeDetectorRef,
  ChangeDetectionStrategy
} from '@angular/core';

import { ActivatedRoute, RouterModule } from '@angular/router';
import { NgApexchartsModule } from 'ng-apexcharts';
import { DashboardService } from '../dashboard.service';
import { SocketService } from '../../../core/services/socket.service';
import { AuthService } from '../../../core/services/auth.service';
import {
  Subject,
  distinctUntilChanged,
  map,
  switchMap,
  takeUntil
} from 'rxjs';
import { CommonModule } from '@angular/common';
import { visibleRefresh } from '../../../shared/visible-refresh';
import { SpindlePanelComponent } from './spindle-panel.component';
import { ShiftTimelineComponent } from './shift-timeline.component';
import { MetricHelpComponent } from '../../../shared/metric-help/metric-help.component';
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
const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

/** The last downtime reason booked on the machine this shift, as the API sends it (7 Dec 2026). */
interface LastDowntime {
  reason: { code: string | null; name: string; category: string | null } | null;
  started_at: string; ended_at: string | null; source: 'controller' | 'manual'; entered_by: string | null;
}
/** The chip beside a stopped machine's status. */
export interface StopReason { name: string; when: string; current: boolean; detail: string; }


@Component({
  standalone: true,
  selector: 'app-live',
  imports: [StoredImageDirective, MetricHelpComponent, NgApexchartsModule, CommonModule, RouterModule, SpindlePanelComponent, ShiftTimelineComponent, MachineSwitcherComponent, CycleTimePanelComponent],
  templateUrl: './live.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class LiveComponent implements OnInit, OnDestroy {

  private destroy$ = new Subject<void>();

  machineId!: number;

  /* ── Gauge scale constants (exposed for template) ── */

  /* ── API-owned state ── */
  machine:    any = {};
  operator:   any = {};
  /* the operator's photo, or initials (3 Dec 2026); a click on the operator's or the machine's
     photo shows it in full, in the one photo viewer every page uses */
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
    this.photos.open({ kind: 'machine', src: this.machine?.image, title: this.machineName });
  }
  job:        any = {};
  oee:        any = {};
  shift:      any = {};
  quality:    any = {};
  power:      any = {};
  production: any = {};

  runTime   = '00:00:00';
  idleTime  = '00:00:00';
  utilization = 0;

  /* ── Socket-owned state ── */
  liveStatus       = 'UNKNOWN';
  liveMode         = '';

  /* The alarm flag, kept apart from Running / Idle exactly as the machine
     list keeps it: a CNC in alarm usually stops, so its status reads IDLE
     while the alarm is on. This page used to show only the status, so a
     machine the list was flashing red read a plain "IDLE" here. */
  liveAlarm        = false;
  /** Open alarms on this machine (code, text, since when), from the API. */
  activeAlarms: any[] = [];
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
   * Why a stopped machine is stopped, in the small chip beside its status
   * (7 Dec 2026, the user: show the last downtime reason near "Idle"): the
   * reason its controller reports now, else the last one booked this shift —
   * entered on the controller or on the Downtime page. Nothing while it runs.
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
  /** When the socket last delivered for this machine (ms). While that is
   *  under a minute old the socket owns status, mode, spindle, feed and the
   *  alarm; after a minute's silence the 30 s poll takes them back — the
   *  same rule as the machine list, so the two pages cannot disagree. */
  private lastSocketMs = 0;
  private get socketLive(): boolean { return Date.now() - this.lastSocketMs < 60_000; }
  liveSpindleLoad  = 0;
  liveFeed         = 0;
  /** When the live feed last brought load and feed (ms; 0 = not yet) — the spindle panel's "as of". */
  liveAt           = 0;
  livePartCount    = 0;


  /* ── UI helpers ── */
  currentDate      = new Date();
  currentTime      = '';
  currentDateStr   = '';
  private clockInterval: any;

  /* ── Chart series ── */
  utilSeries:    number[] = [0];
  oeeSeries:     number[] = [0];
  timePieSeries: number[] = [0, 0];

  /* ── Chart configs ── */
  utilChart:    any;
  oeeChart:     any;
  timePieChart: any;

  constructor(
    private route:            ActivatedRoute,
    private dashboardService: DashboardService,
    private socketService:    SocketService,
    private zone:             NgZone,
    private cdr:              ChangeDetectorRef,
    public  auth:             AuthService,
    private photos:           PhotoViewerService,
    private backTo:           BackService
  ) {}

  /** Back to the page the person came from; the Live Dashboard when they opened this one directly.
   *  A click with a modifier key, or the middle button, opens the Live Dashboard as a link would. */
  goBack(event: MouseEvent): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.backTo.back('/dashboard');
  }

  /* ════════════════════════════════════════
     INIT
  ════════════════════════════════════════ */
  private unsubscribeLive?: () => void;
  refreshError = '';

  async ngOnInit(): Promise<void> {

    this.initCharts();

    /* ── Socket: connect, then join the plant room ──
       joinPlant() must wait for the connection or the join is ignored — but
       nothing else may wait on it. The socket is websocket-only; where that
       cannot connect (a proxy or firewall on the shop network, the server
       restarting) connect() rejects, and awaiting it here stopped ngOnInit
       before the poll below was set up: the page stayed empty, never
       refreshing. The 30 s poll is the floor; live updates are on top. */
    const user    = JSON.parse(localStorage.getItem('user') || '{}');
    const plantId = user?.plant_id;
    if (!plantId) console.warn('[SOCKET] ⚠ no plant_id in localStorage — cannot join room');
    this.socketService.connect()
      .then(() => { if (plantId) this.socketService.joinPlant(plantId); })
      .catch(err => console.warn('Live updates unavailable; refreshing every 30 s:', err?.message || err));

    // console.log(`[SOCKET] listening for machine_id: ${this.machineId}`);

    /* ── Socket → status + rpm + feed ONLY ── */
    this.unsubscribeLive = this.socketService.onMachineUpdate((data: any) => {
      this.handleSocket(data);
    });

    /* ── The machine, and its 30s API poll ──
       The name at the top opens another machine on this page: the route's
       :id changes and this component stays. Each machine starts clean, and
       the last one's poll stops — nothing of it can land under the new name. */
    this.route.paramMap.pipe(
      map(params => Number(params.get('id'))),
      distinctUntilChanged(),
      switchMap(id => {
        this.showMachine(id);
        return visibleRefresh(() => this.dashboardService.getMachineDetail(id), POLL_MS, this.socketService.connected$,
          () => { this.refreshError = 'Connection interrupted. Retrying automatically.'; this.cdr.markForCheck(); });
      }),
      takeUntil(this.destroy$))
      .subscribe((res: any) => { this.refreshError = ''; this.applyApiData(res); });

    /* ── Live clock (IST) ── */
    const tick = () => {
      if (document.hidden) return;
      const now = new Date();
      this.currentTime = now.toLocaleTimeString('en-IN', {
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hour12: true, timeZone: 'Asia/Kolkata'
      });
      this.currentDateStr = now.toLocaleDateString('en-IN', {
        day: '2-digit', month: 'short', year: 'numeric',
        timeZone: 'Asia/Kolkata'
      });
      this.cdr.markForCheck();
    };
    tick();
    this.clockInterval = setInterval(tick, 1000);
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    this.unsubscribeLive?.();
    this.socketService.clearMachineScope('detail');
    clearInterval(this.clockInterval);
  }

  /** A machine starts with nothing of the one shown before it. */
  private showMachine(id: number): void {
    this.machineId = id;
    this.socketService.setMachineScope('detail', [id]);
    this.machine = {}; this.operator = {}; this.job = {}; this.oee = {};
    this.shift = {}; this.quality = {}; this.power = {}; this.production = {};
    this.runTime = '00:00:00'; this.idleTime = '00:00:00'; this.utilization = 0;
    this.liveStatus = 'UNKNOWN'; this.liveMode = ''; this.liveAlarm = false; this.activeAlarms = [];
    this.controllerDowntimeValue = null; this.controllerDowntimeAt = 0;
    this.controllerReasonNames.clear(); this.controllerReasonKinds.clear(); this.lastDowntime = null;
    this.lastSocketMs = 0; this.liveSpindleLoad = 0; this.liveFeed = 0; this.liveAt = 0; this.livePartCount = 0;
    this.utilSeries = [0]; this.oeeSeries = [0]; this.timePieSeries = [0, 0];
    this.refreshError = '';
    this.cdr.markForCheck();
  }

  /* ════════════════════════════════════════
     API DATA
     ✅ Owns: run_time, idle_time, utilization,
              achieved_qty, target, oee, quality,
              production, operator, job
     ❌ Never touches: liveStatus, liveRPM, liveFeed
  ════════════════════════════════════════ */
  private applyApiData(res: any): void {

    const d = res?.data;
    if (!d) return;
    if (d.machine?.id != null && Number(d.machine.id) !== this.machineId) return;
    const reason = d.live?.controller_downtime_reason;
    if (reason && Number.isSafeInteger(Number(reason.code)) && Number(reason.code) > 0 && typeof reason.name === 'string' && reason.name.trim()) {
      this.controllerReasonNames.set(Number(reason.code), reason.name.trim());
      if (typeof reason.category === 'string' && reason.category) this.controllerReasonKinds.set(Number(reason.code), reason.category);
    }
    // an API from before 7 Dec 2026 sends none
    this.lastDowntime = d.last_downtime && typeof d.last_downtime === 'object' ? d.last_downtime : null;

    this.machine    = d.machine    || this.machine;
    this.operator   = d.operator  || this.operator;
    this.job        = d.job       || this.job;
    this.oee        = d.oee       || this.oee;
    this.shift      = d.shift     || this.shift;
    this.quality    = d.quality   || this.quality;
    this.power      = d.power     || this.power;
    this.production = d.production || this.production;

    /* Metric fields — API is source of truth */
    if (d.production) {
      this.runTime  = d.production.run_time  || this.runTime;
      this.idleTime = d.production.idle_time || this.idleTime;
    }

    /* Utilization: achieved/target × 100, capped at 100 */
    const target   = d.job?.target_qty   || 0;
    const achieved = d.job?.achieved_qty || 0;
    this.utilization = target > 0
      ? Math.min(Number(((achieved * 100) / target).toFixed(2)), 100)
      : 0;

    /* Seed live values from API.
       status/rpm/feed: the socket owns them while it is live (instant
                        updates); after a minute's silence this poll does.
       livePartCount:   API owns ALWAYS — socket sends raw counter which
                        doesn't include reset offsets, so would show wrong
                        values (e.g. 29 instead of 59 after a mid-shift reset).
                        30s API refresh is accurate enough for a part counter. */
    if (d.live) {
      if (!this.socketLive) {
        this.liveStatus      = d.live.machine_status || 'UNKNOWN';
        this.liveMode        = d.live.mode           || '';
        this.liveSpindleLoad = Number(d.live.spindle_load || 0);
        this.liveFeed        = Number(d.live.feed_rate    || 0);
        this.setControllerDowntime(d.live.controller_downtime_value,
          d.live.controller_downtime_observed_at);
      }

      // Always update from API — adjusted for mid-shift counter resets
      this.livePartCount = Number(d.live.parts_count || 0);

      /* Alarm: the socket owns the flag while it is live, as on the list;
         otherwise this poll does. Which alarm it is always comes from the
         API — the socket carries only the flag. */
      if (!this.socketLive) this.liveAlarm = d.live.alarm === true;
      this.activeAlarms = Array.isArray(d.live.active_alarms) ? d.live.active_alarms : [];
    }

    /* Update chart series */
    this.utilSeries = [this.utilization];
    this.oeeSeries  = [Math.min(Number(this.oee?.oee || 0), 100)];

    this.updateTimePie();
    this.currentDate = new Date();

    this.cdr.markForCheck();
  }

  /* ════════════════════════════════════════
     SOCKET → machine_status, rpm, feed_rate,
              parts_count (achieved_qty)
     ❌ run_time    → NOT touched (API owns)
     ❌ idle_time   → NOT touched (API owns)
     ❌ utilization → NOT touched (API owns)
  ════════════════════════════════════════ */
  handleSocket(data: any): void {

    // console.log('[SOCKET] raw message received:', data);

    /* Ensure Number comparison — socket payload may send id as string */
    if (Number(data.machine_id) !== this.machineId) {
      // console.log(`[SOCKET] ignored — machine_id ${data.machine_id} !== current ${this.machineId}`);
      return;
    }

    // console.log(`[SOCKET] ✅ matched machine ${this.machineId} — applying:`, {
    //   status:      data.machine_status,
    //   rpm:         data.rpm,
    //   feed_rate:   data.feed_rate,
    //   parts_count: data.parts_count,
    //   alarm:       data.alarm
    // });

    this.zone.run(() => {

      /* The socket is live for this machine: for the next minute the API
         poll leaves status, mode, spindle, feed and alarm to it */
      this.lastSocketMs = Date.now();

      /* ── Status + Mode ── */
      if (data.machine_status !== undefined) {
        this.liveStatus = data.machine_status;
      }
      if (data.mode !== undefined) {
        this.liveMode = data.mode || '';
      }
      this.setControllerDowntime(data.controller_downtime_value,
        data.controller_downtime_observed_at);

      /* ── Alarm flag — the same test the list applies to the same message ── */
      if (data.alarm !== undefined) {
        this.liveAlarm = data.alarm === true;
      }

      /* ── Spindle load, % of rated — past 100 is an overload ── */
      if (data.spindle_load !== undefined) {
        this.liveSpindleLoad = Number(data.spindle_load);
        this.liveAt = Date.now();
      }

      /* ── Feed rate, mm/min ── */
      if (data.feed_rate !== undefined) {
        this.liveFeed   = Number(data.feed_rate);
        this.liveAt = Date.now();
      }

      /* ── Energy → update total_kwh in real-time ── */
      if (data.energy != null) {
        this.power = {
          ...this.power,
          total_kwh: Number(Number(data.energy).toFixed(3))
        };
      }

      /* ── parts_count: API owns this (reset-adjusted) — socket skips ── */

      this.currentDate = new Date();
      this.cdr.markForCheck();

      // console.log('[SOCKET] cdr.markForCheck() called — UI should update');
    });
  }

  /* ════════════════════════════════════════
     TIME PIE
  ════════════════════════════════════════ */
  private updateTimePie(): void {

    const r     = this.timeToSec(this.runTime);
    const i     = this.timeToSec(this.idleTime);
    const total = r + i;

    if (total === 0) {
      this.timePieSeries = [0, 100];
      return;
    }

    this.timePieSeries = [
      Number(((r / total) * 100).toFixed(1)),
      Number(((i / total) * 100).toFixed(1))
    ];
  }

  private timeToSec(t: string): number {
    if (!t) return 0;
    const p = t.split(':').map(Number);
    return p[0] * 3600 + p[1] * 60 + (p[2] || 0);
  }

  /** "HH:MM:SS" → "06h 07m 00s" */
  formatDuration(t: string): string {
    if (!t) return '00h 00m 00s';
    const p = t.split(':').map(Number);
    const h = p[0] || 0;
    const m = p[1] || 0;
    const s = p[2] || 0;
    return `${String(h).padStart(2,'0')}h ${String(m).padStart(2,'0')}m ${String(s).padStart(2,'0')}s`;
  }

  get setupTime(): string {
    // Primary: MANUAL-mode seconds accumulated this shift (from production_hourly)
    const manualSec = Number((this.production as any)?.manual_seconds || 0);
    if (manualSec > 0) {
      // seconds as h:m:s — the bare number read as 3,725 hours instead of 1h 02m 05s
      return this.formatDuration(`${Math.floor(manualSec / 3600)}:${Math.floor(manualSec % 3600 / 60)}:${Math.floor(manualSec % 60)}`);
    }
    // Fallback: setting_time_start/end from job
    const start = this.job?.setting_time_start;
    const end   = this.job?.setting_time_end;
    if (start && end) {
      const diffMs = new Date(end).getTime() - new Date(start).getTime();
      if (diffMs > 0) {
        const totalSec = Math.floor(diffMs / 1000);
        return this.formatDuration(
          `${String(Math.floor(totalSec/3600)).padStart(2,'0')}:` +
          `${String(Math.floor((totalSec%3600)/60)).padStart(2,'0')}:` +
          `${String(totalSec%60).padStart(2,'0')}`
        );
      }
    }
    return '--';
  }

  /* ════════════════════════════════════════
     CHART INIT
     Enterprise speedometer style:
     • Utilization / OEE  → full radialBar (–135° to 135°)
     • Spindle / Feed     → half-arc gauge (–90° to 90°)
       with colour zones: green → amber → red
  ════════════════════════════════════════ */
  private initCharts(): void {

    /* ── Utilization ── */
    this.utilChart = {
      chart: { type: 'radialBar', height: 140},
      plotOptions: {
        radialBar: {
          startAngle: -135,
          endAngle:    135,
          hollow: { size: '58%' },
          track: { background: '#e8eaf0', strokeWidth: '97%' },
          dataLabels: {
            name: {
              show: true,
              offsetY: 18,
              fontSize: '11px',
              color: '#6b7280',
              fontFamily: 'inherit'
            },
            value: {
              show: true,
              offsetY: -15,
              fontSize: '16px',
              fontWeight: '700',
              color: '#3B4CCA',
              fontFamily: 'inherit',
              formatter: (val: number) => val + '%'
            }
          }
        }
      },
      colors: ['#3B4CCA'],
      fill: {
        type: 'gradient',
        gradient: {
          shade: 'dark', type: 'horizontal',
          gradientToColors: ['#9B3F70'], stops: [0, 100]
        }
      }
    };

    /* ── OEE — dashed-segment radialBar ── */
    this.oeeChart = {
      chart: { type: 'radialBar', height: 240, sparkline: { enabled: true } },
      labels: ['OEE'],
      plotOptions: {
        radialBar: {
          startAngle: -135,
          endAngle:    135,
          hollow: { size: '50%' },
          track: {
            show: true,
            background: '#E0E0E0', // background: isDark ? '#1f2937' : '#e5e7eb',
            strokeWidth: '100%',
            opacity: 0.5,
            margin: 0
          },
          dataLabels: {
            name:  { show: false },
            value: { show: false }   // value overlaid via HTML
          }
        }
      },
      dataLabels: { enabled: false },
      fill:   { type: 'solid', colors: ['#3B4CCA'] },
      stroke: { dashArray: 4 }
    };

    // const isDark = document.body.classList.contains('dark');
    
    /* ── Time Pie ── */
    this.timePieChart = {
  chart: {
    type: 'pie',
    height: 140
  },
  labels: ['Running', 'Idle'],
  colors: ['#0CAD5D', '#dfb400'],
  legend: {
    show: false
  },
  stroke: {
    width: 1
  },
  plotOptions: {
    pie: {
      customScale: 0.60, // Shrink pie to create space around it
      dataLabels: {
        offset:20
      }
    }
  },
  dataLabels: {
    minAngleToShowLabel: 1,
    formatter: (v: any) => `${v.toFixed(1)}%`,
    offset:20,
    style: {
      fontSize: '12px',
      fontWeight: 600,
      colors: ['#fff']
    }
  }
};
  }
}
