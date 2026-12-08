import { Component, OnInit, OnDestroy, ChangeDetectorRef, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { StateComponent } from '../../shared/state/state.component';
import { SkeletonRowsComponent } from '../../shared/skeleton-rows.component';
import { qty } from '../../shared/format-number';
import { MEXA_TABLE } from '../../shared/table/mexa-table';
import { TableState } from '../../shared/table/table-state';
import { nameList } from '../downtime-dashboard/downtime-cost';
import { HourRatesService, HourRate } from './hour-rates.service';

/** One machine's row: what is saved, and what is typed in the dialog. */
interface RateRow { id: number; name: string; model: string | null; saved: number | null; value: number | null; }

const toRate = (v: unknown): number | null =>
  v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

const MAX_RATE = 1000000;

/**
 * Master → Machine Hour Rates: what an hour of each machine costs, in rupees.
 * The Downtime and OEE screens price lost time with it (Loading for 2 hours on
 * a ₹200-an-hour machine = ₹400).
 *
 * A page of its own since 8 Dec 2026. The rates sat on the Energy "Tariff &
 * Rates" page, so a company without Energy could not set them; the user:
 * "Energy and Machine hour rate separate pages; super admin shows or hides
 * each; taking one away must not affect the other". S&T gives a company this
 * page (page:hour-rates) apart from Energy (page:analytics-energy:settings,
 * Master → Energy Tariff).
 *
 * View lists the rates; Edit (page:hour-rates:edit) opens one dialog for every
 * machine and saves the changed ones in one request — all of them or none.
 */
@Component({
  selector: 'app-hour-rates',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, StateComponent, SkeletonRowsComponent, ...MEXA_TABLE],
  template: `
  <div class="mexa-titlebar">
    <div class="titlebar w-fit flex items-center gap-2 text-white">
      <span class="material-icons" aria-hidden="true">currency_rupee</span>
      <h1 class="mexa-title">Machine Hour Rates</h1>
    </div>
    <span class="mexa-titlebar-spacer"></span>
    <a *ngIf="canSeeDowntime" routerLink="/downtime-analysis" class="mexa-submit flex items-center gap-2">
      Go to Downtime Dashboard <span class="ui-tab-icon material-icons" aria-hidden="true">east</span></a>
  </div>

  <section class="mexa-card p-4" aria-labelledby="hrTitle">
    <div class="hr-head">
      <div>
        <h2 id="hrTitle" class="mexa-card-title mexa-card-title-left">Machine hour rate — ₹ per hour</h2>
        <p class="mexa-card-hint">
          What an hour of each machine costs. Downtime is priced with it: Loading for 2 hours on a ₹200-an-hour machine costs ₹400.
        </p>
      </div>
      <button *ngIf="canEdit" type="button" class="ui-btn ui-btn-primary" (click)="openRates()"
              [disabled]="loading || !rates.length" data-testid="hr-edit">
        <span class="ui-tab-icon material-icons" aria-hidden="true">edit</span>Edit hour rates
      </button>
    </div>

    <!-- machines with no rate: named, with where to set it (one line, as every problem note) -->
    <p *ngIf="!loading && unset.length" class="mexa-note mexa-note-warn mt-2" role="status" data-testid="hr-unset">
      <strong>No hour rate for {{ unsetNames }}</strong> — their downtime is not priced.
      <button *ngIf="canEdit" type="button" class="mexa-note-action" (click)="openRates()">Set hour rates</button>
    </p>

    <div class="mexa-tablewrap mt-2" tabindex="0" role="region" aria-label="Machine hour rates">
      <table class="mexa-table" [mexaTable]="rateTable">
        <caption class="sr-only">Hour rate of each machine, in rupees per hour</caption>
        <thead>
          <tr><th scope="col" mexaCol="name">Machine</th><th scope="col" class="col-md" mexaCol="model">Model</th>
              <th scope="col" class="qty" mexaCol="saved">₹ per hour</th></tr>
        </thead>
        <tbody *ngIf="loading" appSkeletonRows [cols]="3" [rows]="4" label="Loading hour rates…"></tbody>
        <tbody *ngIf="!loading">
          <tr *ngFor="let r of rates | tableView:rateTable:rateTable.version; trackBy: rateKey">
            <th scope="row" class="strong hr-name">{{ r.name }}</th>
            <td class="col-md">{{ r.model || '--' }}</td>
            <td class="num qty" [class.muted]="r.saved === null">{{ r.saved === null ? 'Not set' : qty(r.saved, 2) }}</td>
          </tr>
          <tr *ngIf="!rates.length"><td colspan="3" class="mexa-empty">
            <app-state *ngIf="loadError; else none" kind="error" title="Could not load the hour rates"
                       [text]="loadError" action="Try again" (act)="load()"></app-state>
            <ng-template #none>
              <app-state icon="precision_manufacturing" title="No machines yet"
                         text="Add machines on Master → Machines; their hour rates are set here."></app-state>
            </ng-template>
          </td></tr>
        </tbody>
      </table>
    </div>
  </section>

  <!-- ── EDIT HOUR RATES ── every machine at once, in the one dialog every form uses -->
  <div *ngIf="showRates" class="ui-overlay">
    <div class="ui-dialog ui-dialog-lg" role="dialog" aria-modal="true" aria-labelledby="hrFormTitle">
      <div class="ui-dialog-header">
        <div>
          <h2 id="hrFormTitle" class="ui-dialog-title">Edit hour rates</h2>
          <p class="ui-dialog-subtitle">₹ per hour for each machine. Leave a machine blank if its rate is not known.</p>
        </div>
        <button type="button" class="ui-close" (click)="closeRates()" aria-label="Close without saving">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <form (ngSubmit)="saveRates()" class="contents" novalidate>
        <div class="ui-dialog-body">
          <div *ngIf="ratesError" id="hrError" class="ui-alert ui-alert-error mb-4" role="alert">{{ ratesError }}</div>
          <div class="mexa-tablewrap" tabindex="0" role="region" aria-label="Hour rates to edit">
            <table class="mexa-table is-compact">
              <caption class="sr-only">Type each machine's hour rate in rupees per hour</caption>
              <thead>
                <tr><th scope="col">Machine</th><th scope="col" class="col-md">Model</th><th scope="col" class="qty">₹ per hour</th></tr>
              </thead>
              <tbody>
                <tr *ngFor="let r of rates; trackBy: rateKey" [class.hr-changed]="isChanged(r)">
                  <th scope="row" class="strong hr-name">{{ r.name }}</th>
                  <td class="col-md">{{ r.model || '--' }}</td>
                  <td class="qty">
                    <input type="number" min="0" max="1000000" step="0.01" inputmode="decimal" class="ui-input hr-input"
                           [id]="'hr-rate-' + r.id" [(ngModel)]="r.value" [ngModelOptions]="{ standalone: true }" placeholder="--"
                           [disabled]="ratesSaving"
                           [attr.aria-label]="'Hour rate of ' + r.name + ', rupees per hour'"
                           [attr.aria-invalid]="badRate(r.value) ? true : null"
                           [attr.aria-describedby]="badRate(r.value) && ratesError ? 'hrError' : null">
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="ui-dialog-footer is-split">
          <p class="ui-hint !mt-0" aria-live="polite">{{ changedRates.length ? changedRates.length + ' changed, not saved yet' : 'Nothing changed yet' }}</p>
          <div class="flex items-center gap-2">
            <button type="button" class="ui-btn ui-btn-ghost" (click)="closeRates()" [disabled]="ratesSaving">
              <span class="ui-tab-icon material-icons" aria-hidden="true">close</span>Cancel</button>
            <button type="submit" class="ui-btn ui-btn-primary" [disabled]="ratesSaving || !changedRates.length">
              <span class="ui-tab-icon material-icons" aria-hidden="true">save</span>
              <span *ngIf="ratesSaving" class="ui-spinner" aria-hidden="true"></span>
              {{ ratesSaving ? 'Saving…' : 'Save hour rates' }}
            </button>
          </div>
        </div>
      </form>
    </div>
  </div>
  `,
  styles: [`
    /* a block, not the default inline: the page's blocks inside an inline host
       hit-test oddly (the host answers for its own row buttons) */
    :host { display: block; }
    .hr-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: .75rem; }
    .hr-head > div { flex: 1 1 18rem; }
    .hr-name { text-align: left; }
    .hr-input { max-width: 9rem; text-align: right; font-variant-numeric: tabular-nums; }
    .hr-input[aria-invalid="true"] { border-color: #c32b3f; }
    /* a typed rate that is not saved yet */
    tr.hr-changed th, tr.hr-changed td { background: var(--mexa-row-alt); }
  `]
})
export class HourRatesComponent implements OnInit, OnDestroy {
  rates: RateRow[] = [];
  loading = false;
  loadError = '';

  showRates = false;
  ratesSaving = false;
  ratesError = '';

  /* The table's header (shared/table): sort any column, filter the models. */
  readonly rateTable = new TableState<RateRow>([
    { key: 'name' }, { key: 'model', filter: 'list' }, { key: 'saved', type: 'number' }
  ]);
  readonly qty = qty;
  readonly canEdit: boolean;
  readonly canSeeDowntime: boolean;
  private destroy$ = new Subject<void>();

  constructor(private svc: HourRatesService, auth: AuthService, private toast: ToastService,
              private cdr: ChangeDetectorRef, private host: ElementRef<HTMLElement>) {
    this.canEdit = auth.hasAction('hour-rates', 'edit');
    this.canSeeDowntime = auth.hasPermission('page:analytics-downtime');
  }

  ngOnInit(): void { this.load(); }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  /**
   * Every active machine with its rate, in the order the plant counts them.
   * `keepTyped`: read the list again under an open dialog without losing what
   * was typed (after a save refused because a machine had gone).
   */
  load(keepTyped = false): void {
    const typed = keepTyped ? new Map(this.rates.map(r => [r.id, r.value])) : null;
    this.loading = !keepTyped;
    this.loadError = '';
    this.cdr.markForCheck();
    this.svc.list().pipe(takeUntil(this.destroy$)).subscribe({
      next: res => {
        this.rates = (res?.data ?? []).map((m: HourRate) => {
          const saved = toRate(m.hour_rate);
          return { id: m.id, name: m.machine_serial_no, model: m.model ? String(m.model).trim() : null,
                   saved, value: typed?.has(m.id) ? typed.get(m.id)! : saved };
        });
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: err => {
        this.loading = false;
        if (!keepTyped) {
          this.rates = [];
          this.loadError = err?.error?.code === 'NOT_IN_PLAN'
            ? 'Your plan does not include Machine Hour Rates. Contact S&T to add it.'
            : err?.status === 403
              ? 'This account cannot open Machine Hour Rates. Ask your company admin.'
              : 'Check the connection, then try again.';
        }
        this.cdr.markForCheck();
      }
    });
  }

  rateKey(_: number, r: RateRow): number { return r.id; }

  /** Machines with no rate saved: their downtime shows "Not priced". */
  get unset(): RateRow[] { return this.rates.filter(r => r.saved === null); }
  get unsetNames(): string { return nameList(this.unset.map(r => r.name)); }

  openRates(): void {
    if (!this.canEdit || !this.rates.length) return;
    for (const r of this.rates) r.value = r.saved;   // start from what is saved
    this.ratesError = '';
    this.showRates = true;
    this.cdr.markForCheck();
  }

  /** Closing without saving drops what was typed. */
  closeRates(): void {
    if (this.ratesSaving) return;
    for (const r of this.rates) r.value = r.saved;
    this.ratesError = '';
    this.showRates = false;
    this.cdr.markForCheck();
  }

  /** A rate the API would refuse: below 0, above 10,00,000, or not a number. */
  badRate(v: unknown): boolean {
    if (v === null || v === undefined || v === '') return false;
    const n = Number(v);
    return !Number.isFinite(n) || n < 0 || n > MAX_RATE;
  }

  isChanged(r: RateRow): boolean { return toRate(r.value) !== r.saved; }

  get changedRates(): RateRow[] { return this.rates.filter(r => this.isChanged(r)); }

  /** Saves only the machines whose rate changed, in one request: all of them, or none. */
  saveRates(): void {
    const changed = this.changedRates;
    if (!changed.length || this.ratesSaving) return;
    const bad = changed.find(r => this.badRate(r.value));
    if (bad) {
      this.ratesError = `${bad.name}: an hour rate must be from 0 to 10,00,000 rupees.`;
      this.cdr.detectChanges();
      this.host.nativeElement.querySelector<HTMLInputElement>(`#hr-rate-${bad.id}`)?.focus();
      return;
    }
    this.ratesSaving = true;
    this.ratesError = '';
    this.cdr.markForCheck();
    this.svc.save(changed.map(r => ({ id: r.id, hour_rate: toRate(r.value) })))
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: res => {
          const stored = new Map((res?.data ?? []).map(m => [m.id, toRate(m.hour_rate)]));
          for (const r of changed) {
            r.saved = stored.has(r.id) ? stored.get(r.id)! : toRate(r.value);
            r.value = r.saved;
          }
          this.rates = [...this.rates];   // the table re-sorts by the new figures
          this.ratesSaving = false;
          this.showRates = false;
          this.toast.success(res?.message || (changed.length === 1 ? 'Hour rate saved' : `${changed.length} hour rates saved`));
          this.cdr.markForCheck();
        },
        error: err => {
          this.ratesSaving = false;
          this.ratesError = err?.error?.message || 'Could not save the hour rates, and nothing was changed. Try again.';
          // a machine was removed meanwhile: read the list again, keeping what was typed
          if (err?.status === 404) this.load(true);
          this.cdr.markForCheck();
        }
      });
  }
}
