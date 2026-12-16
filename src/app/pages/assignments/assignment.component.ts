import { ChangeDetectorRef, Component, OnInit, DestroyRef, inject } from '@angular/core';
import { forkJoin, Subscription } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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
  loadingOptions = false;
  optionsError = '';
  private optionsRequest?: Subscription;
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
  /* Zoneless: an HTTP response resolving does not schedule a render, so a
     callback that changes what is on screen has to say so itself. */
    /* Both APIs answer { data: [...] }. The whole object was used as the list,
       so the dropdowns were empty and Angular threw NG0900 trying to loop over
       it. Operators are paged: ask for all of them. */
    this.loadOptions();
  }

  loadOptions() {
    this.optionsRequest?.unsubscribe();
    this.loadingOptions = true;
    this.optionsError = '';
    this.form.disable({ emitEvent: false });
    this.cdr.markForCheck();
    this.optionsRequest = forkJoin({ operators: this.operatorService.getAll({ limit: 500 }), machines: this.machineService.getAllForDropdown() })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (res: any) => {
          this.operators = Array.isArray(res.operators) ? res.operators : res.operators?.data || [];
          this.machines = Array.isArray(res.machines) ? res.machines : res.machines?.data || [];
          this.loadingOptions = false;
          this.form.enable({ emitEvent: false });
          this.cdr.markForCheck();
        },
        error: () => {
          this.loadingOptions = false;
          this.optionsError = 'Could not load operators and machines. Retry to continue.';
          this.cdr.markForCheck();
        }
      });
  }

  submit() {
    if (this.saving || this.loadingOptions || this.optionsError) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    this.saving = true;

    this.assignmentService.assignOperatorMachine(this.form.value).subscribe({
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
