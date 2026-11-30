import { Component, DestroyRef, EventEmitter, Input, Output, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DialogFormBase } from '../../shared/dialog-form.base';
import { JobService } from './job.service';
import { SearchSelectDirective } from '../../shared/search-select.directive';
import { AuthService } from '../../core/services/auth.service';

/*
 * Start New Job: a free machine, one of its components, when it started.
 *
 * Every case says what it is (1 Dec 2026, the user: a machine with no
 * components showed an empty "Select a component" and nothing else — "not
 * professional, why was this not tested?"): the machines loading, not
 * loading, none free (and why: no machines yet, or every one busy), a machine
 * with no components (marked in the list, said in words, with the way to add
 * one), its components not loading. A machine with one component has it
 * chosen already. Opened back from adding a component, the machine is chosen.
 */
@Component({
  standalone: true,
  selector: 'app-job-create-modal',
  imports: [CommonModule, FormsModule, RouterLink, SearchSelectDirective],
  templateUrl: './job-create-modal.component.html'
})
export class JobCreateModalComponent extends DialogFormBase implements OnInit {

  /** A machine to start on — back from adding its first component. */
  @Input() machineId: number | null = null;
  @Output() close = new EventEmitter<boolean>();

  form: any = {
    machine_id:   '',
    component_id: '',
    job_start:    ''
  };

  machines:   any[] = [];
  components: any[] = [];
  /** How many machines the company has and how many are busy: why none may be free. */
  meta: { machines_total: number; machines_busy: number } | null = null;
  loadingMachines = true;
  machinesError = '';
  loadingComponents = false;
  componentsError = '';
  saving    = false;
  error     = '';
  private machinesRequest?: Subscription;
  private componentsRequest?: Subscription;
  private destroyRef = inject(DestroyRef);
  private auth = inject(AuthService);

  constructor(private service: JobService) { super(); }

  dismiss() { this.cancel(); }

  get canAddComponent(): boolean { return this.auth.hasAction('component', 'create'); }
  get canAddMachine(): boolean { return this.auth.hasAction('machines', 'create'); }
  get selectedMachine(): any { return this.machines.find(m => m.id === this.form.machine_id) ?? null; }
  /** Loaded, and no machine is free. */
  get noMachines(): boolean { return !this.loadingMachines && !this.machinesError && this.machines.length === 0; }
  /** The machine chosen has no component to run. */
  get noComponents(): boolean {
    return !!this.form.machine_id && !this.loadingComponents && !this.componentsError && this.components.length === 0;
  }
  get canStart(): boolean {
    return !this.saving && !this.loadingMachines && !this.machinesError && !this.loadingComponents && !this.noMachines
      && !this.noComponents && !this.componentsError;
  }
  /** "No machine is free": every one busy, or none yet. */
  get busyText(): string {
    const total = this.meta?.machines_total ?? 0;
    return total === 1 ? 'The company’s one machine has a job running.' : total ? `All ${total} machines have a job running.` : 'Every machine has a job running.';
  }

  ngOnInit() {
    this.loadData();
    // Default job_start to now (local datetime-local format)
    const now = new Date();
    now.setSeconds(0, 0);
    this.form.job_start = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }

  loadData() {
    this.machinesRequest?.unsubscribe();
    this.loadingMachines = true;
    this.machinesError = '';
    this.machinesRequest = this.service.getAvailableMachines().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (res: any) => {
        this.machines = res?.data || [];
        this.meta = res?.meta ?? null;
        this.loadingMachines = false;
        const wanted = Number(this.machineId);
        if (wanted && !this.form.machine_id && this.machines.some(m => m.id === wanted)) {
          this.form.machine_id = wanted;
          this.onMachineChange();
        }
        this.touch();
      },
      error: () => {
        this.loadingMachines = false;
        this.machinesError = 'Could not load the machines.';
        this.touch();
      }
    });
  }

  /** "VMC - 2 - F — no components": seen before it is chosen (the count comes with the list). */
  machineLabel(m: any): string {
    return m?.components === 0 ? `${m.machine_serial_no} — no components` : m?.machine_serial_no;
  }

  /** "Flange Housing · PN-4471 · OP-10 — target 250": two operations of one part told apart. */
  componentLabel(c: any): string {
    return `${[c.part_name, c.part_number, c.operation_number].filter(v => v != null && String(v).trim()).join(' · ')} — target ${c.target}`;
  }

  onMachineChange() {
    this.componentsRequest?.unsubscribe();
    this.error = '';
    this.componentsError = '';
    this.form.component_id = '';
    this.components = [];
    this.loadingComponents = !!this.form.machine_id;
    if (this.form.machine_id) {
      this.componentsRequest = this.service.getComponents(this.form.machine_id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (res: any) => {
          this.components = res?.data || [];
          // one component: nothing to choose
          if (this.components.length === 1 && !this.form.component_id) this.form.component_id = this.components[0].id;
          this.loadingComponents = false;
          this.touch();
        },
        error: () => { this.loadingComponents = false; this.componentsError = 'Could not load this machine’s components.'; this.touch(); }
      });
    }
  }

  save() {
    if (this.saving || this.loadingComponents) return;
    this.error = '';
    if (!this.form.machine_id)   { this.error = 'Please select a machine.';   return; }
    if (this.noComponents)       return;                       // said under the machine, with the way to add one
    if (!this.form.component_id) { this.error = 'Please select a component.'; return; }
    if (!this.components.some(c => Number(c.id) === Number(this.form.component_id))) { this.error = 'Select a component belonging to this machine.'; return; }
    if (!this.form.job_start)    { this.error = 'Please enter job start time.'; return; }

    this.saving = true;
    this.service.startJob({ ...this.form }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saving = false;
        this.touch();
        this.close.emit(true);
      },
      error: (err: any) => {
        this.saving = false;
        this.error  = err?.error?.message || 'Failed to start job. Try again.';
        /* Without this the button stays on "Saving…" and the reason the job
           was not started is never shown. */
        this.touch();
      }
    });
  }

  cancel() { this.close.emit(false); }
}
