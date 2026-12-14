import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { AssignmentComponent } from './assignment.component';
import { OperatorShiftComponent } from './operator-shift.component';
import { OperatorService } from '../operators/operator.service';
import { MachinesService } from '../machines/machines.service';
import { ShiftsService } from '../shifts/shifts.service';
import { AssignmentService } from './assignment.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';

for (const type of [AssignmentComponent, OperatorShiftComponent]) {
  test(`${type.name} reports option failures, validates required fields, and prevents duplicate allocation saves`, () => {
    const options = vi.fn().mockReturnValueOnce(throwError(() => new Error('offline')))
      .mockReturnValue(of({ data: [{ id: 1, operator_name: 'Ravi' }] }));
    const result = new Subject<unknown>();
    const save = vi.fn(() => result);
    let canCreate = true;
    TestBed.configureTestingModule({ providers: [
      { provide: OperatorService, useValue: { getAll: options } },
      { provide: MachinesService, useValue: { getAllForDropdown: () => of({ data: [{ id: 7 }] }) } },
      { provide: ShiftsService, useValue: { getShifts: () => of([{ id: 3 }]) } },
      { provide: AssignmentService, useValue: { assignOperatorMachine: save, assignOperatorShift: save } },
      { provide: AuthService, useValue: { hasAction: () => canCreate } },
      { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } }
    ] }).overrideComponent(type, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(type as typeof AssignmentComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    expect(component.error).toContain('Could not load');
    component.submit(); expect(save).not.toHaveBeenCalled();
    component.loadOptions(); expect(component.loading).toBe(false); expect(component.error).toBe('');
    component.submit(); expect(component.invalid('operator_id')).toBe(true); expect(save).not.toHaveBeenCalled();
    component.form.setValue(type === AssignmentComponent
      ? { operator_id: '1', machine_id: '7', assigned_from: '2026-11-05' }
      : { operator_id: '1', shift_id: '3', effective_from: '2026-11-05' });
    canCreate = false; component.submit(); expect(save).not.toHaveBeenCalled();
    canCreate = true;
    component.submit(); component.submit(); expect(save).toHaveBeenCalledTimes(1);
    result.next({}); expect(component.saving).toBe(false); expect(component.form.get('operator_id')?.value).toBeNull();
    fixture.destroy(); TestBed.resetTestingModule();
  });
}
