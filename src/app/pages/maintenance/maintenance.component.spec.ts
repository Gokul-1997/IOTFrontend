import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import { MaintenanceComponent } from './maintenance.component';
import { MaintenanceService } from '../../core/services/maintenance.service';
import { TicketService } from '../../core/services/ticket.service';
import { MachinesService } from '../machines/machines.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmService } from '../../shared/confirm/confirm.service';

test('maintenance keeps request errors distinct from empty records and cancels superseded tabs', () => {
  const tickets = new Subject<unknown>(); const schedules = new Subject<unknown>();
  TestBed.configureTestingModule({ providers: [
    provideRouter([]),
    { provide: TicketService, useValue: { getTickets: () => tickets, getAssignees: () => of({ data: [] }) } },
    { provide: MaintenanceService, useValue: { getUpcoming: () => of({ data: [] }), getSchedules: () => schedules, getLogs: () => of({ data: [] }) } },
    { provide: MachinesService, useValue: { getAllForDropdown: () => of({ data: [] }) } },
    { provide: AuthService, useValue: {} }, { provide: ToastService, useValue: {} }, { provide: ConfirmService, useValue: {} }
  ] }).overrideComponent(MaintenanceComponent, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(MaintenanceComponent); fixture.detectChanges();
  const component = fixture.componentInstance;
  expect(component.loading).toBe(true);
  component.setTab('schedules'); expect(tickets.observed).toBe(false);
  schedules.error(new Error('offline'));
  expect(component.loading).toBe(false); expect(component.listError).toContain('Could not load');
  component.setTab('logs'); expect(component.loading).toBe(false); expect(component.listError).toBe(''); expect(component.logs).toEqual([]);
  fixture.destroy(); TestBed.resetTestingModule();
});
