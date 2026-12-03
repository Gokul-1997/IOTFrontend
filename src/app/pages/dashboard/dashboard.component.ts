import { NO_PERSON, StoredImageDirective } from '../../shared/stored-image.directive';
import { initialsOf, isPerson } from '../../shared/initials';
import {
  Component,
  OnInit,
  OnDestroy,
  NgZone,
  ChangeDetectorRef,
  ChangeDetectionStrategy,
  inject
} from '@angular/core';

import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DashboardService } from './dashboard.service';
import { type LiveFilter, LiveViewState } from './live-view-state';
import { takeLinkedFilters } from '../../shared/linked-filters';
import { SocketService } from '../../core/services/socket.service';
import { AuthService } from '../../core/services/auth.service';
import { MetricHelpComponent } from '../../shared/metric-help/metric-help.component';
import { visibleRefresh } from '../../shared/visible-refresh';
import {
  Subject,
  merge,
  takeUntil
} from 'rxjs';

/* ─────────────────────────────────────────
   SOCKET  → status (RUNNING / IDLE / OFFLINE)
             + alarm ONLY
             instant visual feedback, no calc

   API 30s → run_time, idle_time,
             utilization, achieved_qty,
             operator, part_name, target_qty
             smooth field-level patch only
───────────────────────────────────────── */

const POLL_MS               = 30_000;
const OFFLINE_THRESHOLD_SEC = 60;   // 60s — tolerate brief network gaps in industrial environments
const STALE_THRESHOLD_SEC   = 60;   // staleness sweep threshold — matches OFFLINE_THRESHOLD_SEC
const ONLINE_CONFIRM_MS     = 5_000; // require 5s of continuous data before exiting OFFLINE
/* How long the socket may be silent for a machine before the 30 s poll's
   status and alarm are trusted instead. The same rule as the machine page. */
const SOCKET_SILENT_MS      = 60_000;
const PAGE_SIZE             = 6;
const AUTO_PAGE_MS          = 10_000;

@Component({
  standalone: true,
  selector: 'app-dashboard',
  imports: [StoredImageDirective, CommonModule, RouterLink, MetricHelpComponent],
  templateUrl: './dashboard.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class DashboardComponent implements OnInit, OnDestroy {

  title = 'Industrial Machine Monitoring Dashboard';
  /* the operator's photo on each card, or initials (4 Dec 2026) */
  readonly noPerson = NO_PERSON;
  readonly initialsOf = initialsOf;
  readonly isPerson = isPerson;
duration = 8;

  /* ── public state ── */
  machines: any[] = [];
  summary:  any   = {};
  shift:    any   = {};
  currentTime    = '';
  currentDateStr = '';

  /* ── pagination ── */
  currentPage = 1;
  readonly pageSize = PAGE_SIZE;

  /* ── status filter ── */
  statusFilter: LiveFilter = 'all';

  /* ── private ── */
  private destroy$         = new Subject<void>();
  private refresh$         = new Subject<void>();
  private unsubscribeLive?: () => void;
  private frame: number | null = null;
  pagination: { total: number; total_pages: number } | null = null;
  refreshError = '';
  private clockInterval:   any;
  private autoPageTimer:   any;
  private staleCheckTimer: any;
  private machineMap       = new Map<number, any>();
  private updateQueue = new Map<number, any>();
  private updateScheduled         = false;
  // machine_id → wall-clock ms when machine first sent data after being OFFLINE
  private pendingOnlineMs  = new Map<number, number>();
  /** When the socket last delivered for each machine (ms). */
  private lastSocketMs     = new Map<number, number>();

  private visibilityHandler = () => {
    if (document.hidden) {
      this.socketService.pauseUpdates();
    } else {
      this.socketService.resumeUpdates();
      // visibleRefresh reconciles immediately on tab restore.
    }
  };

  constructor(
    private service:       DashboardService,
    private socketService: SocketService,
    private zone:          NgZone,
    private cdr:           ChangeDetectorRef,
    private router:        Router,
    public  auth:          AuthService
  ) {}

  /* ════════════════════════════════════════
     INIT
  ════════════════════════════════════════ */
  private readonly route = inject(ActivatedRoute);
  private readonly view = inject(LiveViewState);
  /** Who is looking: the list is left and found again per person. */
  private readonly viewer = JSON.parse(localStorage.getItem('user') || '{}')?.id ?? null;

  async ngOnInit(): Promise<void> {

    // back from a machine: Pause, the page and the filter as they were left
    const kept = this.view.restore(this.viewer);
    if (kept) { this.autoPaused = kept.paused; this.currentPage = kept.page; this.statusFilter = kept.filter; }

    // A linked status filter opens on the first page.
    const { status } = takeLinkedFilters(this.route, this.router);
    if (status === 'running' || status === 'idle' || status === 'alarm' || status === 'offline') {
      this.statusFilter = status;
      this.currentPage = 1;
    }

    const user    = JSON.parse(localStorage.getItem('user') || '{}');
    const plantId = user?.plant_id;

    /* Connect, then join the plant room — without making the poll wait. The
       socket is websocket-only; where it cannot connect (a proxy or firewall
       on the shop network, the server restarting) connect() rejects, and
       awaiting it here stopped ngOnInit before the poll was set up: an empty
       Live Dashboard that never refreshed. The poll is the floor; live
       updates sit on top of it, and the poll takes over status and alarm
       for any machine the socket goes quiet on (patchMetrics). */
    this.socketService.connect()
      .then(() => { if (plantId) this.socketService.joinPlant(plantId); })
      .catch(err => console.warn('Live updates unavailable; refreshing every 30 s:', err?.message || err));

    /* ── 30s API poll ──────────────────────
       startWith(0) → fires instantly on init
       switchMap    → cancels stale request
    ──────────────────────────────────────── */
    visibleRefresh(() => this.service.getLive(this.currentPage, this.pageSize, this.statusFilter), POLL_MS, merge(this.refresh$, this.socketService.connected$),
      () => { this.refreshError = 'Connection interrupted. Showing the last data received; retrying automatically.'; this.cdr.markForCheck(); })
      .pipe(takeUntil(this.destroy$))
      .subscribe((res: any) => this.applyApiResponse(res));

    /* ── Socket → status + alarm ONLY ─── */
    this.unsubscribeLive = this.socketService.onMachineUpdate((data: any) => {
      this.handleSocketUpdate(data);
    });

    document.addEventListener('visibilitychange', this.visibilityHandler);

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

    /* ── Auto page advance every 10s ── */
    this.startAutoPageTimer();

    /* ── Staleness sweep every 3s ──────────────────────────
       Catches machines that stop sending data without a final
       socket event (e.g. network drop, power off). Marks them
       OFFLINE when received_at is older than STALE_THRESHOLD_SEC.
    ──────────────────────────────────────────────────────── */
    this.staleCheckTimer = setInterval(() => {
      if (document.hidden) return;
      this.zone.run(() => this.checkStaleStatus());
    }, 3_000);
  }

  /* ════════════════════════════════════════
     API RESPONSE
     ✅ Owns: run_time, idle_time, utilization,
              achieved_qty, target_qty,
              operator_name, part_name
     ❌ Never touches: status, alarm
  ════════════════════════════════════════ */
  private applyApiResponse(res: any): void {

    this.refreshError = '';
    this.pagination = res.pagination || null;
    if (this.pagination && this.currentPage > this.pagination.total_pages) {
      this.currentPage = this.pagination.total_pages;
      this.fetchMetrics();
      return;
    }

    const incoming: any[] = res.machines || [];
    this.socketService.setMachineScope('fleet', incoming.map(m => m.machine_id));
    this.shift = res.shift || this.shift;

    // Seed the staleness clock (see patchMetrics for the full explanation)
    // for machines the backend itself already confirmed aren't OFFLINE —
    // needed on first load and for machines appearing mid-session too, not
    // just the patchMetrics path, or those two cases stay unseeded until a
    // socket packet arrives (checkStaleStatus's `if (!lastSeen) continue`
    // just leaves them alone rather than marking OFFLINE, but a stale
    // machine that goes silent right after appearing would never be
    // detected without this).
    const nowSec = Math.floor(Date.now() / 1000);
    const seedFreshness = (m: any) => {
      if (m.status !== 'OFFLINE') m.received_at = Number(m.received_at) || nowSec;
    };

    /* First load — set everything directly */
    if (this.machines.length === 0) {
      this.machines = incoming;
      this.machines.forEach(seedFreshness);
      this.summary  = res.summary || {};
      this.machineMap.clear();
      for (const m of this.machines) {
        this.machineMap.set(m.machine_id, m);
      }
      this.cdr.markForCheck();
      return;
    }

    /* Subsequent polls — patch metric fields only */
    for (const fresh of incoming) {
      const existing = this.machineMap.get(fresh.machine_id);
      if (!existing) {
        seedFreshness(fresh);
        this.machines.push(fresh);
        this.machineMap.set(fresh.machine_id, fresh);
        continue;
      }
      this.patchMetrics(existing, fresh);
    }

    // Remove machines that no longer exist
    const freshIds = new Set(incoming.map((m: any) => m.machine_id));
    this.machines  = this.machines.filter(m => freshIds.has(m.machine_id));
    this.machineMap = new Map(this.machines.map(m => [m.machine_id, m]));
    for (const map of [this.lastSocketMs, this.pendingOnlineMs]) {
      for (const id of map.keys()) if (!freshIds.has(id)) map.delete(id);
    }

    this.summary = res.summary || this.summary;
    this.cdr.markForCheck();
  }

  /**
   * Patch ONLY the fields the API owns.
   * status and alarm are deliberately excluded —
   * the socket owns those and updates them in real-time.
   */
  private patchMetrics(target: any, source: any): void {
    if (source.run_time      !== undefined) target.run_time      = source.run_time;
    if (source.idle_time     !== undefined) target.idle_time     = source.idle_time;
    if (source.run_minutes   !== undefined) target.run_minutes   = source.run_minutes;
    if (source.idle_minutes  !== undefined) target.idle_minutes  = source.idle_minutes;
    if (source.utilization   !== undefined) target.utilization   = source.utilization;
    if (source.achieved_qty  !== undefined) target.achieved_qty  = source.achieved_qty;
    if (source.target_qty    !== undefined) target.target_qty    = source.target_qty;
    if (source.produced_qty  !== undefined) target.produced_qty  = source.produced_qty;
    if (source.operator_name !== undefined) target.operator_name = source.operator_name;
    if (source.part_name     !== undefined) target.part_name     = source.part_name;
    if (source.component_id  !== undefined) target.component_id  = source.component_id;

    // BUG FIX — permanent, root-cause fix (see MobileApp/src/screens/dashboard/DashboardScreen.tsx
    // for the twin of this fix, applied there first):
    //
    // The comment below this block used to say received_at "is copied from
    // API so staleness timer stays accurate between socket events" — but
    // Backend/src/dashboard/dashboard.service.js's list endpoint has never
    // actually returned a received_at field per machine, so
    // `source.received_at` was always undefined and that copy was dead code.
    // In practice received_at (and therefore checkStaleStatus's exemption
    // from going OFFLINE) was ONLY ever refreshed by socket packets.
    //
    // Consequence: for any account whose socket never receives updates —
    // no plant_id (server only broadcasts to `plant:${plant_id}` rooms, see
    // Backend/src/server.js `io.to(...).emit('machineUpdate', ...)`, so a
    // company-wide/admin account can't join one), a blocked network, or any
    // other socket failure — every machine's status/alarm silently freezes
    // at whatever it was on the very first load and never updates again,
    // even though run_time/utilization/etc. keep refreshing normally every
    // 30s. That's a real bug, just a quiet one (stale-but-plausible) rather
    // than mobile's louder one (everything visibly flips to OFFLINE).
    //
    // Fix: source.status is computed server-side from real received_at
    // freshness on every single poll (same 60s OFFLINE_THRESHOLD_SEC this
    // component uses) — so "REST says this machine isn't OFFLINE" is itself
    // a fully valid, socket-independent "seen recently" signal. Refresh the
    // staleness clock from it every poll. status/alarm displayed on screen
    // are still socket-owned for instant updates when the socket IS
    // connected; this only makes the fallback path self-correcting instead
    // of permanently frozen.
    if (source.status !== undefined && source.status !== 'OFFLINE') {
      target.received_at = Math.max(Number(target.received_at) || 0, Number(source.received_at) || Math.floor(Date.now() / 1000));
    }
    /* status and alarm: the socket owns them while it is delivering for this
       machine. When it has been silent for a minute (no plant room, blocked
       network, dropped connection) the poll is the freshest truth. Before,
       both froze at the first load: an alarm that cleared kept the card red,
       and the machine page — which polls the same API — disagreed with it. */
    const lastSocket = this.lastSocketMs.get(target.machine_id) || 0;
    if (Date.now() - lastSocket > SOCKET_SILENT_MS) {
      if (source.alarm !== undefined) target.alarm = source.alarm === true;
      if (source.status !== undefined && !this.pendingOnlineMs.has(target.machine_id)) {
        target.status = source.status;
      }
    }
  }

  /* ════════════════════════════════════════
     MANUAL FETCH  (called on tab restore)
  ════════════════════════════════════════ */
  private fetchMetrics(): void {
    this.refresh$.next();
  }

  /* ════════════════════════════════════════
     STALENESS SWEEP  (every 3s)

     Marks machines OFFLINE when their last
     received_at is older than STALE_THRESHOLD_SEC.
     Handles machines that die silently (no final
     socket event) — e.g. power cut, network drop.

     received_at is epoch-seconds from deviceTime
     (mqtt.js) or from the API poll (patchMetrics).
  ════════════════════════════════════════ */
  private checkStaleStatus(): void {
    const nowSec = Math.floor(Date.now() / 1000);
    let changed  = false;

    for (const m of this.machines) {
      if (m.status === 'OFFLINE') continue;

      const lastSeen = Number(m.received_at || 0);
      if (!lastSeen) continue; // no timestamp yet — leave as-is

      if (nowSec - lastSeen > STALE_THRESHOLD_SEC) {
        m.status = 'OFFLINE';
        this.pendingOnlineMs.delete(m.machine_id);
        changed = true;
      }
    }

    if (changed) this.cdr.markForCheck();
  }

  /* ════════════════════════════════════════
     SOCKET → status + alarm ONLY

     ❌ achieved_qty  → NOT touched (API owns)
     ❌ run_time      → NOT touched (API owns)
     ❌ utilization   → NOT touched (API owns)
  ════════════════════════════════════════ */
  private handleSocketUpdate(data: any): void {

    if (document.hidden || !this.machineMap.has(data.machine_id)) return;
    this.updateQueue.set(data.machine_id, data);

    if (!this.updateScheduled) {
      this.updateScheduled = true;

      this.frame = requestAnimationFrame(() => {

        const updates        = [...this.updateQueue.values()];
        this.updateQueue.clear();
        this.frame = null;
        this.updateScheduled = false;

        this.zone.run(() => {

          let changed = false;

          for (const update of updates) {

            const machine = this.machineMap.get(update.machine_id);
            if (!machine) continue;
            if (Number(update.received_at) < Number(machine.received_at || 0)) continue;
            this.lastSocketMs.set(update.machine_id, Date.now());
            machine.received_at = update.received_at ?? machine.received_at;

            /* ── Resolve status from socket payload ── */
            const nowSec         = Math.floor(Date.now() / 1000);
            const receivedAtSec  = Number(update.received_at || 0);
            const freshDiff      = receivedAtSec
              ? (nowSec - receivedAtSec)
              : null;

            let newStatus: string;

            if (
              !receivedAtSec ||
              (freshDiff !== null && freshDiff > OFFLINE_THRESHOLD_SEC)
            ) {
              newStatus = 'OFFLINE';
            } else if (
              ['RUN', 'RUNNING', 'CUTTING'].includes(
                (update.machine_status || '').toUpperCase()
              )
            ) {
              newStatus = 'RUNNING';
            } else {
              newStatus = 'IDLE';
            }

            /* ── OFFLINE → RUNNING/IDLE debounce ──────────────────
               Industrial machines can briefly reconnect (1-2 packets)
               then drop again. Require ONLINE_CONFIRM_MS of continuous
               data before exiting OFFLINE, preventing false flickers.
            ──────────────────────────────────────────────────────── */
            if (machine.status === 'OFFLINE' && newStatus !== 'OFFLINE') {
              const now        = Date.now();
              const firstSeen  = this.pendingOnlineMs.get(update.machine_id);

              if (!firstSeen) {
                // First packet after offline — start confirmation window
                this.pendingOnlineMs.set(update.machine_id, now);
                // Keep received_at fresh so staleness timer doesn't re-fire OFFLINE
                machine.received_at = update.received_at ?? machine.received_at;
                continue;
              }

              if (now - firstSeen < ONLINE_CONFIRM_MS) {
                // Still in confirmation window — update staleness clock but hold status
                machine.received_at = update.received_at ?? machine.received_at;
                continue;
              }

              // Confirmation window passed — machine is stably back online
              this.pendingOnlineMs.delete(update.machine_id);
            }

            /* ── Machine going offline — clear any pending confirmation ── */
            if (newStatus === 'OFFLINE') {
              this.pendingOnlineMs.delete(update.machine_id);
            }

            /* ── Apply status / alarm only when value actually changes ── */
            if (machine.status !== newStatus) {
              machine.status      = newStatus;
              machine.received_at = update.received_at ?? machine.received_at;
              changed = true;
            }

            const newAlarm = update.alarm === true;
            if (machine.alarm !== newAlarm) {
              machine.alarm = newAlarm;
              changed       = true;
            }
          }

          if (changed) {
            this.cdr.markForCheck();
          }
        });
      });
    }
  }

  /* ════════════════════════════════════════
     PAGINATION & FILTER
  ════════════════════════════════════════ */

  /* Server totals cover the whole fleet. Legacy responses include every machine. */
  get runningCount(): number {
    if (this.pagination) return Number(this.summary.running || 0);
    return this.machines.filter(m => m.status === 'RUNNING').length;
  }

  get idleCount(): number {
    if (this.pagination) return Number(this.summary.idle || 0);
    return this.machines.filter(m => m.status === 'IDLE').length;
  }

  get alarmCount(): number {
    if (this.pagination) return Number(this.summary.alarm || 0);
    return this.machines.filter(m => m.alarm).length;
  }

  get offlineCount(): number {
    if (this.pagination) return Number(this.summary.offline || 0);
    return this.machines.filter(m => m.status === 'OFFLINE').length;
  }

  get filteredMachines(): any[] {
    // Socket updates and the staleness sweep can change a card after the
    // server selected the page. Check the same status the card renders.
    switch (this.statusFilter) {
      case 'running': return this.machines.filter(m => m.status === 'RUNNING');
      case 'idle':    return this.machines.filter(m => m.status === 'IDLE');
      case 'alarm':   return this.machines.filter(m => m.alarm);
      case 'offline': return this.machines.filter(m => m.status === 'OFFLINE');
      default:        return this.machines;
    }
  }

  get totalPages(): number {
    if (this.pagination) return this.pagination.total_pages;
    return Math.max(1, Math.ceil(this.filteredMachines.length / this.pageSize));
  }

  get pagedMachines(): any[] {
    const matching = this.filteredMachines;
    if (this.pagination) return matching;
    const start = (this.currentPage - 1) * this.pageSize;
    return matching.slice(start, start + this.pageSize);
  }

  get pageNumbers(): number[] {
    const start = Math.max(1, Math.min(this.currentPage - 2, this.totalPages - 4));
    return Array.from({ length: Math.min(5, this.totalPages) }, (_, i) => start + i);
  }

  setFilter(f: LiveFilter): void {
    // clicking the already-active filter OR clicking Total → reset to all
    this.statusFilter = (f === 'all' || this.statusFilter === f) ? 'all' : f;
    this.currentPage  = 1;
    this.fetchMetrics();
    this.resetAutoPageTimer();
    this.cdr.markForCheck();
  }

  goToPage(n: number): void {
    if (n < 1 || n > this.totalPages) return;
    this.currentPage = n;
    this.fetchMetrics();
    this.resetAutoPageTimer();
    this.cdr.markForCheck();
  }

  /** Page rotation stopped by the Pause button. */
  autoPaused = false;

  toggleAutoPage(): void {
    this.autoPaused = !this.autoPaused;
    this.resetAutoPageTimer();
    this.cdr.markForCheck();
  }

  /* Someone is reading this page: keyboard focus on a card, or a metric's
     (i) panel open. Turning the page now would pull it away from them. */
  private get holdPage(): boolean {
    return !!document.querySelector('.mh-panel') || !!document.activeElement?.closest('.machine-grid');
  }

  statusText(m: any): string {
    const s = m.status === 'RUNNING' ? 'running' : m.status === 'IDLE' ? 'idle' : 'offline';
    return m.alarm ? `${s}, alarm` : s;
  }

  private startAutoPageTimer(): void {
    if (this.autoPaused) return;
    this.autoPageTimer = setInterval(() => {
      if (document.hidden || this.holdPage || this.totalPages <= 1) return;
      this.zone.run(() => {
        this.currentPage = this.currentPage >= this.totalPages ? 1 : this.currentPage + 1;
        this.fetchMetrics();
        this.cdr.markForCheck();
      });
    }, AUTO_PAGE_MS);
  }

  private resetAutoPageTimer(): void {
    clearInterval(this.autoPageTimer);
    this.startAutoPageTimer();
  }

  /* ════════════════════════════════════════
     HELPERS
  ════════════════════════════════════════ */
  getLastSeen(last: string | null): string {
    if (!last) return 'No Data';
    const diff = (Date.now() - new Date(last).getTime()) / 1000;
    if (diff < 60)   return `${Math.floor(diff)} sec ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
    return `${Math.floor(diff / 3600)} hr ago`;
  }

  /* ════════════════════════════════════════
     NAVIGATION
  ════════════════════════════════════════ */
  goToLive(id: number): void {
    this.router.navigate(['/dashboard/live', id]);
  }

  trackByMachine(_index: number, item: any): number {
    return item.machine_id;
  }

  /* ════════════════════════════════════════
     DESTROY
  ════════════════════════════════════════ */
  ngOnDestroy(): void {
    this.view.keep(this.viewer, this.autoPaused, this.currentPage, this.statusFilter);
    this.destroy$.next();
    this.destroy$.complete();
    document.removeEventListener('visibilitychange', this.visibilityHandler);
    this.unsubscribeLive?.();
    this.socketService.clearMachineScope('fleet');
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.updateQueue.clear();
    clearInterval(this.clockInterval);
    clearInterval(this.autoPageTimer);
    clearInterval(this.staleCheckTimer);
  }
}
