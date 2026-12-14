import { ChangeDetectionStrategy, Component, Input, LOCALE_ID, OnChanges, OnDestroy, TemplateRef, ViewChild, ViewContainerRef,
         computed, inject, signal } from '@angular/core';
import { CommonModule, formatDate } from '@angular/common';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import { MetricHelpComponent } from '../../shared/metric-help/metric-help.component';

interface HealthCheck { label: string; score: number; band?: string; }
export interface MachineHealth {
  score: number;
  status: string;
  stale: boolean;
  observed_at: string;
  reported_checks: number;
  basis: string;
  checks: HealthCheck[];
}

type Band = 'critical' | 'normal' | 'healthy';
type Filter = 'all' | Band;
const BANDS: { key: Band; word: string; badge: string }[] = [
  { key: 'critical', word: 'Critical', badge: 'mexa-badge-bad' },
  { key: 'normal',   word: 'Normal',   badge: 'mexa-badge-warn' },
  { key: 'healthy',  word: 'Healthy',  badge: 'mexa-badge-good' }
];
const bandOf = (check: HealthCheck): Band => check.score >= 100 ? 'healthy' : check.score >= 50 ? 'normal' : 'critical';
/** On the card, at most this many checks that need a look; the rest are in "View all checks". */
const ATTENTION_ON_CARD = 3;

/*
 * The selected machine's condition score on the Maintenance Dashboard.
 *
 * 5 Dec 2026, the user: "View score breakdown" opened inside the card and
 * stretched it far below the trend and alarm cards beside it. Now the card
 * stays one height: the score, how the checks split (one bar), the checks
 * that need a look (at most three) and "View all checks", which opens the
 * full list in the dialog every page uses, filtered by Critical / Normal /
 * Healthy. How the score is worked out sits behind the (i), as every
 * dashboard number's definition does.
 *
 * The dialog is drawn in an overlay on <body>: the cards are zoomed on wide
 * screens, and a fixed overlay inside a zoomed card would be zoomed too.
 */
@Component({
  selector: 'app-machine-health-card',
  standalone: true,
  imports: [CommonModule, MetricHelpComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: flex; flex-direction: column; height: 100%; color: var(--mexa-ink); }
    .mh-head { display: flex; align-items: flex-start; justify-content: space-between; gap: .65rem; }
    .mh-titlerow { display: flex; align-items: center; gap: .25rem; }
    h2 { margin: 0; font-size: var(--fs-card-title, .9375rem); font-weight: 700; line-height: 1.4; }
    .mh-machine { margin: .15rem 0 0; color: var(--mexa-ink-3); font-size: .8rem; overflow-wrap: anywhere; }
    .mh-status { display: inline-flex; align-items: center; gap: .3rem; padding: .3rem .65rem; border-radius: 999px; font-size: .75rem; font-weight: 700; white-space: nowrap; background: #ecfdf5; color: #047857; }
    .mh-status.is-bad { background: #fef2f2; color: #b91c1c; }
    .mh-status svg { width: .9rem; height: .9rem; }
    .mh-main { display: grid; grid-template-columns: 112px minmax(0, 1fr); align-items: center; gap: 1rem; margin: 1.1rem 0 1rem; }
    .mh-ring { position: relative; --score-color: #059669; }
    .mh-ring.is-bad { --score-color: #dc2626; }
    .mh-ring svg { display: block; width: 100%; height: auto; }
    .mh-track { stroke: var(--mexa-rule, #e2e8f0); }
    .mh-progress { stroke: var(--score-color); }
    .mh-number { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: .1rem; font-variant-numeric: tabular-nums; }
    .mh-number strong { font-size: 2.1rem; font-weight: 750; letter-spacing: -.07em; }
    .mh-number span { margin-top: .6rem; font-size: .95rem; color: var(--mexa-ink-3); }
    .mh-caption strong { display: block; font-size: .92rem; font-weight: 650; line-height: 1.35; }
    .mh-caption p { margin: .3rem 0 0; color: var(--mexa-ink-3); font-size: .76rem; line-height: 1.45; }
    .mh-stale { color: #b45309 !important; font-weight: 600; }
    .mh-bar { display: flex; gap: 2px; height: .5rem; border-radius: 999px; overflow: hidden; background: var(--mexa-row-alt); }
    .mh-bar i { min-width: 4px; }
    .is-healthy { background: #059669; } .is-normal { background: #d97706; } .is-critical { background: #dc2626; }
    .mh-legend { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .4rem; margin: .55rem 0 0; padding: 0; list-style: none; }
    .mh-legend button, .mh-legend span.mh-count { display: flex; align-items: center; gap: .35rem; width: 100%; padding: .35rem .45rem; border: 1px solid var(--mexa-rule); border-radius: .6rem;
      background: none; color: var(--mexa-ink-3); font: inherit; font-size: .72rem; text-align: left; }
    .mh-legend button { cursor: pointer; }
    .mh-legend button:hover { background: var(--mexa-row-alt); color: var(--mexa-ink); }
    .mh-legend b { margin-left: auto; color: var(--mexa-ink); font-size: 1rem; font-variant-numeric: tabular-nums; }
    .mh-dot { width: .45rem; height: .45rem; flex: none; border-radius: 50%; }
    .mh-attn { margin-top: .9rem; }
    .mh-attn h3 { margin: 0 0 .3rem; font-size: .72rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--mexa-ink-3); }
    .mh-rows { margin: 0; padding: 0; list-style: none; }
    .mh-rows li { display: flex; align-items: center; justify-content: space-between; gap: .6rem; padding: .4rem 0; border-bottom: 1px solid var(--mexa-rule); font-size: .8rem; }
    .mh-rows li:last-child { border-bottom: 0; }
    .mh-rows .mexa-badge { flex: none; }
    .mh-more { margin: .2rem 0 0; padding: 0; border: 0; background: none; color: var(--mexa-ink-2); font: inherit; font-size: .75rem; font-weight: 600; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
    .mh-allgood { display: flex; align-items: center; gap: .4rem; margin: 0; padding: .55rem .7rem; border-radius: .6rem; background: var(--mexa-row-alt); font-size: .8rem; color: var(--mexa-ink-2); }
    .mh-allgood svg { width: 1rem; height: 1rem; flex: none; color: #059669; }
    .mh-foot { margin-top: auto; padding-top: .9rem; }
    .mh-open { width: 100%; justify-content: center; }
    .mh-open .material-icons { font-size: 1.05rem; }
    .mh-empty { padding: 2rem .5rem; text-align: center; color: var(--mexa-ink-3); font-size: .85rem; line-height: 1.6; }
    .mh-empty strong { display: block; color: var(--mexa-ink); margin-bottom: .4rem; }
    :host-context(.dark) .mh-status { background: #064e3b; color: #a7f3d0; }
    :host-context(.dark) .mh-status.is-bad { background: #7f1d1d; color: #fecaca; }
    :host-context(.dark) .mh-stale { color: #fbbf24 !important; }
    /* the dialog's own rules are in styles/_maintenance.scss (it is drawn on <body>) */
    @media (max-width: 480px) { .mh-main { grid-template-columns: 96px minmax(0, 1fr); gap: .75rem; } .mh-number strong { font-size: 1.8rem; } }
  `],
  template: `
    <div class="mh-head">
      <div class="min-w-0">
        <div class="mh-titlerow"><h2 id="mtHealth">Machine Health Score</h2><app-metric-help topic="machine_health"></app-metric-help></div>
        <p class="mh-machine">{{ machineName }}</p>
      </div>
      @if (score !== null) {
        <span class="mh-status" [class.is-bad]="!good">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.5"/>
            @if (good) { <path d="m6 10 2.5 2.5L14 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/> }
            @else { <path d="M10 5.5v5M10 14v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/> }
          </svg>{{ good ? 'Good' : 'Bad' }}
        </span>
      }
    </div>

    @if (health && score !== null) {
      <div class="mh-main">
        <div class="mh-ring" [class.is-bad]="!good" role="img" [attr.aria-label]="machineName + ' health score ' + score + ' percent, ' + (good ? 'Good' : 'Bad')">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle class="mh-track" cx="60" cy="60" r="49" fill="none" stroke-width="9"/>
            <circle class="mh-progress" cx="60" cy="60" r="49" fill="none" stroke-width="9" stroke-linecap="round" pathLength="100" [attr.stroke-dasharray]="score + ' 100'" transform="rotate(-90 60 60)"/>
          </svg>
          <div class="mh-number" aria-hidden="true"><strong>{{ score }}</strong><span>%</span></div>
        </div>
        <div class="mh-caption">
          <strong>{{ good ? 'Machine condition is good' : 'Machine needs attention' }}</strong>
          <p>{{ health.reported_checks }} {{ health.reported_checks === 1 ? 'check' : 'checks' }} reported</p>
          <p [class.mh-stale]="health.stale">{{ health.stale ? 'Last recorded' : 'Observed' }} {{ health.observed_at | date:'d MMM, h:mm a' }}</p>
        </div>
      </div>

      @if (total()) {
      <!-- how the checks split: one bar, then each band's count; a count opens the list of that band -->
      <div class="mh-bar" role="img" [attr.aria-label]="mixText()">
        @for (band of bands; track band.key) {
          @if (counts()[band.key]) { <i [class]="'is-' + band.key" [style.flex-grow]="counts()[band.key]"></i> }
        }
      </div>
      <ul class="mh-legend" aria-label="Checks by condition">
        @for (band of legendOrder; track band.key) {
          <li>
            @if (counts()[band.key]) {
              <button type="button" (click)="openBreakdown(band.key)" [attr.aria-label]="'Show the ' + counts()[band.key] + ' ' + band.word.toLowerCase() + ' checks'">
                <i [class]="'mh-dot is-' + band.key" aria-hidden="true"></i>{{ band.word }}<b>{{ counts()[band.key] }}</b>
              </button>
            } @else {
              <span class="mh-count"><i [class]="'mh-dot is-' + band.key" aria-hidden="true"></i>{{ band.word }}<b>0</b></span>
            }
          </li>
        }
      </ul>

      <!-- what to look at: the worst checks, at most three; the rest in the dialog -->
      <div class="mh-attn">
        @if (attention().length) {
          <h3>Needs a look</h3>
          <ul class="mh-rows">
            @for (check of attention().slice(0, attentionOnCard); track check.label) {
              <li><span>{{ check.label }}</span><span [class]="'mexa-badge ' + badgeOf(check)">{{ wordOf(check) }}</span></li>
            }
          </ul>
          @if (attention().length > attentionOnCard) {
            <button type="button" class="mh-more" (click)="openBreakdown('all')">and {{ attention().length - attentionOnCard }} more</button>
          }
        } @else {
          <p class="mh-allgood">
            <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8" stroke="currentColor" stroke-width="1.5"/><path d="m6 10 2.5 2.5L14 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
            {{ total() === 1 ? 'The one check reported is healthy.' : 'All ' + total() + ' checks reported are healthy.' }}
          </p>
        }
      </div>

      <div class="mh-foot">
        <button type="button" class="ui-btn ui-btn-ghost ui-btn-sm mh-open" (click)="openBreakdown('all')">
          <span class="material-icons" aria-hidden="true">fact_check</span>View all {{ total() }} {{ total() === 1 ? 'check' : 'checks' }}
        </button>
      </div>
      }
    } @else {
      <div class="mh-empty"><strong>Health score unavailable</strong>No usable condition readings were reported in this window.</div>
    }

    <!-- the full list, in the dialog every page uses (drawn on <body>) -->
    <ng-template #breakdown>
      <div class="ui-overlay" (click)="closeBreakdown()">
        <div class="ui-dialog ui-dialog-sm" role="dialog" aria-modal="true" aria-labelledby="mhBreakdownTitle" (click)="$event.stopPropagation()">
          <div class="ui-dialog-header">
            <div class="min-w-0">
              <h2 id="mhBreakdownTitle" class="ui-dialog-title">Score breakdown</h2>
              <p class="ui-dialog-subtitle">{{ breakdownSubtitle }}</p>
            </div>
            <button type="button" class="ui-close" (click)="closeBreakdown()" aria-label="Close the score breakdown">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div class="ui-dialog-body">
            <div class="mexa-seg mhb-filter" role="group" aria-label="Show checks">
              <button type="button" [attr.aria-pressed]="filter() === 'all'" (click)="filter.set('all')">All {{ total() }}</button>
              @for (band of bands; track band.key) {
                <button type="button" [attr.aria-pressed]="filter() === band.key" (click)="filter.set(band.key)">{{ band.word }} {{ counts()[band.key] }}</button>
              }
            </div>
            @if (shown().length) {
              <ul class="mh-rows" aria-live="polite">
                @for (check of shown(); track check.label) {
                  <li><span>{{ check.label }}</span><span [class]="'mexa-badge ' + badgeOf(check)">{{ wordOf(check) }}</span></li>
                }
              </ul>
            } @else {
              <p class="mhb-none" aria-live="polite">No {{ filter() }} checks{{ filter() === 'healthy' ? '.' : ' — nothing here needs action.' }}</p>
            }
            <div class="mhb-basis">
              <h3>How the score is worked out</h3>
              <p>{{ health?.basis }}</p>
              <p>Good: 70–100 % · Bad: below 70 %. Checks the machine does not report are left out.</p>
            </div>
          </div>
          <div class="ui-dialog-footer">
            <button type="button" class="ui-btn ui-btn-ghost" (click)="closeBreakdown()">Close</button>
          </div>
        </div>
      </div>
    </ng-template>
  `
})
export class MachineHealthCardComponent implements OnChanges, OnDestroy {
  @Input() machineName = '';
  @Input() health: MachineHealth | null = null;

  @ViewChild('breakdown', { static: true }) private breakdownTpl!: TemplateRef<unknown>;
  private readonly overlay = inject(Overlay);
  private readonly vcr = inject(ViewContainerRef);
  private readonly locale = inject(LOCALE_ID);
  private overlayRef: OverlayRef | null = null;

  readonly bands = BANDS;
  readonly legendOrder = [BANDS[2], BANDS[1], BANDS[0]];         // Healthy · Normal · Critical, as before
  readonly attentionOnCard = ATTENTION_ON_CARD;
  readonly filter = signal<Filter>('all');
  private readonly checks = signal<HealthCheck[]>([]);

  readonly total = computed(() => this.checks().length);
  readonly counts = computed(() => {
    const counts: Record<Band, number> = { critical: 0, normal: 0, healthy: 0 };
    for (const check of this.checks()) counts[bandOf(check)]++;
    return counts;
  });
  /** worst first, then by name: what to look at first */
  private readonly sorted = computed(() => {
    const rank: Record<Band, number> = { critical: 0, normal: 1, healthy: 2 };
    return [...this.checks()].sort((a, b) => rank[bandOf(a)] - rank[bandOf(b)] || a.label.localeCompare(b.label));
  });
  readonly attention = computed(() => this.sorted().filter(check => bandOf(check) !== 'healthy'));
  readonly shown = computed(() => this.filter() === 'all' ? this.sorted() : this.sorted().filter(check => bandOf(check) === this.filter()));
  readonly mixText = computed(() => {
    const c = this.counts();
    return `${c.healthy} healthy, ${c.normal} normal, ${c.critical} critical`;
  });

  ngOnChanges(): void {
    this.checks.set(Array.isArray(this.health?.checks) ? this.health!.checks.filter(c => c && typeof c.label === 'string' && Number.isFinite(c.score)) : []);
    // another machine, or no score: the open list would no longer be this card's
    if (!this.health || this.score === null) this.closeBreakdown();
  }

  ngOnDestroy(): void { this.closeBreakdown(); }

  get score(): number | null {
    const value = this.health?.score;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value) : null;
  }
  get good(): boolean { return this.score !== null && this.score >= 70; }

  /** "VMC - 1 - F · 97 % Good · observed 5 Dec, 4:34 PM" */
  get breakdownSubtitle(): string {
    const parts = [this.machineName];
    if (this.score !== null) parts.push(`${this.score} % ${this.good ? 'Good' : 'Bad'}`);
    const at = this.health?.observed_at ? new Date(this.health.observed_at) : null;
    if (at && Number.isFinite(at.getTime())) {
      parts.push(`${this.health!.stale ? 'last recorded' : 'observed'} ${formatDate(at, 'd MMM, h:mm a', this.locale)}`);
    }
    return parts.filter(Boolean).join(' · ');
  }

  wordOf(check: HealthCheck): string { return BANDS.find(b => b.key === bandOf(check))!.word; }
  badgeOf(check: HealthCheck): string { return BANDS.find(b => b.key === bandOf(check))!.badge; }

  openBreakdown(filter: Filter): void {
    this.filter.set(filter);
    if (this.overlayRef) return;
    this.overlayRef = this.overlay.create({
      positionStrategy: this.overlay.position().global(),
      scrollStrategy: this.overlay.scrollStrategies.noop(),
      hasBackdrop: false
    });
    this.overlayRef.attach(new TemplatePortal(this.breakdownTpl, this.vcr));
  }

  closeBreakdown(): void {
    this.overlayRef?.dispose();
    this.overlayRef = null;
  }
}
