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

/* 8 Dec 2026, the user: "2 rejected — hole was big, and 1 more rejected — not fit; same for rework".
   Later that day: "Reject and Rework separate popups … in case 2 components run that time, select
   which component … the reason list shows the component name". */
const none = { component_id: null };

it('opens the Rejected dialog on the rejected lines alone, and saves them with the rework as it was saved', () => {
  const service = {
    saveQuality: vi.fn().mockReturnValue(of({ success: true })),
    getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { production: { reject: 3, rework: 1 }, hourly: [] } }))
  };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.selectedMachine = 23; page.selectedShift = 5; page.selectedDate = '2026-11-24';
  page.dashboardData = { production: { produced: 50 }, quality_lines: [
    { kind: 'REJECT', qty: 2, reason: 'Hole oversize', component_id: null }, { kind: 'REWORK', qty: 1, reason: 'Burr', component_id: null }] };
  page.openQualityEdit('REJECT');
  expect(page.editKind).toBe('REJECT');
  expect(page.editing.title).toBe('Rejected parts');
  expect(page.qualityLines.REJECT).toEqual([{ qty: 2, reason: 'Hole oversize', ...none }]);
  page.addLine('REJECT');
  page.qualityLines.REJECT[1] = { qty: '1', reason: '  Not   fit ', ...none };
  expect(page.lineTotal('REJECT')).toBe(3);
  // the rework saved (1) counts too
  expect(page.editTotal).toBe(4);
  expect(page.acceptedAfter).toBe(46);
  page.saveQualityEdit();
  expect(service.saveQuality).toHaveBeenCalledWith({ machine_id: 23, shift_id: 5, date: '2026-11-24', kind: 'REJECT',
    lines: [{ kind: 'REJECT', qty: 2, reason: 'Hole oversize', ...none }, { kind: 'REJECT', qty: 1, reason: 'Not fit', ...none },
            { kind: 'REWORK', qty: 1, reason: 'Burr', ...none }],
    reject_qty: 3, rework_qty: 1, rejection_reason: 'Hole oversize; Not fit', rework_reason: 'Burr' });
  expect(page.editingQuality).toBe(false);
  page.ngOnDestroy();
});

it('the Rework dialog edits only the rework, and sends the rejects first as saved', () => {
  const service = { saveQuality: vi.fn().mockReturnValue(of({ success: true })), getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { hourly: [] } })) };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.selectedMachine = 23; page.selectedShift = 5; page.selectedDate = '2026-11-24';
  page.dashboardData = { production: { produced: 50 }, quality_lines: [
    { kind: 'REJECT', qty: 2, reason: 'Hole oversize', component_id: 31 }, { kind: 'REWORK', qty: 1, reason: 'Burr', component_id: null }] };
  page.openQualityEdit('REWORK');
  expect(page.editing.title).toBe('Rework parts');
  expect(page.qualityLines.REWORK).toEqual([{ qty: 1, reason: 'Burr', ...none }]);
  page.qualityLines.REWORK[0].qty = 4;
  page.saveQualityEdit();
  expect(service.saveQuality).toHaveBeenCalledWith(expect.objectContaining({ kind: 'REWORK',
    lines: [{ kind: 'REJECT', qty: 2, reason: 'Hole oversize', component_id: 31 }, { kind: 'REWORK', qty: 4, reason: 'Burr', ...none }],
    reject_qty: 2, rework_qty: 4 }));
});

it('reads an older API\'s one total and reason as a line, and opens a kind with none on one empty line', () => {
  const page = new Quality({} as any, cdr as any, auth as any);
  page.dashboardData = { quality_reasons: { rejection: 'Diameter', rework: null } };
  page.rejectedValue = 2; page.reworkValue = 0;
  expect(page.savedLines).toEqual([{ kind: 'REJECT', qty: 2, reason: 'Diameter' }]);
  page.openQualityEdit('REJECT');
  expect(page.qualityLines.REJECT).toEqual([{ qty: 2, reason: 'Diameter', ...none }]);
  page.openQualityEdit('REWORK');
  expect(page.qualityLines.REWORK).toEqual([{ qty: '', reason: '', ...none }]);
  // an older API sends no components: no component column
  expect(page.showComponents).toBe(false);
});

it('keeps a line with a reason but no parts in the dialog, says why, and does not save', () => {
  const service = { saveQuality: vi.fn() };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.dashboardData = {};
  page.openQualityEdit('REJECT');
  page.qualityLines.REJECT[0] = { qty: '', reason: 'Hole oversize', ...none };
  page.saveQualityEdit();
  expect(page.lineErrors.REJECT[0]).toMatch(/how many parts/);
  page.openQualityEdit('REWORK');
  page.qualityLines.REWORK[0] = { qty: 1.5, reason: '', ...none };
  page.saveQualityEdit();
  expect(page.lineErrors.REWORK[0]).toMatch(/whole number/);
  expect(service.saveQuality).not.toHaveBeenCalled();
  expect(page.editingQuality).toBe(true);
});

it('refuses parts that, with the other kind as saved, are more than the shift made — before asking the server', () => {
  const service = { saveQuality: vi.fn() };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.dashboardData = { production: { produced: 4 }, quality_lines: [{ kind: 'REWORK', qty: 2, reason: 'Burr' }] };
  page.openQualityEdit('REJECT');
  page.qualityLines.REJECT[0] = { qty: 3, reason: 'Hole oversize', ...none };
  page.saveQualityEdit();
  expect(page.overProduced).toBe(true);
  expect(page.editTotal).toBe(5);
  expect(service.saveQuality).not.toHaveBeenCalled();
});

it('a kind cleared of every line saves none of it, and keeps the other kind', () => {
  const service = { saveQuality: vi.fn().mockReturnValue(of({ success: true })), getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { hourly: [] } })) };
  const page = new Quality(service as any, cdr as any, auth as any);
  page.selectedMachine = 23; page.selectedShift = 5; page.selectedDate = '2026-11-24';
  page.dashboardData = { quality_lines: [{ kind: 'REJECT', qty: 2, reason: 'Hole oversize' }] };
  page.openQualityEdit('REJECT');
  page.removeLine('REJECT', 0);
  page.saveQualityEdit();
  expect(service.saveQuality).toHaveBeenCalledWith(expect.objectContaining({ kind: 'REJECT', lines: [], reject_qty: 0, rework_qty: 0 }));
});

describe('which component the parts were', () => {
  const comp = (id: number, name: string, ran: boolean, part_number: string | null = null, operation_number: string | null = null) =>
    ({ id, name, part_number, operation_number, ran });

  it('with two components run in the shift, every line must say which, and saves it', () => {
    const service = { saveQuality: vi.fn().mockReturnValue(of({ success: true })), getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { hourly: [] } })) };
    const page = new Quality(service as any, cdr as any, auth as any);
    page.selectedMachine = 23; page.selectedShift = 5; page.selectedDate = '2026-11-24';
    page.dashboardData = { production: { produced: 40 }, quality_lines: [],
      components: [comp(31, 'Gear housing', true, '45-221', '20'), comp(32, 'Shaft', true), comp(40, 'Cover', false)] };
    expect(page.componentRequired).toBe(true);
    expect(page.ranComponents.map(c => c.id)).toEqual([31, 32]);
    expect(page.otherComponents.map(c => c.id)).toEqual([40]);
    page.openQualityEdit('REJECT');
    // two ran: no guess
    expect(page.qualityLines.REJECT).toEqual([{ qty: '', reason: '', component_id: null }]);
    page.qualityLines.REJECT[0] = { qty: 2, reason: 'Hole oversize', component_id: null };
    page.saveQualityEdit();
    expect(page.lineErrors.REJECT[0]).toBe('Choose which component these parts are from.');
    expect(service.saveQuality).not.toHaveBeenCalled();

    page.qualityLines.REJECT[0].component_id = 32;
    page.addLine('REJECT');
    // a new line starts on the component of the line above it
    expect(page.qualityLines.REJECT[1].component_id).toBe(32);
    page.qualityLines.REJECT[1] = { qty: 1, reason: 'Not fit', component_id: 31 };
    page.saveQualityEdit();
    expect(service.saveQuality).toHaveBeenCalledWith(expect.objectContaining({ kind: 'REJECT', lines: [
      { kind: 'REJECT', qty: 2, reason: 'Hole oversize', component_id: 32 }, { kind: 'REJECT', qty: 1, reason: 'Not fit', component_id: 31 }] }));
  });

  it('with one component run, a new line is for it; a line may stay "not specified"', () => {
    const service = { saveQuality: vi.fn().mockReturnValue(of({ success: true })), getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { hourly: [] } })) };
    const page = new Quality(service as any, cdr as any, auth as any);
    page.selectedMachine = 23; page.selectedShift = 5; page.selectedDate = '2026-11-24';
    page.dashboardData = { production: { produced: 40 }, quality_lines: [], components: [comp(31, 'Gear housing', true), comp(40, 'Cover', false)] };
    expect(page.componentRequired).toBe(false);
    page.openQualityEdit('REWORK');
    expect(page.qualityLines.REWORK[0].component_id).toBe(31);
    page.qualityLines.REWORK[0] = { qty: 1, reason: 'Burr', component_id: null };
    page.saveQualityEdit();
    expect(page.lineErrors.REWORK[0]).toBe('');
    expect(service.saveQuality).toHaveBeenCalledWith(expect.objectContaining({ lines: [{ kind: 'REWORK', qty: 1, reason: 'Burr', component_id: null }] }));
  });

  it('names components for people: label, details under the name, and a saved one no longer listed', () => {
    const page = new Quality({} as any, cdr as any, auth as any);
    page.dashboardData = {
      components: [comp(31, 'Gear housing', true, '45-221', '20'), comp(32, 'SH-7', false, 'SH-7')],
      quality_lines: [{ kind: 'REJECT', qty: 1, reason: null, component_id: 99, component_name: 'Flange' },
                      { kind: 'REJECT', qty: 1, reason: null, component_id: 98, component_name: null }]
    };
    expect(page.componentLabel(page.components[0])).toBe('Gear housing · 45-221 · Op 20');
    expect(page.componentLabel(page.components[1])).toBe('SH-7');
    expect(page.componentDetail(31)).toBe('Part 45-221 · Op 20');
    expect(page.componentDetail(32)).toBe('');
    expect(page.componentDetail(99)).toBe('');
    expect(page.earlierComponents).toEqual([{ id: 99, name: 'Flange' }, { id: 98, name: 'Component no longer listed' }]);
    expect(page.showComponents).toBe(true);
  });
});
