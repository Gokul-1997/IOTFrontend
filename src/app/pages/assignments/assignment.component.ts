import { ChangeDetectorRef, Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { OperatorService } from '../operators/operator.service';
import { MachinesService } from '../machines/machines.service';
import { AssignmentService } from './assignment.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { SearchSelectDirective } from '../../shared/search-select.directive';

@Component({
  standalone: true,
  selector: 'app-assignment',
  imports: [CommonModule, ReactiveFormsModule, SearchSelectDirective],
  templateUrl: './assignment.component.html',
  styleUrls: ['./assignment.component.scss']
})
export class AssignmentComponent implements OnInit {

  operators: any[] = [];
  machines: any[] = [];
  saving = false;
  loading = true;
  error = '';
  private readonly destroyRef = inject(DestroyRef);

  form!: FormGroup;

  constructor(
    private fb: FormBuilder,
    private operatorService: OperatorService,
    private machineService: MachinesService,
    private assignmentService: AssignmentService,
    public auth: AuthService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef
  ) { }

  ngOnInit() {
    this.form = this.fb.group({
      operator_id: ['', Validators.required],
      machine_id: ['', Validators.required],
      assigned_from: ['', Validators.required]
    });
    this.loadOptions();
  }

  loadOptions() {
    this.loading = true; this.error = '';
    forkJoin({
      operators: this.operatorService.getAll({ limit: 500 }),
      machines: this.machineService.getAllForDropdown()
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ operators, machines }: any) => {
        this.operators = Array.isArray(operators) ? operators : (operators?.data || []);
        this.machines = Array.isArray(machines) ? machines : (machines?.data || []);
        this.loading = false; this.cdr.markForCheck();
      },
      error: () => {
        this.loading = false; this.error = 'Could not load operators and machines. Try again to continue.';
        this.cdr.markForCheck();
      }
    });
  }

  invalid(name: string): boolean {
    const control = this.form.get(name);
    return !!control && control.invalid && control.touched;
  }

  submit() {
    if (!this.auth.hasAction('assignments', 'create') || this.saving || this.loading || this.error) return;
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }

    this.saving = true;

    this.assignmentService.assignOperatorMachine(this.form.value).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saving = false;
        this.toast.success('Operator assigned to machine');
        this.form.reset();
        this.cdr.markForCheck();
      },
      /* the app's own message, not the browser's alert() box */
      error: (err: any) => {
        this.saving = false;
        this.toast.error(err?.error?.message || 'Assignment failed');
        this.cdr.markForCheck();
      }
    });
  }
}
