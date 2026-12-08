import { describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { Quality } from './quality';
const cdr = { detectChanges: vi.fn() };
const auth = { hasAction: () => true };
it('keeps unavailable OEE values as gaps and displays unknown separately from measured zero', () => {
  const page = new Quality({} as any, cdr as any, auth as any);
  page.updateChart([{ hour: '2026-10-13T02:30:00Z', oee: null, quality: null, performance: null, availability: 0 }]);
  expect(page.hourPerformOptions.series[0].data).toEqual([null]);
  expect(page.hourPerformOptions.series[1].data).toEqual([0]);
  expect(page.percent(null)).toBe('—');
  expect(page.percent(0)).toBe('0%');
});
it('lists every machine in one list, with no line filter or line groups, and opens on the first', () => {
  const machines = [{ id: 3, machine_serial_no: 'HMC - 7 - F', line_id: 15 }, { id: 4, machine_serial_no: 'NEW MACHINE', line_id: null }];
  const service = {
    getAllMachines: vi.fn().mockReturnValue(of({ data: machines })),
    getShifts: vi.fn().mockReturnValue(of({ data: [{ id: 5, shift_name: 'Morning' }] })),
    getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { production: {}, hourly: [] } }))
  };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.selectedDate = '2026-10-21';
  page.loadInitialData();
  expect(page.machines).toEqual(machines);
  expect('lines' in page).toBe(false);
  expect(page.selectedMachine).toBe(3);
  expect(service.getDashboard).toHaveBeenCalledWith({ machine_id: 3, shift_id: 5, date: '2026-10-21' });
  page.ngOnDestroy();
});

/* 8 Dec 2026, the user: "2 rejected — hole was big, and 1 more rejected — not fit; same for rework" */
it('edits each reason with its own quantity, and saves the lines with their totals for the chosen machine, shift and day', () => {
  const service = {
    saveQuality: vi.fn().mockReturnValue(of({ success: true })),
    getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { production: { reject: 3, rework: 1 }, hourly: [] } }))
  };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.selectedMachine = 23; page.selectedShift = 5; page.selectedDate = '2026-11-24';
  page.dashboardData = { production: { produced: 50 }, quality_lines: [
    { kind: 'REJECT', qty: 2, reason: 'Hole oversize' }, { kind: 'REWORK', qty: 1, reason: 'Burr' }] };
  page.openQualityEdit();
  expect(page.qualityLines.REJECT).toEqual([{ qty: 2, reason: 'Hole oversize' }]);
  expect(page.qualityLines.REWORK).toEqual([{ qty: 1, reason: 'Burr' }]);
  page.addLine('REJECT');
  page.qualityLines.REJECT[1] = { qty: '1', reason: '  Not   fit ' };
  page.addLine('REWORK');                                   // left empty: dropped
  expect(page.lineTotal('REJECT')).toBe(3);
  expect(page.acceptedAfter).toBe(46);
  page.saveQualityEdit();
  expect(service.saveQuality).toHaveBeenCalledWith({ machine_id: 23, shift_id: 5, date: '2026-11-24',
    lines: [{ kind: 'REJECT', qty: 2, reason: 'Hole oversize' }, { kind: 'REJECT', qty: 1, reason: 'Not fit' },
            { kind: 'REWORK', qty: 1, reason: 'Burr' }],
    reject_qty: 3, rework_qty: 1, rejection_reason: 'Hole oversize; Not fit', rework_reason: 'Burr' });
  expect(page.editingQuality).toBe(false);
  page.ngOnDestroy();
});

it('reads an older API\'s one total and reason as a line, and opens a kind with none on one empty line', () => {
  const page = new Quality({} as any, cdr as any, auth as any);
  page.dashboardData = { quality_reasons: { rejection: 'Diameter', rework: null } };
  page.rejectedValue = 2; page.reworkValue = 0;
  expect(page.savedLines).toEqual([{ kind: 'REJECT', qty: 2, reason: 'Diameter' }]);
  page.openQualityEdit();
  expect(page.qualityLines.REJECT).toEqual([{ qty: 2, reason: 'Diameter' }]);
  expect(page.qualityLines.REWORK).toEqual([{ qty: '', reason: '' }]);
});

it('keeps a line with a reason but no parts in the dialog, says why, and does not save', () => {
  const service = { saveQuality: vi.fn() };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.dashboardData = {};
  page.openQualityEdit();
  page.qualityLines.REJECT[0] = { qty: '', reason: 'Hole oversize' };
  page.qualityLines.REWORK[0] = { qty: 1.5, reason: '' };
  page.saveQualityEdit();
  expect(page.lineErrors.REJECT[0]).toMatch(/how many parts/);
  expect(page.lineErrors.REWORK[0]).toMatch(/whole number/);
  expect(service.saveQuality).not.toHaveBeenCalled();
  expect(page.editingQuality).toBe(true);
});

it('refuses lines that add up to more than the shift made, before asking the server', () => {
  const service = { saveQuality: vi.fn() };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.dashboardData = { production: { produced: 4 } };
  page.openQualityEdit();
  page.qualityLines.REJECT[0] = { qty: 3, reason: 'Hole oversize' };
  page.qualityLines.REWORK[0] = { qty: 2, reason: 'Burr' };
  page.saveQualityEdit();
  expect(page.overProduced).toBe(true);
  expect(service.saveQuality).not.toHaveBeenCalled();
});

it('a shift cleared of every line saves no lines and zero totals', () => {
  const service = { saveQuality: vi.fn().mockReturnValue(of({ success: true })), getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { hourly: [] } })) };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.selectedMachine = 23; page.selectedShift = 5; page.selectedDate = '2026-11-24';
  page.dashboardData = { quality_lines: [{ kind: 'REJECT', qty: 2, reason: 'Hole oversize' }] };
  page.openQualityEdit();
  page.removeLine('REJECT', 0);
  page.saveQualityEdit();
  expect(service.saveQuality).toHaveBeenCalledWith(expect.objectContaining({ lines: [], reject_qty: 0, rework_qty: 0 }));
});
