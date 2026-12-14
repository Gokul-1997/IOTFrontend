import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgApexchartsModule } from 'ng-apexcharts';
import { BehaviorSubject, Subscription, catchError, filter, interval, map, of, startWith, switchMap } from 'rxjs';
import { MeterService } from './meter.service';
import { StateComponent } from '../state/state.component';
import { SearchSelectDirective } from '../search-select.directive';

/*
 * Everything a machine's energy meter reports, at the foot of the Energy
 * screen, for any machine that has a meter.
 *
 *   - now: power (kW, kVA, kVAr), voltage (phase to phase and to neutral,
 *     each phase), current (each phase), power factor and frequency — each
 *     with its unit, coloured against plain guidance (415 V ±10 %, power
 *     factor 0.9, 49.5–50.5 Hz) and with when it was read;
 *   - the meter's own running totals (import / export / total Units, kVArh,
 *     kVAh, hours, supply interruptions);
 *   - a trend over 1 hour to 5 days for the quantity chosen, and what the
 *     range adds up to — energy used, highs and lows.
 *
 * Values are shown as the meter sends them. When its readings say the
 * current transformers face the wrong way (negative kW, more Export than
 * Import), the panel says so in words instead of hiding the sign.
 *
 * A company with no meter sees nothing at all, and is asked once rather than
 * every 30 s. While a meter is on show it refreshes every 30 s, and not while
 * the browser tab is in the background. (The machine page showed it too until
 * 6 Oct 2026.)
 */

type RangeKey = '1h' | '4h' | '12h' | '24h' | '5d';
type Metric = 'kw' | 'i' | 'v' | 'pf' | 'kwh';
type Band = { label: string; badge: string; icon: string } | null;

export interface MeterLimits {
  v_ll_nominal: number; v_tolerance_pct: number; pf_good: number; pf_low: number;
  hz_min: number; hz_max: number; v_imbalance_pct: number; i_imbalance_pct: number;
}

const POLL_MS = 30_000;
const RANGES: { key: RangeKey; label: string; long: string }[] = [
  { key: '1h', label: '1 hour', long: 'the last hour' },
  { key: '4h', label: '4 hours', long: 'the last 4 hours' },
  { key: '12h', label: '12 hours', long: 'the last 12 hours' },
  { key: '24h', label: '24 hours', long: 'the last 24 hours' },
  { key: '5d', label: '5 days', long: 'the last 5 days' }
];
const METRICS: { key: Metric; label: string; unit: string }[] = [
  { key: 'kw', label: 'Power', unit: 'kW' },
  { key: 'i', label: 'Current', unit: 'A' },
  { key: 'v', label: 'Voltage', unit: 'V' },
  { key: 'pf', label: 'Power factor', unit: '' },
  { key: 'kwh', label: 'Energy used', unit: 'Units' }
];
const THD_GROUPS = [
  { label: 'Voltage · phase to neutral', phases: [
    { label: 'R–N', key: 'thd_v1n' }, { label: 'Y–N', key: 'thd_v2n' }, { label: 'B–N', key: 'thd_v3n' }
  ] },
  { label: 'Voltage · phase to phase', phases: [
    { label: 'R–Y', key: 'thd_v12' }, { label: 'Y–B', key: 'thd_v23' }, { label: 'B–R', key: 'thd_v31' }
  ] },
  { label: 'Current', phases: [
    { label: 'R', key: 'thd_i1' }, { label: 'Y', key: 'thd_i2' }, { label: 'B', key: 'thd_i3' }
  ] }
];

const nf = [0, 1, 2, 3].map(d => new Intl.NumberFormat('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
const dayClock = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/** A number to a fixed count of decimals, or "--" when there is none. */
export function fmt(v: number | null | undefined, digits = 1): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '--' : nf[digits].format(v);
}

/** Two decimals for small values (1.24 A), one for large (14.9 A, 416.7 V). */
export function fmtAuto(v: number | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '--' : fmt(v, Math.abs(v) < 10 ? 2 : 1);
}

/**
 * How far the furthest phase is from the average of the three, as a % of
 * that average (the NEMA definition). Null when a phase is missing or there
 * is nothing to compare (an average of 0).
 */
export function imbalancePct(values: (number | null | undefined)[]): number | null {
  if (!values.length || values.some(v => v === null || v === undefined || !Number.isFinite(v))) return null;
  const vs = values as number[];
  const avg = vs.reduce((a, b) => a + b, 0) / vs.length;
  if (!(avg > 0)) return null;
  return (Math.max(...vs.map(v => Math.abs(v - avg))) / avg) * 100;
}

/** Phase-to-phase voltage against the nominal supply and its tolerance. */
export function voltageBand(v: number | null | undefined, l: MeterLimits): Band {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const lo = l.v_ll_nominal * (1 - l.v_tolerance_pct / 100);
  const hi = l.v_ll_nominal * (1 + l.v_tolerance_pct / 100);
  if (v < lo) return { label: 'Low', badge: 'mexa-badge-warn', icon: 'south' };
  if (v > hi) return { label: 'High', badge: 'mexa-badge-warn', icon: 'north' };
  return { label: 'Within limits', badge: 'mexa-badge-good', icon: 'check_circle' };
}

/** Power factor by its size: a meter wired the wrong way round reports it negative. */
export function pfBand(pf: number | null | undefined, l: MeterLimits): Band {
  if (pf === null || pf === undefined || !Number.isFinite(pf)) return null;
  const a = Math.abs(pf);
  if (a >= l.pf_good) return { label: 'Good', badge: 'mexa-badge-good', icon: 'check_circle' };
  if (a >= l.pf_low) return { label: 'Fair', badge: 'mexa-badge-info', icon: 'info' };
  return { label: 'Low', badge: 'mexa-badge-warn', icon: 'warning_amber' };
}

export function hzBand(hz: number | null | undefined, l: MeterLimits): Band {
  if (hz === null || hz === undefined || !Number.isFinite(hz)) return null;
  return hz < l.hz_min || hz > l.hz_max
    ? { label: 'Out of range', badge: 'mexa-badge-warn', icon: 'warning_amber' }
    : { label: 'Normal', badge: 'mexa-badge-good', icon: 'check_circle' };
}

/**
 * Round axis bounds that take in [lo, hi] — -0.83…-0.73 kW becomes -1…0 in
 * steps of 0.2 rather than ticks at -0.17, -0.33, -0.66.
 */
export function niceBounds(lo: number, hi: number, maxTicks = 6): { min: number; max: number; ticks: number } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, ticks: 5 };
  if (hi <= lo) hi = lo + 1;
  const span = hi - lo;
  const mag = Math.pow(10, Math.floor(Math.log10(span)));
  for (const f of [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10]) {
    const step = f * mag;
    const min = Math.floor(lo / step + 1e-9) * step;
    const max = Math.ceil(hi / step - 1e-9) * step;
    const ticks = Math.round((max - min) / step);
    if (ticks <= maxTicks) return { min: +min.toFixed(10), max: +max.toFixed(10), ticks };
  }
  return { min: lo, max: hi, ticks: 5 };
}

let uidSeq = 0;

@Component({
  selector: 'app-meter-panel',
  standalone: true,
  imports: [CommonModule, FormsModule, NgApexchartsModule, StateComponent, SearchSelectDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    :host { display: block; }
    .mp-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem .75rem; margin-bottom: .6rem; }
    .mp-titlewrap { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem .6rem; min-width: 0; }
    .mp-title { margin: 0; font-size: var(--fs-card-title, .9375rem); font-weight: 700; color: var(--mexa-ink); }
    .mp-select { max-width: 14rem; }
    .mp-machine { font-size: var(--fs-label, .8125rem); font-weight: 600; color: var(--mexa-ink-2); }
    .mp-at { display: inline-flex; align-items: center; gap: .25rem; font-size: var(--fs-small, .75rem); color: var(--mexa-ink-3); }
    .mp-at.is-stale { color: #b45309; font-weight: 600; }
    :host-context(.dark) .mp-at.is-stale { color: #f7c667; }
    .mp-at .material-icons { font-size: 14px; }
    .mp-cards { display: grid; gap: .75rem; grid-template-columns: repeat(auto-fit, minmax(14.5rem, 1fr)); margin: .25rem 0 .75rem; }
    .mp-card { border: 1px solid var(--mexa-rule); border-radius: 12px; padding:0.75rem 0.9rem 0.75rem 1.2rem; background: var(--mexa-card); min-width: 0; }
    .mp-label { margin: 0; font-size: var(--fs-label, .8125rem); font-weight: 600; color: var(--mexa-ink-2); }
    .mp-value { display: flex; flex-wrap: wrap; align-items: baseline; gap: .2rem .45rem; margin: .2rem 0 .1rem; font-size: 1.6rem; font-weight: 700; line-height: 1.15;
                color: var(--mexa-ink); font-variant-numeric: tabular-nums; }
    .mp-value small { font-size: .85rem; font-weight: 600; color: var(--mexa-ink-2); }
    .mp-value .mexa-badge { align-self: center; }
    .mp-sub { margin: 0 0 .4rem; font-size: var(--fs-small, .75rem); color: var(--mexa-ink-3); }
    .mp-rows { display: grid; grid-template-columns: auto 1fr; gap: .15rem .6rem; margin: 0; font-size: var(--fs-body, .875rem); }
    .mp-rows dt { color: var(--mexa-ink-3); font-weight: 600; white-space: nowrap; }
    .mp-rows dd { margin: 0; color: var(--mexa-ink); font-variant-numeric: tabular-nums; text-align: right; }
    .mp-phases { display: grid; grid-template-columns: repeat(3, 1fr); gap: .3rem; margin: .35rem 0 .4rem; }
    .mp-phase { border-radius: 8px; padding: .3rem .4rem; text-align: center; min-width: 0; }
    .mp-phase b { display: block; font-size: 11px; font-weight: 700; color: var(--mexa-ink-3); }
    .mp-phase span { font-size: .9rem; font-weight: 700; color: var(--mexa-ink); font-variant-numeric: tabular-nums; }
    .mp-totals { display: grid; gap: .5rem; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); margin: 0 0 1rem; }
    .mp-total { border-radius: 10px; padding: .5rem .7rem; }
    .mp-total dt { margin: 0; font-size: var(--fs-small, .75rem); color: var(--mexa-ink-3); font-weight: 600; }
    .mp-total dd { margin: .1rem 0 0; font-size: 1.05rem; font-weight: 700; color: var(--mexa-ink); font-variant-numeric: tabular-nums; }
    .mp-total dd small { font-size: .75rem; font-weight: 600; color: var(--mexa-ink-2); margin-left: .2rem; }
    .mp-total dd.mp-total-none { font-size: .82rem; font-weight: 600; color: var(--mexa-ink-3); }
    .mp-section { margin: .25rem 0 .4rem; font-size: var(--fs-label, .8125rem); font-weight: 700; color: var(--mexa-ink-2); }
    .mp-chartbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; margin-bottom: .25rem; }
    .mp-basis { margin: .5rem 0 0; font-size: var(--fs-small, .75rem); color: var(--mexa-ink-3); }
    .mexa-seg button { min-height: 32px; padding: .25rem .7rem; font-size: .78rem; }
    .mexa-seg { max-width: 100%; overflow-x: auto; }
    @media (max-width: 400px) { .mexa-seg button { padding: .25rem .45rem; } }
    @media (pointer: coarse) { .mexa-seg button { min-height: 40px; } }
  `],
  template: `
    <section *ngIf="visible" [attr.aria-labelledby]="ids.title">
      <div class="mp-head">
        <div class="mp-titlewrap">
          <h2 class="mp-title" [id]="ids.title">Energy meter</h2>
          <!-- only machines that have sent meter readings are offered -->
          <ng-container *ngIf="!machineId && meters.length > 1; else oneMeter">
            <label class="sr-only" [for]="ids.machine">Machine</label>
            <select appSearchSelect class="mexa-select mp-select" [id]="ids.machine" [ngModel]="selectedId" (ngModelChange)="setMachine($event)">
              <option *ngFor="let m of meters" [ngValue]="m.id">{{ m.serial }}</option>
            </select>
          </ng-container>
          <ng-template #oneMeter><span class="mp-machine">{{ machine?.serial }}</span></ng-template>
          <span class="mp-at" *ngIf="machine" [class.is-stale]="!latest || latest.stale" aria-live="polite">
            <span class="material-icons" aria-hidden="true">{{ !latest || latest.stale ? 'history' : 'schedule' }}</span>{{ asOf }}
          </span>
        </div>
        <div class="mexa-seg" role="group" aria-label="Time range" *ngIf="machine">
          <button type="button" *ngFor="let r of ranges" [attr.aria-pressed]="range === r.key" (click)="setRange(r.key)">{{ r.label }}</button>
        </div>
      </div>

      <app-state *ngIf="state === 'error'" kind="error" title="Could not load the energy meter"
        text="Check the connection, then try again." action="Try again" (act)="reload()"></app-state>
      <app-state *ngIf="state === 'loading'" kind="loading" title="Loading energy meter readings"></app-state>

      <ng-container *ngIf="state === 'ready' && data?.machine">
        <p *ngIf="data.checks?.ct_reversed" class="mexa-note mexa-note-warn">
          This meter reports negative power and more cumulative Export ({{ fmt(latest?.kwh_export, 1) }} Units)
          than Import ({{ fmt(latest?.kwh_import, 1) }} Units). This can indicate reversed current transformers.
          Ask an electrician to check the wiring and CT configuration.
          Energy used is calculated from accepted changes in the meter's total register.
        </p>

        <app-state *ngIf="!latest" kind="empty" icon="sensors_off" title="No meter reading from this machine in the last 5 days"
          text="Check that the machine and its meter are switched on and connected."></app-state>

        <ng-container *ngIf="latest">
          <!-- ── now ── -->
      
<!-- Energy meter KPI cards -->
<div class="mp-cards">

  <!-- POWER -->
  <article class="mp-card mp-card-power" [attr.aria-labelledby]="ids.power">
    <div class="mp-card-top">
      <div>
        <p class="mp-label" [id]="ids.power">Power</p>
        <p class="mp-value">
          {{ fmtAuto(latest.kw_total) }}<small>kW</small>
        </p>
        <p class="mp-sub">Total of three phases</p>
      </div>
      <div class="mp-icon mp-icon-blue">
        <span class="material-icons" aria-hidden="true">bolt</span>
      </div>
    </div>

    <div class="mp-phase-heading">PHASE DISTRIBUTION</div>
    <div class="mp-phases" role="list" aria-label="Power by phase">
      <span class="mp-phase mp-phase-r" role="listitem">
        <b class="mp-phase-r">R</b><span>{{ fmtAuto(latest.kw1) }}</span>
      </span>
      <span class="mp-phase mp-phase-y" role="listitem">
        <b class="mp-phase-y">Y</b><span>{{ fmtAuto(latest.kw2) }}</span>
      </span>
      <span class="mp-phase mp-phase-b" role="listitem">
        <b class="mp-phase-b">B</b><span>{{ fmtAuto(latest.kw3) }}</span>
      </span>
    </div>

    <dl class="mp-rows">
      <ng-container *ngIf="latest.kva_total !== null">
        <dt>Apparent power</dt>
        <dd>{{ fmtAuto(latest.kva_total) }} kVA</dd>
      </ng-container>
      <ng-container *ngIf="latest.kvar_total !== null">
        <dt>Reactive power</dt>
        <dd>{{ fmtAuto(latest.kvar_total) }} kVAr</dd>
      </ng-container>
      <ng-container *ngIf="latest.kw_demand_max !== null || latest.kva_demand_max !== null">
        <dt>Highest demand</dt>
        <dd>{{ fmtAuto(latest.kw_demand_max) }} kW · {{ fmtAuto(latest.kva_demand_max) }} kVA</dd>
      </ng-container>
    </dl>
  </article>

  <!-- VOLTAGE -->
  <article class="mp-card mp-card-voltage" [attr.aria-labelledby]="ids.volt">
    <div class="mp-card-top">
      <div>
        <p class="mp-label" [id]="ids.volt">Voltage</p>
        <p class="mp-value">
          {{ fmt(latest.v_ll_avg, 1) }}<small>V</small>
        </p>
        <p class="mp-sub">Average phase-to-phase</p>
      </div>
      <div class="mp-icon mp-icon-teal">
        <span class="material-icons" aria-hidden="true">electrical_services</span>
      </div>
    </div>

    <div class="mp-status-row" *ngIf="vBand as b">
      <span class="mp-status" [ngClass]="b.badge">
        <span class="material-icons" aria-hidden="true">{{ b.icon }}</span>
        {{ b.label }}
      </span>
      <span class="mp-status-caption">Voltage status</span>
    </div>

    <p class="mp-phase-heading">PHASE-TO-PHASE VOLTAGE</p>
    <div class="mp-phases" role="list" aria-label="Voltage between phases">
      <span class="mp-phase mp-phase-r" role="listitem">
        <b class="mp-phase-r">R–Y</b><span>{{ fmt(latest.v12, 1) }}</span>
      </span>
      <span class="mp-phase mp-phase-y" role="listitem">
        <b class="mp-phase-y">Y–B</b><span>{{ fmt(latest.v23, 1) }}</span>
      </span>
      <span class="mp-phase mp-phase-b" role="listitem">
        <b class="mp-phase-b">B–R</b><span>{{ fmt(latest.v31, 1) }}</span>
      </span>
    </div>

    <dl class="mp-rows">
      <ng-container *ngIf="latest.v1n !== null || latest.v2n !== null || latest.v3n !== null">
        <dt>Phase to neutral</dt>
        <dd>{{ fmt(latest.v1n, 1) }} · {{ fmt(latest.v2n, 1) }} · {{ fmt(latest.v3n, 1) }} V</dd>
      </ng-container>
      <dt>Imbalance</dt>
      <dd>
        {{ vImbalance === null ? '--' : fmt(vImbalance, 1) + ' %' }}
        <span *ngIf="vImbalance !== null && vImbalance > limits.v_imbalance_pct"
              class="mexa-badge mexa-badge-warn">
          Over {{ limits.v_imbalance_pct }} %
        </span>
      </dd>
      <ng-container *ngIf="vMaxRecorded !== null">
        <dt>Highest recorded</dt>
        <dd>{{ fmt(vMaxRecorded, 1) }} V</dd>
      </ng-container>
    </dl>
  </article>

  <!-- CURRENT -->
  <article class="mp-card mp-card-current" [attr.aria-labelledby]="ids.amp">
    <div class="mp-card-top">
      <div>
        <p class="mp-label" [id]="ids.amp">Current</p>
        <p class="mp-value">
          {{ fmtAuto(latest.i_avg) }}<small>A</small>
        </p>
        <p class="mp-sub">Average of three phases</p>
      </div>
      <div class="mp-icon mp-icon-purple">
        <span class="material-icons" aria-hidden="true">speed</span>
      </div>
    </div>

    <p class="mp-phase-heading">PHASE CURRENT</p>
    <div class="mp-phases" role="list" aria-label="Current by phase">
      <span class="mp-phase mp-phase-r" role="listitem">
        <b class="mp-phase-r">R</b><span>{{ fmtAuto(latest.i1) }}</span>
      </span>
      <span class="mp-phase mp-phase-y" role="listitem">
        <b class="mp-phase-y">Y</b><span>{{ fmtAuto(latest.i2) }}</span>
      </span>
      <span class="mp-phase mp-phase-b" role="listitem">
        <b class="mp-phase-b">B</b><span>{{ fmtAuto(latest.i3) }}</span>
      </span>
    </div>

    <dl class="mp-rows">
      <dt>Imbalance</dt>
      <dd>
        {{ iImbalanceText }}
        <span *ngIf="iImbalanceHigh" class="mexa-badge mexa-badge-warn">
          Over {{ limits.i_imbalance_pct }} %
        </span>
      </dd>
      <ng-container *ngIf="latest.i1_max !== null || latest.i2_max !== null || latest.i3_max !== null">
        <dt>Highest recorded</dt>
        <dd>{{ fmtAuto(latest.i1_max) }} · {{ fmtAuto(latest.i2_max) }} · {{ fmtAuto(latest.i3_max) }} A</dd>
      </ng-container>
    </dl>
  </article>

  <!-- POWER FACTOR -->
  <article class="mp-card mp-card-pf" [attr.aria-labelledby]="ids.pf">
    <div class="mp-card-top">
      <div>
        <p class="mp-label" [id]="ids.pf">Power factor</p>
        <p class="mp-value">{{ fmt(latest.pf_avg, 2) }}</p>
        <p class="mp-sub">Target: 0.90 or better</p>
      </div>
      <div class="mp-icon mp-icon-green">
        <span class="material-icons" aria-hidden="true">analytics</span>
      </div>
    </div>

    <div class="mp-status-row" *ngIf="pfBandNow as b">
      <span class="mp-status" [ngClass]="b.badge">
        <span class="material-icons" aria-hidden="true">{{ b.icon }}</span>
        {{ b.label }}
      </span>
      <span class="mp-status-caption">Power factor status</span>
    </div>

    <p class="mp-phase-heading">POWER FACTOR BY PHASE</p>
    <div class="mp-phases" role="list" aria-label="Power factor by phase">
      <span class="mp-phase mp-phase-r" role="listitem">
        <b class="mp-phase-r">R</b><span>{{ fmt(latest.pf1, 2) }}</span>
      </span>
      <span class="mp-phase mp-phase-y" role="listitem">
        <b class="mp-phase-y">Y</b><span>{{ fmt(latest.pf2, 2) }}</span>
      </span>
      <span class="mp-phase mp-phase-b" role="listitem">
        <b class="mp-phase-b">B</b><span>{{ fmt(latest.pf3, 2) }}</span>
      </span>
    </div>

    <dl class="mp-rows" *ngIf="latest.frequency_hz !== null">
      <dt>Frequency</dt>
      <dd>
        {{ fmt(latest.frequency_hz, 2) }} Hz
        <span *ngIf="hzBandNow as b" class="mexa-badge" [ngClass]="b.badge">
          {{ b.label }}
        </span>
      </dd>
    </dl>
  </article>

</div>

          <section *ngIf="thdGroups.length" [attr.aria-labelledby]="ids.thd">
            <h3 class="mp-section" [id]="ids.thd">Total harmonic distortion (THD)</h3>
            <p class="mp-sub">Meter readings in percent.</p>
            <div class="mp-cards">
              <article class="mp-card" *ngFor="let group of thdGroups" [attr.aria-label]="group.label + ' THD'">
                <p class="mp-label">{{ group.label }}</p>
                <div class="mp-phases" role="list" [attr.aria-label]="group.label + ' THD by phase'">
                  <span class="mp-phase" *ngFor="let phase of group.phases; let i = index" role="listitem"
                    [class.mp-phase-r]="i === 0" [class.mp-phase-y]="i === 1" [class.mp-phase-b]="i === 2">
                    <b>{{ phase.label }}</b><span>{{ fmt(phase.value, 2) }}{{ phase.value === null ? '' : ' %' }}</span>
                  </span>
                </div>
              </article>
            </div>
          </section>


          <!-- the meter's own running totals -->
        
<!-- Meter totals -->
<section class="mp-totals-section" aria-labelledby="meter-totals-title">
  <div class="mp-section-heading">
    <div>
      <h3 class="mp-section" id="meter-totals-title">Meter totals</h3>
      <p class="mp-section-sub">Cumulative registers reported by the meter</p>
    </div>
    <!-- when the meter last read these totals (5 Dec 2026: an empty box stood here — its icon,
         "database", is not in the app's icon font) -->
    <span *ngIf="latest" class="mp-totals-at" [class.is-stale]="latest.stale">
      <span class="material-icons" aria-hidden="true">{{ latest.stale ? 'history' : 'schedule' }}</span>{{ totalsAt }}
    </span>
  </div>

  <dl class="mp-totals">

    <div class="mp-total mp-total-energy">
      <div class="mp-total-icon">
        <span class="material-icons" aria-hidden="true">bolt</span>
      </div>
      <div class="mp-total-content">
        <dt>Total energy</dt>
        <dd *ngIf="reported(latest.kwh_total); else notReported">{{ fmt(latest.kwh_total, 1) }}<small>Units</small></dd>
      </div>
    </div>

    <div class="mp-total mp-total-import">
      <div class="mp-total-icon">
        <span class="material-icons" aria-hidden="true">south_west</span>
      </div>
      <div class="mp-total-content">
        <dt>Import energy</dt>
        <dd *ngIf="reported(latest.kwh_import); else notReported">{{ fmt(latest.kwh_import, 1) }}<small>Units</small></dd>
      </div>
    </div>

    <div class="mp-total mp-total-export">
      <div class="mp-total-icon">
        <span class="material-icons" aria-hidden="true">north_east</span>
      </div>
      <div class="mp-total-content">
        <dt>Export energy</dt>
        <dd *ngIf="reported(latest.kwh_export); else notReported">{{ fmt(latest.kwh_export, 1) }}<small>Units</small></dd>
      </div>
    </div>

    <div class="mp-total mp-total-reactive">
      <div class="mp-total-icon">
        <span class="material-icons" aria-hidden="true">waves</span>
      </div>
      <div class="mp-total-content">
        <dt>Reactive energy</dt>
        <dd *ngIf="reported(latest.kvarh_total); else notReported">{{ fmt(latest.kvarh_total, 1) }}<small>kVArh</small></dd>
      </div>
    </div>

    <div class="mp-total mp-total-apparent">
      <div class="mp-total-icon">
        <span class="material-icons" aria-hidden="true">show_chart</span>
      </div>
      <div class="mp-total-content">
        <dt>Apparent energy</dt>
        <dd *ngIf="reported(latest.kvah_total); else notReported">{{ fmt(latest.kvah_total, 1) }}<small>kVAh</small></dd>
      </div>
    </div>

    <div class="mp-total mp-total-runtime">
      <div class="mp-total-icon">
        <span class="material-icons" aria-hidden="true">schedule</span>
      </div>
      <div class="mp-total-content">
        <dt>Meter run time</dt>
        <dd *ngIf="reported(latest.run_hours); else notReported">{{ fmt(latest.run_hours, 1) }}<small>h</small></dd>
      </div>
    </div>

    <div class="mp-total mp-total-interruptions">
      <div class="mp-total-icon">
        <span class="material-icons" aria-hidden="true">power_off</span>
      </div>
      <div class="mp-total-content">
        <dt>Supply interruptions</dt>
        <dd *ngIf="reported(latest.aux_interrupts); else notReported">{{ fmt(latest.aux_interrupts, 0) }}</dd>
      </div>
    </div>

  </dl>
  <ng-template #notReported><dd class="mp-total-none">Not reported</dd></ng-template>
</section>


        </ng-container>

        <!-- ── over the range ── -->
        <ng-container *ngIf="data.summary?.readings">
          <p *ngIf="data.summary.energy_rejected_intervals > 0" class="mexa-note mexa-note-warn mp-incomplete" role="status">
            Some energy intervals were excluded because the meter reset or reported an implausible change.
            Energy used includes accepted intervals only.
          </p>
          <p *ngIf="metric === 'kwh' && data.summary.kwh_used == null" class="mp-basis mp-unknown-energy" role="status">
            Energy used is unavailable: no valid change between total-register readings could be measured.
          </p>
          <div class="mp-chartbar">
            <div class="mexa-seg" role="group" aria-label="Show on the chart">
              <button type="button" *ngFor="let m of metrics" [attr.aria-pressed]="metric === m.key" (click)="setMetric(m.key)">{{ m.label }}</button>
            </div>
            <span class="mp-basis">{{ rangeLong }}</span>
          </div>
          <div role="group" [attr.aria-label]="chartLabel">
            <apx-chart [series]="chart.series" [chart]="chart.chart" [colors]="chart.colors" [stroke]="chart.stroke"
              [xaxis]="chart.xaxis" [yaxis]="chart.yaxis" [annotations]="chart.annotations" [legend]="chart.legend"
              [tooltip]="chart.tooltip" [grid]="chart.grid" [dataLabels]="chart.dataLabels" [markers]="chart.markers"
              [plotOptions]="chart.plotOptions"></apx-chart>
          </div>
          <dl class="mp-totals">
            <ng-container *ngFor="let s of stats">
              <div class="mp-total"><dt>{{ s.label }}</dt><dd>{{ s.value }}<small>{{ s.unit }}</small></dd></div>
            </ng-container>
          </dl>
          <p class="mp-basis">{{ basis }}</p>
        </ng-container>
        <app-state *ngIf="latest && !data.summary?.readings" kind="empty" icon="sensors_off"
          [title]="'No meter reading in ' + rangeLong"
          [text]="range === '5d' ? 'The latest reading above is older than this range.' : 'Look at a longer range.'"
          [action]="range === '5d' ? '' : 'Show the last 5 days'" (act)="setRange('5d')"></app-state>
      </ng-container>
    </section>
  `
})
export class MeterPanelComponent implements OnInit, OnChanges, OnDestroy {

  /** A machine chosen in the dashboard header takes precedence over the
   * panel's own selector. Null keeps the all-machines meter selector. */
  @Input() machineId: number | null = null;

  readonly ranges = RANGES;
  readonly metrics = METRICS;
  readonly fmt = fmt;
  readonly fmtAuto = fmtAuto;
  readonly ids = (() => { const n = ++uidSeq; return { title: `mpTitle${n}`, machine: `mpMachine${n}`, power: `mpPower${n}`,
    volt: `mpVolt${n}`, amp: `mpAmp${n}`, pf: `mpPf${n}`, thd: `mpThd${n}` }; })();

  range: RangeKey = '24h';
  metric: Metric = 'kw';
  data: any = null;
  state: 'loading' | 'ready' | 'error' = 'loading';

  private selected: number | null = null;
  private meterOptions: any[] = [];
  private currentMachine: any = null;
  private query$ = new BehaviorSubject<{ id: number | null; range: RangeKey }>({ id: null, range: this.range });
  private sub?: Subscription;
  private chartCache: any = null;

  constructor(private api: MeterService, private cdr: ChangeDetectorRef) {}

  ngOnChanges(): void {
    this.selected = this.machineId;
    this.currentMachine = null;
    this.beginLoad();
    this.query$.next({ id: this.selected, range: this.range });
  }

  ngOnInit(): void {
    // a new machine or range loads at once; the same one refreshes every 30 s
    // while it is worth asking (see worthPolling)
    this.sub = this.query$.pipe(
      switchMap(q => interval(POLL_MS).pipe(startWith(0), filter((_, i) => i === 0 || this.worthPolling), map(() => q))),
      switchMap(q => {
        const id = q.id ?? this.selected;
        return this.api.forEnergy(id, q.range).pipe(
          map((res: any) => ({ ok: res?.status === 'success' && !!res?.data
            && (id === null || Number(res.data.machine?.id) === id)
            && (!res.data.range?.key || res.data.range.key === q.range), data: res?.data })),
          catchError(() => of({ ok: false, data: null })));
      }))
      .subscribe(({ ok, data }) => {
        if (ok && data) {
          this.data = data;
          this.meterOptions = data.meters ?? [];
          this.currentMachine = data.machine ?? null;
          this.selected = data.machine?.id ?? null;
          this.state = 'ready';
        } else {
          this.data = null;
          this.state = 'error';
        }
        this.chartCache = null;
        this.cdr.markForCheck();
      });
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  /** A confirmed absence stays quiet. Loading/errors remain visible so
   * connection failures cannot be mistaken for a company without meters. */
  get visible(): boolean { return this.state !== 'ready' || !!this.machine; }

  /** Not every 30 s for a company with no meter, nor for a tab in the background.
   *  A first load that failed is tried again: it is not yet known there is none. */
  private get worthPolling(): boolean {
    return !document.hidden && (this.state !== 'ready' || !!this.machine);
  }

  get meters(): any[] { return this.meterOptions; }
  get machine(): any { return this.currentMachine; }
  get selectedId(): number | null { return this.selected; }
  get latest(): any {
    const reading = this.data?.latest;
    const now = Math.max(Date.now(), Number.isFinite(this.data?.range?.to) ? this.data.range.to : 0);
    if (!reading || !Number.isFinite(reading.at) || reading.at > now) return null;
    return { ...reading, stale: reading.stale || now - reading.at > 120_000 };
  }
  get limits(): MeterLimits { return this.data?.limits; }

  get thdGroups(): { label: string; phases: { label: string; value: number | null }[] }[] {
    const latest = this.latest;
    if (!latest) return [];
    const groups = THD_GROUPS.map(group => ({ label: group.label, phases: group.phases.map(phase => ({
      label: phase.label,
      value: Number.isFinite(latest[phase.key]) ? latest[phase.key] as number : null
    })) }));
    return groups.some(group => group.phases.some(phase => phase.value !== null)) ? groups : [];
  }

  private beginLoad(): void {
    this.data = null;
    this.chartCache = null;
    this.state = 'loading';
  }

  setMachine(id: number): void {
    if (this.machineId || !Number.isSafeInteger(id) || !this.meters.some(m => m.id === id) || id === this.selected) return;
    this.selected = id;
    this.currentMachine = this.meters.find(m => m.id === id) ?? null;
    this.beginLoad();
    this.query$.next({ id, range: this.range });
  }

  setRange(r: RangeKey): void {
    if (r === this.range) return;
    this.range = r;
    this.beginLoad();
    this.query$.next({ id: this.selected, range: r });
  }

  setMetric(m: Metric): void { this.metric = m; this.chartCache = null; }

  reload(): void { this.beginLoad(); this.query$.next({ id: this.selected, range: this.range }); }

  get asOf(): string {
    if (this.state === 'error') return 'Readings could not be updated';
    const l = this.latest;
    if (!l) return this.state === 'loading' ? 'Waiting for the first reading…' : 'No reading in the last 5 days';
    const fields = Object.values(l.field_stale || {});
    if (fields.includes(true) && fields.includes(false)) return 'Some readings are older';
    return l.stale ? `No reading since ${dayClock.format(l.at)}` : `As of ${clock.format(l.at)}`;
  }

  /** "Read at 4:44:05 pm", or "Last read 1 Dec, 12:00 am" when the meter has gone quiet. */
  get totalsAt(): string {
    const l = this.latest;
    if (!l) return '';
    return l.stale ? `Last read ${dayClock.format(l.at)}` : `Read at ${clock.format(l.at)}`;
  }

  /** A total the meter sent; anything else says "Not reported" rather than "-- h". */
  reported(value: unknown): boolean { return typeof value === 'number' && Number.isFinite(value); }

  get vBand(): Band { return this.limits ? voltageBand(this.latest?.v_ll_avg, this.limits) : null; }
  get pfBandNow(): Band { return this.limits ? pfBand(this.latest?.pf_avg, this.limits) : null; }
  get hzBandNow(): Band { return this.limits ? hzBand(this.latest?.frequency_hz, this.limits) : null; }

  get vImbalance(): number | null {
    const l = this.latest;
    return l ? imbalancePct([l.v12, l.v23, l.v31]) : null;
  }

  /** Under 1 A a machine is all but idle, and the phases' differences say nothing. */
  get iImbalanceText(): string {
    const l = this.latest;
    if (!l || l.i_avg === null) return '--';
    if (l.i_avg < 1) return 'too little load to judge';
    const p = imbalancePct([l.i1, l.i2, l.i3]);
    return p === null ? '--' : `${fmt(p, 1)} %`;
  }

  get iImbalanceHigh(): boolean {
    const l = this.latest;
    if (!l || l.i_avg === null || l.i_avg < 1 || !this.limits) return false;
    const p = imbalancePct([l.i1, l.i2, l.i3]);
    return p !== null && p > this.limits.i_imbalance_pct;
  }

  get vMaxRecorded(): number | null {
    const l = this.latest;
    if (!l) return null;
    const vs = [l.v12_max, l.v23_max, l.v31_max].filter((v: any) => Number.isFinite(v));
    return vs.length ? Math.max(...vs) : null;
  }

  get rangeLong(): string { return RANGES.find(r => r.key === this.range)!.long; }

  /** The figures under the chart, for the quantity shown. */
  get stats(): { label: string; value: string; unit: string }[] {
    const s = this.data?.summary;
    if (!s) return [];
    switch (this.metric) {
      case 'kw': return [
        { label: 'Average', value: fmtAuto(s.kw.avg), unit: 'kW' },
        { label: 'Lowest', value: fmtAuto(s.kw.min), unit: 'kW' },
        { label: 'Highest', value: fmtAuto(s.kw.max), unit: 'kW' },
        { label: 'Peak load (size)', value: fmtAuto(s.kw.peak), unit: 'kW' },
        { label: 'Highest apparent', value: fmtAuto(s.kva.max), unit: 'kVA' }];
      case 'i': return [
        { label: 'Average', value: fmtAuto(s.i.avg), unit: 'A' },
        { label: 'Highest on a phase', value: fmtAuto(s.i.max), unit: 'A' }];
      case 'v': return [
        { label: 'Lowest', value: fmt(s.v_ll.min, 1), unit: 'V' },
        { label: 'Average', value: fmt(s.v_ll.avg, 1), unit: 'V' },
        { label: 'Highest', value: fmt(s.v_ll.max, 1), unit: 'V' },
        { label: 'Phase to neutral, average', value: fmt(s.v_ln.avg, 1), unit: 'V' }];
      case 'pf': return [
        { label: 'Average', value: fmt(s.pf.avg, 2), unit: '' },
        { label: 'Lowest', value: fmt(s.pf.min, 2), unit: '' },
        { label: 'Frequency', value: `${fmt(s.hz.min, 2)} – ${fmt(s.hz.max, 2)}`, unit: 'Hz' }];
      case 'kwh': return [
        { label: 'Energy used', value: fmt(s.kwh_used, 2), unit: 'Units' },
        { label: 'Import', value: fmt(s.kwh_import, 2), unit: 'Units' },
        { label: 'Export', value: fmt(s.kwh_export, 2), unit: 'Units' },
        { label: 'Reactive', value: fmt(s.kvarh, 2), unit: 'kVArh' },
        { label: 'Apparent', value: fmt(s.kvah, 2), unit: 'kVAh' }];
    }
  }

  get basis(): string {
    const s = this.data?.summary;
    if (!s?.readings) return '';
    const span = s.first_at && s.last_at ? `, ${dayClock.format(s.first_at)} – ${dayClock.format(s.last_at)}` : '';
    const b = this.data.range.bucket_seconds;
    const each = b < 3600 ? `${b / 60}-minute` : `${b / 3600}-hour`;
    return `From ${nf[0].format(s.readings)} meter readings${span}. Each point on the chart is one ${each} interval.`;
  }

  get chartLabel(): string {
    const m = METRICS.find(x => x.key === this.metric)!;
    const what = m.key === 'kwh' ? 'energy used in each interval' : 'average, and the extremes, in each interval';
    return `${m.label} over ${this.rangeLong}: ${what}${m.unit ? `, in ${m.unit}` : ''}.`;
  }

  /* ── the chart ── */

  get chart(): any {
    if (this.chartCache) return this.chartCache;
    const d = this.data;
    const dark = document.documentElement.classList.contains('dark');
    const ink = dark ? '#c7cbd6' : '#4b5262';
    const m = METRICS.find(x => x.key === this.metric)!;

    // every interval of the range, so a gap in readings shows as a gap
    const step = d.range.bucket_seconds * 1000;
    const byT = new Map<number, any>(d.points.map((p: any) => [p.t, p]));
    const times: number[] = [];
    for (let t = Math.floor(d.range.from / step) * step; t <= d.range.to; t += step) times.push(t);
    const line = (key: string) => times.map(t => {
      const value = byT.get(t)?.[key];
      return [t, Number.isFinite(value) ? value : null] as [number, number | null];
    });

    let series: any[];
    let colors: string[];
    let dash: number[];
    let widths: number[];
    const lines: any[] = [];
    switch (this.metric) {
      case 'kw':
        series = [{ name: 'Average', data: line('kw_avg') }, { name: 'Highest', data: line('kw_max') }, { name: 'Lowest', data: line('kw_min') }];
        colors = ['#2b3990', '#9b7ec8', '#17b3a3']; dash = [0, 4, 2]; widths = [2.5, 1.5, 1.5];
        break;
      case 'i':
        series = [{ name: 'Average', data: line('i_avg') }, { name: 'Highest phase', data: line('i_max') }];
        colors = ['#2b3990', '#9b7ec8']; dash = [0, 4]; widths = [2.5, 1.5];
        break;
      case 'v':
        series = [{ name: 'Average', data: line('v_ll_avg') }, { name: 'Highest', data: line('v_ll_max') }, { name: 'Lowest', data: line('v_ll_min') }];
        colors = ['#2b3990', '#9b7ec8', '#17b3a3']; dash = [0, 4, 2]; widths = [2.5, 1.5, 1.5];
        lines.push({ y: d.limits.v_ll_nominal, borderColor: '#64748b', strokeDashArray: 4,
                     label: { text: `${d.limits.v_ll_nominal} V`, borderWidth: 0, style: { background: '#64748b', color: '#fff', fontSize: '11px' } } });
        break;
      case 'pf':
        series = [{ name: 'Average', data: line('pf_avg') }, { name: 'Lowest', data: line('pf_min') }];
        colors = ['#2b3990', '#9b7ec8']; dash = [0, 4]; widths = [2.5, 1.5];
        break;
      default:
        series = [{ name: 'Energy used', data: line('kwh') }];
        colors = ['#2b3990']; dash = [0]; widths = [0];
    }

    const values = series.flatMap(s => s.data.map((p: [number, number | null]) => p[1])).filter((v: any) => v !== null) as number[];
    let lo = Math.min(0, ...values, ...lines.map(l => l.y));
    let hi = Math.max(0, ...values, ...lines.map(l => l.y));
    let axis: { min: number; max: number; ticks: number };
    if (this.metric === 'v') {
      // voltage sits near 415: show the few volts around it in 5 V (or 10 V) steps, not 0–450
      const vStep = Math.max(...values, d.limits.v_ll_nominal) - Math.min(...values, d.limits.v_ll_nominal) > 20 ? 10 : 5;
      const vMin = Math.floor((Math.min(...values, d.limits.v_ll_nominal) - 3) / vStep) * vStep;
      const vMax = Math.ceil((Math.max(...values, d.limits.v_ll_nominal) + 3) / vStep) * vStep;
      axis = { min: vMin, max: vMax, ticks: Math.round((vMax - vMin) / vStep) };
    } else if (this.metric === 'pf') {
      lo = lo < 0 ? -1 : 0; hi = hi > 0 ? 1 : 0;
      axis = { min: lo, max: hi, ticks: lo < 0 && hi > 0 ? 8 : 4 };
    } else {
      axis = niceBounds(lo, hi);
    }
    const digits = this.metric === 'v' ? 0 : axis.max - axis.min >= 10 ? 0 : axis.max - axis.min >= 1 ? 1 : 2;

    this.chartCache = {
      series,
      chart: { type: this.metric === 'kwh' ? 'bar' : 'line', height: 240, toolbar: { show: false }, zoom: { enabled: false },
               animations: { enabled: false }, fontFamily: 'inherit', foreColor: ink },
      plotOptions: { bar: { columnWidth: '70%', borderRadius: 2 } },
      colors,
      stroke: { width: widths, curve: 'straight', dashArray: dash },
      markers: { size: 0, hover: { size: 4 } },
      dataLabels: { enabled: false },
      legend: { show: series.length > 1, position: 'top', horizontalAlign: 'right', fontSize: '12px', markers: { size: 5 } },
      grid: { borderColor: dark ? 'rgba(148,163,184,.18)' : 'rgba(148,163,184,.3)', padding: { right: 12 } },
      xaxis: { type: 'datetime', min: d.range.from, max: d.range.to,
               labels: { datetimeUTC: false, hideOverlappingLabels: true,
                         datetimeFormatter: { day: 'd MMM', hour: 'h TT', minute: 'h:mm TT' } },
               tooltip: { enabled: false } },
      yaxis: { min: axis.min, max: axis.max, tickAmount: axis.ticks,
               title: { text: m.unit || m.label, style: { fontSize: '11px', fontWeight: 600 } },
               // a top tick at -0.0 reads as a reading; it is zero
               labels: { formatter: (v: number) => (v === null || v === undefined ? '' : fmt(Math.abs(v) < 1e-9 ? 0 : v, digits)) } },
      annotations: { yaxis: lines },
      // bars default to intersect: true, which ApexCharts refuses alongside shared
      tooltip: { shared: true, intersect: false, x: { format: 'd MMM, h:mm TT' },
                 y: { formatter: (v: number | null) => (v === null || v === undefined ? 'no reading' : `${fmtAuto(v)}${m.unit ? ' ' + m.unit : ''}`) } }
    };
    return this.chartCache;
  }
}
