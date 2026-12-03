import { Component, OnInit, OnDestroy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject, Subscription } from 'rxjs';
import { debounceTime, distinctUntilChanged, takeUntil } from 'rxjs/operators';

import { MatTableModule } from '@angular/material/table';
import { MatPaginatorModule } from '@angular/material/paginator';
import { MEXA_TABLE } from '../../shared/table/mexa-table';
import { BLANK, ColumnOption, TableState } from '../../shared/table/table-state';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

import { OperatorService } from './operator.service';
import { OperatorFormComponent } from './operator-form.component';
import { ToastService } from '../../core/services/toast.service';
import { AuthService } from '../../core/services/auth.service';
import { NO_PERSON, StoredImageDirective } from '../../shared/stored-image.directive';
import { initialsOf } from '../../shared/initials';
import { PhotoViewerService } from '../../shared/photo-viewer/photo-viewer.service';

@Component({
  standalone: true,
  selector: 'app-operators',
  templateUrl: './operators.component.html',
  styleUrl: './operators.component.scss',
  imports: [
    CommonModule, FormsModule,
    MatTableModule, MatPaginatorModule, ...MEXA_TABLE,
    MatButtonModule, MatIconModule, MatSlideToggleModule,
    MatInputModule, MatTooltipModule, MatProgressSpinnerModule,
    OperatorFormComponent, StoredImageDirective
  ]
})
export class OperatorsComponent implements OnInit, OnDestroy {

  rows: any[] = [];
  displayedColumns = ['index', 'operator_code', 'operator_name', 'shift', 'current_machine', 'machines', 'actions'];
  readonly noPerson = NO_PERSON;
  /** "Saran Kumar" → "SK": in the photo's place for an operator with none. */
  readonly initials = initialsOf;
  /** The Current machine filter's choices: every machine of the company, then "Not assigned". */
  machineChoices: ColumnOption[] = [];

  loading       = false;
  search        = '';
  page          = 1;
  limit         = 10;
  total         = 0;

  showModal     = false;
  modalData: any = null;

  deleteTarget: any = null;
  deleting          = false;
  deleteError       = '';

  private loadRequest?: Subscription;
  private searchSubject = new Subject<string>();
  private destroy$      = new Subject<void>();

  constructor(
    private service: OperatorService,
    private toast:   ToastService,
    private cdr:     ChangeDetectorRef,
    public auth:     AuthService,
    private photos:  PhotoViewerService
  ) {}

  /** The operator's photo in full, from the small one in the list (3 Dec 2026). */
  viewPhoto(o: any): void {
    this.photos.open({ kind: 'person', src: o?.photo_url, title: o?.operator_name,
                       subtitle: o?.operator_code ? `ID ${o.operator_code}` : null });
  }

  ngOnInit() {
    this.searchSubject.pipe(
      debounceTime(400),
      distinctUntilChanged(),
      takeUntil(this.destroy$)
    ).subscribe(() => {
      this.page = 1;
      this.load();
    });
    this.load();
    this.loadMachineChoices();
  }

  /* The filter offers machines by name, in the order the API lists them
     (VMCs, then HMCs, numbers as numbers); ids go to the API, so two machines
     with one name stay apart. A machine list that did not load leaves only
     "Not assigned" to choose. */
  private loadMachineChoices() {
    const none: ColumnOption = { value: BLANK, label: 'Not assigned' };
    this.machineChoices = [none];
    this.service.getMachines().pipe(takeUntil(this.destroy$)).subscribe({
      next: (res: any) => {
        const machines: any[] = res?.data || [];
        this.machineChoices = [
          ...machines
            .filter(m => m?.id != null)
            .map(m => ({ value: String(m.id), label: String(m.machine_serial_no || `Machine ${m.id}`) })),
          none
        ];
        this.cdr.markForCheck();
      },
      error: () => {}
    });
  }

  /** "2026-12-08" → "8 Dec" (with the year when it is not this year), read as the calendar day it is. */
  fromDay(iso: string): string {
    const [y, m, d] = String(iso || '').split('-').map(Number);
    if (!y || !m || !d) return iso || '';
    const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
    return y === new Date().getFullYear() ? `${d} ${month}` : `${d} ${month} ${y}`;
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }

  /* The table's header (shared/table, 29 Oct 2026): the API pages the
     operators, so it sorts and filters them. */
  readonly operatorTable = new TableState<any>([
    { key: 'code' }, { key: 'name' }, { key: 'shift' },
    // the machine each operator is on now (2 Dec 2026): sorted by name, filtered by machine
    { key: 'machine', filter: 'list', options: () => this.machineChoices },
    { key: 'machines' }
  ], { mode: 'server', onChange: () => { this.page = 1; this.load(); } });

  load() {
    this.loadRequest?.unsubscribe();
    this.loading = true;
    this.loadRequest = this.service.getAll({
      page:   this.page,
      limit:  this.limit,
      search: this.search,
      ...this.operatorTable.params()
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res: any) => {
        this.rows    = res.data || res;
        this.total   = res.meta?.total ?? this.rows.length;
        this.loading = false;
        this.cdr.markForCheck();
      },
      error: () => { this.loading = false; this.cdr.markForCheck(); }
    });
  }

  onSearchInput() { this.searchSubject.next(this.search); }

  onPage(e: any) {
    this.page  = e.pageIndex + 1;
    this.limit = e.pageSize;
    this.load();
  }

  rowIndex(i: number): number { return (this.page - 1) * this.limit + i + 1; }

  openCreate() { this.modalData = null; this.showModal = true; }

  openEdit(row: any) {
    this.service.getById(row.id).subscribe(res => {
      this.modalData = res.data;
      this.showModal = true;
      this.cdr.detectChanges();
    });
  }

  onSaved() {
    const wasEdit = !!this.modalData;
    this.showModal = false;
    this.load();
    this.toast.success(wasEdit ? 'Operator updated successfully' : 'Operator created successfully');
    this.modalData = null;
  }

  onClose() { this.showModal = false; this.modalData = null; }

  formatTime(time: string): string {
    if (!time) return '--';
    const [hour, minute] = time.split(':').map(Number);
    const h    = hour % 12 || 12;
    const ampm = hour >= 12 ? 'PM' : 'AM';
    return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${ampm}`;
  }

  confirmDelete(row: any) { this.deleteTarget = row; this.deleteError = ''; }
  cancelDelete()          { this.deleteTarget = null; this.deleteError = ''; this.deleting = false; }

  doDelete() {
    if (!this.deleteTarget) return;
    this.deleting    = true;
    this.deleteError = '';
    this.service.delete(this.deleteTarget.id).subscribe({
      next: () => {
        this.deleting     = false;
        this.deleteTarget = null;
        this.load();
        this.toast.success('Operator deleted successfully');
      },
      error: (err: any) => {
        this.deleting    = false;
        this.deleteError = err?.error?.message || 'Delete failed. Try again.';
        this.toast.error(this.deleteError);
      }
    });
  }
}
