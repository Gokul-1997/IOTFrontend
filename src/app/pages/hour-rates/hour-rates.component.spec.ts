/*
 * Master → Machine Hour Rates (8 Dec 2026): a page of its own, apart from the
 * Energy Tariff, so S&T can give a company either one without the other.
 */
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { HourRatesComponent } from './hour-rates.component';
import { HourRatesService } from './hour-rates.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';

const MACHINES = [
  { id: 7, machine_serial_no: 'VMC - 1 - F', model: 'STM VL850', hour_rate: 200 },
  { id: 25, machine_serial_no: 'HMC - 7 - F', model: 'STM HMC500', hour_rate: null },
  { id: 30, machine_serial_no: 'VMC - 9 - M', model: null, hour_rate: null }
];

let fixture: ComponentFixture<HourRatesComponent>, page: HourRatesComponent, el: HTMLElement;
let svc: { list: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };
let toast: { success: ReturnType<typeof vi.fn> };

async function open({ edit = true, list = () => of({ data: MACHINES.map(m => ({ ...m })) }) as any } = {}) {
  svc = { list: vi.fn(list), save: vi.fn() };
  toast = { success: vi.fn() };
  await TestBed.configureTestingModule({
    imports: [HourRatesComponent],
    providers: [
      provideRouter([]),
      { provide: HourRatesService, useValue: svc },
      { provide: ToastService, useValue: toast },
      { provide: AuthService, useValue: {
        hasAction: (module: string, action: string) => module === 'hour-rates' && (action === 'view' || edit),
        hasPermission: (key: string) => key === 'page:analytics-downtime'
      } }
    ]
  }).compileComponents();
  fixture = TestBed.createComponent(HourRatesComponent);
  page = fixture.componentInstance;
  el = fixture.nativeElement;
  fixture.detectChanges();
}
const refresh = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
const text = (sel: string) => el.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const input = (id: number) => el.querySelector<HTMLInputElement>(`#hr-rate-${id}`)!;
const type = async (id: number, value: string) => {
  const box = input(id);
  box.value = value;
  box.dispatchEvent(new Event('input'));
  await refresh();
};
/** The table's rows, one string each: "VMC - 1 - F | STM VL850 | 200". */
const rows = () => [...el.querySelectorAll('tbody tr')]
  .map(r => [...r.children].map(c => c.textContent!.replace(/\s+/g, ' ').trim()).join(' | '));

afterEach(() => fixture?.destroy());

test('every machine with its ₹ per hour; a machine with none says "Not set" and is named in one line', async () => {
  await open();
  expect(rows()).toEqual(['VMC - 1 - F | STM VL850 | 200', 'HMC - 7 - F | STM HMC500 | Not set', 'VMC - 9 - M | -- | Not set']);
  expect(text('h1')).toBe('Machine Hour Rates');
  expect(text('[data-testid="hr-unset"]')).toContain('No hour rate for HMC - 7 - F and VMC - 9 - M — their downtime is not priced.');
  expect(el.querySelector('a[href="/downtime-analysis"]')).not.toBeNull();
});

test('View without Edit: the rates show, nothing offers to change them', async () => {
  await open({ edit: false });
  expect(el.querySelector('[data-testid="hr-edit"]')).toBeNull();
  expect(el.querySelector('[data-testid="hr-unset"] button')).toBeNull();
  page.openRates();
  await refresh();
  expect(el.querySelector('[role="dialog"]')).toBeNull();
});

test('only the machines changed are sent, in one save; a blank box clears the rate', async () => {
  await open();
  (el.querySelector('[data-testid="hr-edit"]') as HTMLButtonElement).click();
  await refresh();
  expect(el.querySelector('[role="dialog"]')).not.toBeNull();
  expect(input(7).value).toBe('200');
  await type(25, '1200');
  await type(7, '');
  expect(text('.ui-dialog-footer .ui-hint')).toBe('2 changed, not saved yet');

  svc.save.mockReturnValue(of({ message: '2 hour rates saved', data: [
    { id: 7, machine_serial_no: 'VMC - 1 - F', model: 'STM VL850', hour_rate: null },
    { id: 25, machine_serial_no: 'HMC - 7 - F', model: 'STM HMC500', hour_rate: 1200 }
  ] }));
  page.saveRates();
  await refresh();

  expect(svc.save).toHaveBeenCalledTimes(1);
  expect(svc.save).toHaveBeenCalledWith([{ id: 7, hour_rate: null }, { id: 25, hour_rate: 1200 }]);
  expect(toast.success).toHaveBeenCalledWith('2 hour rates saved');
  expect(el.querySelector('[role="dialog"]')).toBeNull();
  expect(rows()).toContain('HMC - 7 - F | STM HMC500 | 1,200');
  expect(rows()).toContain('VMC - 1 - F | STM VL850 | Not set');
});

test('a rate the server would refuse is named, focused, and nothing is sent', async () => {
  await open();
  page.openRates();
  await refresh();
  await type(25, '-5');
  page.saveRates();
  await refresh();
  expect(svc.save).not.toHaveBeenCalled();
  expect(text('#hrError')).toBe('HMC - 7 - F: an hour rate must be from 0 to 10,00,000 rupees.');
  expect(document.activeElement).toBe(input(25));
  expect(input(25).getAttribute('aria-invalid')).toBe('true');
  expect(input(25).getAttribute('aria-describedby')).toBe('hrError');
});

test('a save refused because a machine was removed keeps the dialog and what was typed, and reads the list again', async () => {
  await open();
  page.openRates();
  await refresh();
  await type(25, '900');
  svc.save.mockReturnValue(throwError(() => ({ status: 404, error: { message: 'A machine was not found: it may have been removed. Reload the page and try again.' } })));
  svc.list.mockReturnValue(of({ data: MACHINES.filter(m => m.id !== 30).map(m => ({ ...m })) }));
  page.saveRates();
  await refresh();
  expect(text('#hrError')).toContain('A machine was not found');
  expect(el.querySelector('[role="dialog"]')).not.toBeNull();
  expect(svc.list).toHaveBeenCalledTimes(2);
  expect(page.rates.map(r => r.id)).toEqual([7, 25]);
  expect(input(25).value).toBe('900');
  expect(page.changedRates.map(r => r.id)).toEqual([25]);
});

test('Cancel drops what was typed', async () => {
  await open();
  page.openRates();
  await refresh();
  await type(7, '450');
  page.closeRates();
  await refresh();
  expect(el.querySelector('[role="dialog"]')).toBeNull();
  expect(page.rates.find(r => r.id === 7)!.value).toBe(200);
  expect(svc.save).not.toHaveBeenCalled();
});

test('a list that cannot load says so, with Try again — never "No machines yet"', async () => {
  await open({ list: () => throwError(() => ({ status: 0 })) });
  expect(text('.ux-state-title')).toBe('Could not load the hour rates');
  expect(text('.ux-state-text')).toBe('Check the connection, then try again.');
  expect(el.textContent).not.toContain('No machines yet');
  svc.list.mockReturnValue(of({ data: MACHINES.map(m => ({ ...m })) }));
  (el.querySelector('.ux-state-action') as HTMLButtonElement).click();
  await refresh();
  expect(el.querySelectorAll('tbody tr').length).toBe(3);
});

test('a company S&T has not given the page is told so', async () => {
  await open({ list: () => throwError(() => ({ status: 403, error: { code: 'NOT_IN_PLAN' } })) });
  expect(text('.ux-state-text')).toBe('Your plan does not include Machine Hour Rates. Contact S&T to add it.');
});

test('no machines yet: says where to add them', async () => {
  await open({ list: () => of({ data: [] }) });
  expect(text('.ux-state-title')).toBe('No machines yet');
  expect(el.querySelector('[data-testid="hr-unset"]')).toBeNull();
  expect((el.querySelector('[data-testid="hr-edit"]') as HTMLButtonElement).disabled).toBe(true);
});
