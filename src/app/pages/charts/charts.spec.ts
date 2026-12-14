import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { Charts } from './charts';
import { ChartsService } from './charts.service';
import { AuthService } from '../../core/services/auth.service';

function create(service: Partial<ChartsService>) {
  TestBed.configureTestingModule({ providers: [
    { provide: ChartsService, useValue: service },
    { provide: AuthService, useValue: { hasWidget: () => true } }
  ] }).overrideComponent(Charts, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(Charts); fixture.detectChanges(); return fixture;
}
afterEach(() => TestBed.resetTestingModule());

test('chart metadata handles empty responses and failures, and retry loads valid filters', async () => {
  const getMeta = vi.fn().mockReturnValueOnce(of({ data: [] }))
    .mockReturnValueOnce(throwError(() => new Error('offline')))
    .mockReturnValue(of({ data: { machines: [{ id: 7 }], shifts: undefined } }));
  const getChartData = vi.fn(() => of({ data: null }));
  const getPartTiming = vi.fn(() => of({ data: null }));
  const fixture = create({ getMeta, getChartData, getPartTiming });
  const component = fixture.componentInstance;
  expect(component.metaState).toBe('ready'); expect(component.machines).toEqual([]); expect(component.shifts).toEqual([]);
  expect(getChartData).not.toHaveBeenCalled();
  component.loadMeta(); expect(component.metaState).toBe('error');
  component.loadMeta(); await Promise.resolve();
  expect(component.metaState).toBe('ready'); expect(component.selectedMachine).toBe(7); expect(component.shifts).toEqual([]);
  expect(component.totalProduced).toBe(0); expect(component.hourlyCategories).toEqual([]); expect(component.partCategories).toEqual([]);
  fixture.destroy();
});

test('chart metadata unsubscribes on destroy and queued chart follow-ups cannot outlive the page', async () => {
  const meta = new Subject<any>(); const hourly = new Subject<any>();
  const getPartTiming = vi.fn(() => of({ data: [] }));
  const fixture = create({ getMeta: () => meta, getChartData: () => hourly, getPartTiming });
  meta.next({ data: { machines: [{ id: 7 }], shifts: [] } });
  hourly.next({ data: { hourlyCount: [], totalProduced: 0 } });
  fixture.destroy(); await Promise.resolve();
  expect(meta.observed).toBe(false); expect(hourly.observed).toBe(false); expect(getPartTiming).not.toHaveBeenCalled();
});
