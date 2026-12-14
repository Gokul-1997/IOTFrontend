import { ChangeDetectorRef, Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormBuilder, Validators, ReactiveFormsModule, FormGroup } from '@angular/forms';
import { OperatorService } from '../operators/operator.service';
import { ShiftsService } from '../shifts/shifts.service';
import { AssignmentService } from './assignment.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { SearchSelectDirective } from '../../shared/search-select.directive';

@Component({
  standalone: true,
  selector: 'app-operator-shift',
  imports: [CommonModule, ReactiveFormsModule, SearchSelectDirective],
  templateUrl: './operator-shift.component.html',
  styleUrls: ['./assignment.component.scss']
})
export class OperatorShiftComponent implements OnInit {

  operators: any[] = [];
  shifts: any[] = [];
  saving = false;
  loading = true;
  error = '';
  private readonly destroyRef = inject(DestroyRef);

  form!: FormGroup;

  constructor(
    private fb: FormBuilder,
    private operatorService: OperatorService,
    private shiftService: ShiftsService,
    private assignmentService: AssignmentService,
    public auth: AuthService,
    private toast: ToastService,
    private cdr: ChangeDetectorRef
  ) { }

  ngOnInit() {
    this.form = this.fb.group({
      operator_id: ['', Validators.required],
      shift_id: ['', Validators.required],
      effective_from: ['', Validators.required]
    });
    this.loadOptions();
  }

  loadOptions() {
    this.loading = true; this.error = '';
    forkJoin({
      operators: this.operatorService.getAll({ limit: 500 }),
      shifts: this.shiftService.getShifts()
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ operators, shifts }: any) => {
        this.operators = Array.isArray(operators) ? operators : (operators?.data || []);
        this.shifts = Array.isArray(shifts) ? shifts : (shifts?.data || []);
        this.loading = false; this.cdr.markForCheck();
      },
      error: () => {
        this.loading = false; this.error = 'Could not load operators and shifts. Try again to continue.';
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

    this.assignmentService.assignOperatorShift(this.form.value).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saving = false;
        this.toast.success('Operator assigned to shift');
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
