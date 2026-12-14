import { Component, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Subject, takeUntil, catchError, of } from 'rxjs';
import { EnergyDashboardService } from '../energy-dashboard/energy-dashboard.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { StateComponent } from '../../shared/state/state.component';
import { SkeletonRowsComponent } from '../../shared/skeleton-rows.component';
import { SearchSelectDirective } from '../../shared/search-select.directive';
import { MEXA_TABLE } from '../../shared/table/mexa-table';
import { TableState } from '../../shared/table/table-state';

/**
 * Master → Energy Tariff: the electricity tariff — ₹ per Unit, company-wide
 * or per machine — and the overload threshold. The Energy and Factory
 * dashboards price energy with it.
 *
 * Opened by the Energy "Tariff" permission (page:analytics-energy:settings),
 * the one the API checks before saving a tariff.
 *
 * Machine hour rates (₹ per hour, for downtime cost) were on this page too,
 * as "Tariff & Rates", until 8 Dec 2026. They are a page of their own now,
 * Master → Machine Hour Rates (page:hour-rates): S&T gives a company either
 * without the other, so a company without Energy still prices its downtime.
 */
@Component({
  selector: 'app-energy-tariff',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, StateComponent, SkeletonRowsComponent, SearchSelectDirective, ...MEXA_TABLE],
  template: `
  <header class="workspace-heading">
    <div class="workspace-heading-main">
      <p class="workspace-eyebrow">Resource pricing</p>
      <h1 class="workspace-title">Energy Tariff</h1>
      <p class="workspace-description">Set the electricity tariff used for energy cost on every dashboard.</p>
    </div>
    <a routerLink="/energy-dashboard" class="ui-btn ui-btn-ghost">Energy Dashboard <span class="ui-tab-icon material-icons" aria-hidden="true">east</span></a>
  </header>

  <section class="mexa-card p-4" aria-labelledby="tfListTitle">
    <div class="tf-head">
      <div>
        <h2 id="tfListTitle" class="mexa-card-title mexa-card-title-left">Electricity tariff — ₹ per Unit</h2>
        <p class="mexa-card-hint">
          The EB rate. The <strong>Company default</strong> prices every machine; a row for one machine overrides it.
          Cost appears on the Energy and Factory dashboards once a price is set.
        </p>
        <p *ngIf="canSeeRates" class="mexa-card-hint" data-testid="tf-rates-moved">
          Each machine's ₹ per hour, for downtime cost, is on <a routerLink="/hour-rates" class="mexa-kpi-link">Machine Hour Rates</a>.
        </p>
      </div>
      <button type="button" class="ui-btn ui-btn-primary" (click)="openTariff()">
        <span class="ui-tab-icon material-icons" aria-hidden="true">add</span>Add tariff
      </button>
    </div>
    <div class="mexa-tablewrap mt-2" tabindex="0" role="region" aria-label="Configured tariffs">
      <table class="mexa-table" [mexaTable]="tariffTable">
        <caption class="sr-only">Configured energy tariffs and limits</caption>
        <thead>
          <tr><th scope="col" mexaCol="scope">Scope</th><th scope="col" class="qty" mexaCol="cost_per_kwh">Cost per Unit</th>
              <th scope="col" class="col-md" mexaCol="currency">Currency</th>
              <th scope="col" class="qty" mexaCol="overload_kw">Overload above</th><th scope="col" class="actions"><span class="sr-only">Actions</span></th></tr>
        </thead>
        <tbody *ngIf="loading" appSkeletonRows [cols]="5" [rows]="3" label="Loading tariffs…"></tbody>
        <tbody *ngIf="!loading">
          <tr *ngFor="let s of settings | tableView:tariffTable:tariffTable.version">
            <td class="strong">{{ s.machine_serial_no || 'Company default' }}</td>
            <td class="num qty">{{ s.cost_per_kwh ?? '--' }}</td>
            <td class="col-md">{{ s.currency }}</td>
            <td class="num qty">{{ s.overload_kw ? s.overload_kw + ' kW' : '--' }}</td>
            <td class="actions"><button type="button" class="ui-btn ui-btn-ghost ui-btn-xs" (click)="edit(s)"
                        [attr.aria-label]="'Edit tariff for ' + (s.machine_serial_no || 'company default')">
              <span class="material-icons" aria-hidden="true">edit</span>Edit</button></td>
          </tr>
          <tr *ngIf="!settings.length">
            <td colspan="5" class="mexa-empty">
              <app-state title="No tariff set yet" text="Energy shows in Units until one is. Add one with “Add tariff”."></app-state>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <!-- ══ the forms: the same dialog as every other page (they used to sit in the page) ══ -->

  <!-- ── ADD / EDIT TARIFF ── -->
  <div *ngIf="showTariff" class="ui-overlay">
    <div class="ui-dialog" role="dialog" aria-modal="true" aria-labelledby="tfFormTitle">
      <div class="ui-dialog-header">
        <div>
          <h2 id="tfFormTitle" class="ui-dialog-title">{{ editing ? 'Edit tariff' : 'Add tariff' }}</h2>
          <p class="ui-dialog-subtitle">₹ per Unit. The company default prices every machine; a machine's own tariff overrides it.</p>
        </div>
        <button type="button" class="ui-close" (click)="closeTariff()" aria-label="Close without saving">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <form (ngSubmit)="save()" class="contents" novalidate>
        <div class="ui-dialog-body">
          <div id="tfError" *ngIf="error" class="ui-alert ui-alert-error mb-4" role="alert">{{ error }}</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div class="sm:col-span-2">
              <label for="tfMachine" class="ui-label">Applies to</label>
              <select appSearchSelect id="tfMachine" class="ui-input" [(ngModel)]="form.machine_id" name="tfMachine" [disabled]="editing"
                      [attr.aria-describedby]="editing ? 'tfMachineHint' : null">
                <option [ngValue]="null">Company default</option>
                <option *ngFor="let m of machines" [ngValue]="m.id">{{ m.machine_serial_no }}</option>
              </select>
              <p *ngIf="editing" id="tfMachineHint" class="ui-hint">To price another machine, add a tariff for it.</p>
            </div>
            <div>
              <label for="tfCost" class="ui-label">Cost per Unit</label>
              <input id="tfCost" type="number" min="0" step="0.01" class="ui-input" [(ngModel)]="form.cost_per_kwh" name="tfCost"
                     [class.is-invalid]="costError" [attr.aria-invalid]="costError ? true : null"
                     [attr.aria-describedby]="error ? 'tfError' : null">
            </div>
            <div>
              <label for="tfCurrency" class="ui-label">Currency</label>
              <input id="tfCurrency" type="text" maxlength="8" class="ui-input" [(ngModel)]="form.currency" name="tfCurrency">
            </div>
            <div>
              <label for="tfOverload" class="ui-label">Overload above (kW)</label>
              <input id="tfOverload" type="number" min="0" step="0.1" class="ui-input" [(ngModel)]="form.overload_kw" name="tfOverload"
                     [class.is-invalid]="overloadError" [attr.aria-invalid]="overloadError ? true : null"
                     [attr.aria-describedby]="error ? 'tfError' : null">
            </div>
          </div>
        </div>

        <div class="ui-dialog-footer is-split">
          <p class="ui-hint !mt-0">A cost per Unit, an overload limit, or both.</p>
          <div class="flex items-center gap-2">
            <button type="button" class="ui-btn ui-btn-ghost" (click)="closeTariff()" [disabled]="saving">
            <span class="ui-tab-icon material-icons" aria-hidden="true">close</span>
            Cancel</button>
            <button type="submit" class="ui-btn ui-btn-primary" [disabled]="saving">
<span class="ui-tab-icon material-icons" aria-hidden="true">save</span>
              <span *ngIf="saving" class="ui-spinner" aria-hidden="true"></span>
              {{ saving ? 'Saving…' : 'Save tariff' }}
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
    .tf-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: .75rem; }
    .tf-head > div { flex: 1 1 18rem; }
  `]
})
export class EnergyTariffComponent implements OnInit, OnDestroy {
  machines: any[] = [];
  settings: any[] = [];

  /* The tables' headers (shared/table, 29 Oct 2026): sort any column, filter or search it. */
  readonly tariffTable = new TableState<any>([
    { key: 'scope', value: s => s.machine_serial_no || 'Company default' },
    { key: 'cost_per_kwh', type: 'number' }, { key: 'currency', filter: 'list' }, { key: 'overload_kw', type: 'number' }
  ]);
  form: any = this.blank();
  /* Add / Edit tariff opens in the same dialog as every other form in the
     app; the tariff form used to sit in the page itself. */
  showTariff = false;
  editing = false;
  loading = false;
  saving = false;
  error = '';
  costError = false;
  overloadError = false;
  private destroy$ = new Subject<void>();

  /** Machine Hour Rates, a page of its own: pointed to for whoever may open it. */
  readonly canSeeRates: boolean;

  constructor(private svc: EnergyDashboardService, auth: AuthService,
              private toast: ToastService, private cdr: ChangeDetectorRef) {
    this.canSeeRates = auth.hasPermission('page:hour-rates');
  }

  ngOnInit(): void {
    this.svc.getMeta().pipe(takeUntil(this.destroy$), catchError(() => of(null)))
      .subscribe((res: any) => { this.machines = res?.data?.machines ?? []; this.cdr.markForCheck(); });
    this.load();
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  private blank() { return { machine_id: null, cost_per_kwh: null, currency: 'INR', overload_kw: null }; }

  load(): void {
    this.loading = true; this.cdr.markForCheck();
    this.svc.getSettings().pipe(takeUntil(this.destroy$), catchError(() => of(null)))
      .subscribe((res: any) => { this.loading = false; this.settings = res?.data ?? []; this.cdr.markForCheck(); });
  }

  openTariff(): void {
    this.reset();
    this.showTariff = true;
  }

  edit(s: any): void {
    this.reset();
    this.form = { machine_id: s.machine_id ?? null, cost_per_kwh: s.cost_per_kwh, currency: s.currency || 'INR', overload_kw: s.overload_kw };
    this.editing = true;
    this.showTariff = true;
  }

  closeTariff(): void {
    if (this.saving) return;
    this.showTariff = false;
    this.reset();
  }

  reset(): void { this.form = this.blank(); this.editing = false; this.error = ''; this.costError = this.overloadError = false; }

  /** Said before sending: a price or a limit, neither negative. */
  private validate(): boolean {
    const cost = this.form.cost_per_kwh, over = this.form.overload_kw;
    this.costError = cost !== null && cost !== '' && Number(cost) < 0;
    this.overloadError = over !== null && over !== '' && Number(over) < 0;
    if ((cost === null || cost === '') && (over === null || over === '')) {
      this.error = 'Enter a cost per Unit, an overload limit, or both.';
      this.costError = true;
      return false;
    }
    if (this.costError || this.overloadError) { this.error = 'Cost and overload limit cannot be negative.'; return false; }
    this.error = '';
    return true;
  }

  save(): void {
    if (!this.validate()) { this.cdr.markForCheck(); return; }
    this.saving = true; this.cdr.markForCheck();
    this.svc.saveSettings(this.form).pipe(takeUntil(this.destroy$)).subscribe({
      next: () => {
        this.saving = false;
        this.showTariff = false;
        this.toast.success('Tariff saved');
        this.reset();
        this.load();
      },
      error: err => {
        this.saving = false;
        this.error = err?.error?.message || 'Could not save the tariff. Try again.';
        this.cdr.markForCheck();
      }
    });
  }
}
