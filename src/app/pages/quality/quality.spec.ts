import { describe, expect, it, vi } from 'vitest';
import { of, throwError } from 'rxjs';
import { Quality } from './quality';
const cdr = { detectChanges: vi.fn() };
const auth = { hasAction: () => true };
/** Closing with lines typed asks first (10 Dec 2026). */
const confirmStub = { ask: vi.fn().mockResolvedValue(true) };
it('keeps unavailable OEE values as gaps and displays unknown separately from measured zero', () => {
  const page = new Quality({} as any, cdr as any, auth as any, confirmStub as any);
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
  const page = new Quality(service as any, cdr as any, auth as any, confirmStub as any);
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
  const page = new Quality(service as any, cdr as any, auth as any, confirmStub as any);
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
  const page = new Quality(service as any, cdr as any, auth as any, confirmStub as any);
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
  const page = new Quality({} as any, cdr as any, auth as any, confirmStub as any);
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
  const page = new Quality(service as any, cdr as any, auth as any, confirmStub as any);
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
  const page = new Quality(service as any, cdr as any, auth as any, confirmStub as any);
  page.dashboardData = { production: { produced: 4 }, quality_lines: [{ kind: 'REWORK', qty: 2, reason: 'Burr' }] };
  page.openQualityEdit('REJECT');
  page.qualityLines.REJECT[0] = { qty: 3, reason: 'Hole oversize', ...none };
  page.saveQualityEdit();
  expect(page.limitError).toBe('Rejected and rework parts (5) are more than the 4 parts made in this shift. Check the quantities.');
  expect(page.editTotal).toBe(5);
  expect(page.acceptedAfter).toBe(-1);
  expect(service.saveQuality).not.toHaveBeenCalled();
});

it('a kind cleared of every line saves none of it, and keeps the other kind', () => {
  const service = { saveQuality: vi.fn().mockReturnValue(of({ success: true })), getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { hourly: [] } })) };
  const page = new Quality(service as any, cdr as any, auth as any, confirmStub as any);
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
    const page = new Quality(service as any, cdr as any, auth as any, confirmStub as any);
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
    const page = new Quality(service as any, cdr as any, auth as any, confirmStub as any);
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
    const page = new Quality({} as any, cdr as any, auth as any, confirmStub as any);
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

/* 10 Dec 2026, the user: "for one component, only as many rejected and rework
   parts as it made — equal or below — each with its reason; and any other strong
   validation that is missing". The dialog makes the API's own checks first. */
describe('strong checks before saving', () => {
  const comp = (id: number, name: string, ran: boolean, made: number | null) =>
    ({ id, name, part_number: null, operation_number: null, ran, made });
  const service = () => ({ saveQuality: vi.fn().mockReturnValue(of({ success: true })), getDashboard: vi.fn().mockReturnValue(of({ success: true, data: { hourly: [] } })) });
  /** The shift made 20: the gear housing 12, the shaft 8 (or `without_job` with no job on record). */
  function pageWith(opts: { lines?: any[]; made?: any; components?: any[]; versions?: any } = {}, svc: any = service(), confirm: any = { ask: vi.fn() }) {
    const page = new Quality(svc, cdr as any, auth as any, confirm);
    page.selectedMachine = 23; page.selectedShift = 5; page.selectedDate = '2026-12-10';
    page.dashboardData = {
      production: { produced: 20 }, quality_lines: opts.lines ?? [],
      made: opts.made ?? { started: true, live: false, total: 20, without_job: 0 },
      components: opts.components ?? [comp(31, 'Gear housing', true, 12), comp(32, 'Shaft', true, 8), comp(40, 'Cover', false, null)],
      versions: opts.versions ?? { REJECT: 'aaaaaaaaaaaaaaaa', REWORK: 'bbbbbbbbbbbbbbbb' }
    };
    return { page, svc, confirm };
  }

  it('a component takes as many parts as it made — the same number is allowed, one more is not', () => {
    const { page, svc } = pageWith({ lines: [{ kind: 'REWORK', qty: 2, reason: 'Burr', component_id: 32 }] });
    page.openQualityEdit('REJECT');
    page.qualityLines.REJECT[0] = { qty: 7, reason: 'Hole oversize', component_id: 32 };
    // the summary shows each component's parts as typed, with the rework saved
    expect(page.madeRows).toEqual([
      { key: 'c31', label: 'Gear housing', made: 12, used: 0 },
      { key: 'c32', label: 'Shaft', made: 8, used: 9 }
    ]);
    page.saveQualityEdit();
    expect(page.lineErrors.REJECT[0]).toBe('Shaft: 9 rejected and rework parts, but only 8 were made in this shift.');
    expect(page.fieldInvalid('REJECT', 0, 'qty')).toBe(true);
    expect(svc.saveQuality).not.toHaveBeenCalled();
    page.qualityLines.REJECT[0].qty = 6;
    page.saveQualityEdit();
    expect(page.lineErrors.REJECT[0]).toBe('');
    expect(svc.saveQuality).toHaveBeenCalledWith(expect.objectContaining({ kind: 'REJECT', version: 'aaaaaaaaaaaaaaaa',
      lines: [{ kind: 'REJECT', qty: 6, reason: 'Hole oversize', component_id: 32 }, { kind: 'REWORK', qty: 2, reason: 'Burr', component_id: 32 }] }));
  });

  it('a shift still running says "so far"', () => {
    const { page } = pageWith({ made: { started: true, live: true, total: 20, without_job: 0 } });
    page.openQualityEdit('REJECT');
    page.qualityLines.REJECT[0] = { qty: 13, reason: 'Hole oversize', component_id: 31 };
    page.saveQualityEdit();
    expect(page.lineErrors.REJECT[0]).toBe('Gear housing: 13 rejected and rework parts, but only 12 were made so far in this shift.');
  });

  it('a component with no job in the shift: only the parts made with no job, and none when there are none', () => {
    const { page, svc } = pageWith();
    expect(page.otherGroupLabel).toBe('No job in this shift — none to choose');
    page.openQualityEdit('REJECT');
    const line = page.qualityLines.REJECT[0];
    expect(page.optionDisabled(page.components[2], line)).toBe(true);
    expect(page.optionDisabled(page.components[0], line)).toBe(false);
    // a line saved for it before keeps it as a choice
    expect(page.optionDisabled(page.components[2], { ...line, component_id: 40 })).toBe(false);
    page.qualityLines.REJECT[0] = { qty: 1, reason: 'Hole oversize', component_id: 40 };
    page.saveQualityEdit();
    expect(page.lineErrors.REJECT[0]).toBe('Cover: no job was started for it in this shift, so no parts of it are on record. Choose the component that ran.');
    expect(svc.saveQuality).not.toHaveBeenCalled();

    const other = pageWith({ made: { started: true, live: false, total: 20, without_job: 5 },
      components: [comp(31, 'Gear housing', true, 15), comp(40, 'Cover', false, null)] });
    expect(other.page.otherGroupLabel).toBe('No job in this shift — 5 parts made with no job');
    other.page.openQualityEdit('REJECT');
    other.page.qualityLines.REJECT[0] = { qty: 6, reason: 'Hole oversize', component_id: 40 };
    expect(other.page.madeRows.at(-1)).toEqual({ key: 'no-job', label: 'Made with no job started', made: 5, used: 6 });
    other.page.saveQualityEdit();
    expect(other.page.lineErrors.REJECT[0]).toMatch(/^Cover: no job was started for it in this shift\. Only the 5 parts made with no job on record/);
  });

  it('"not specified" counts toward the shift alone, said at the top of the dialog', () => {
    const { page, svc } = pageWith({ components: [comp(31, 'Gear housing', true, 20)] });
    page.openQualityEdit('REJECT');
    page.qualityLines.REJECT[0] = { qty: 21, reason: 'Hole oversize', component_id: null };
    page.saveQualityEdit();
    expect(page.limitError).toBe('Rejected and rework parts (21) are more than the 20 parts made in this shift. Check the quantities.');
    expect(svc.saveQuality).not.toHaveBeenCalled();
  });

  it('a shift not started yet, or one that made nothing, opens with nothing to add, and says why', () => {
    for (const made of [{ started: false, live: false, total: 0, without_job: 0 }, { started: true, live: false, total: 0, without_job: 0 }]) {
      const { page } = pageWith({ made });
      page.openQualityEdit('REWORK');
      expect(page.qualityLines.REWORK).toEqual([]);
      expect(page.canAddLines).toBe(false);
      expect(page.canSave).toBe(false);
      page.addLine('REWORK');
      expect(page.qualityLines.REWORK).toEqual([]);
      expect(made.started ? page.nothingMade : page.notStarted).toBe(true);
    }
  });

  it('lines saved before these checks can be lowered or removed, though still over — never raised', () => {
    const over = [{ kind: 'REJECT', qty: 10, reason: 'Old', component_id: 32, component_name: 'Shaft' }];
    const { page, svc } = pageWith({ lines: over });
    page.openQualityEdit('REJECT');
    page.qualityLines.REJECT[0].qty = 9;
    page.saveQualityEdit();
    expect(svc.saveQuality).toHaveBeenCalledTimes(1);

    const again = pageWith({ lines: over });
    again.page.openQualityEdit('REJECT');
    again.page.qualityLines.REJECT[0].qty = 11;
    again.page.saveQualityEdit();
    expect(again.page.lineErrors.REJECT[0]).toMatch(/^Shaft: 11 rejected and rework parts, but only 8/);
    expect(again.svc.saveQuality).not.toHaveBeenCalled();

    // nothing made: the lines can still be removed
    const none = pageWith({ lines: over, made: { started: true, live: false, total: 0, without_job: 0 } });
    none.page.openQualityEdit('REJECT');
    expect(none.page.canSave).toBe(true);
    none.page.removeLine('REJECT', 0);
    expect(none.page.canSave).toBe(true);
    none.page.saveQualityEdit();
    expect(none.svc.saveQuality).toHaveBeenCalledWith(expect.objectContaining({ lines: [] }));
  });

  it.each([
    ['no reason', '', 'Enter the reason for these parts.'],
    ['only spaces', '   ', 'Enter the reason for these parts.'],
    ['only a dash', '-', 'Write the reason in words, e.g. “Hole oversize”.'],
    ['only a number', '12', 'Write the reason in words, e.g. “Hole oversize”.']
  ])('a line with %s is stopped at its reason', (_name, reason, message) => {
    const { page, svc } = pageWith();
    page.openQualityEdit('REJECT');
    page.qualityLines.REJECT[0] = { qty: 1, reason, component_id: 31 };
    page.saveQualityEdit();
    expect(page.lineErrors.REJECT[0]).toBe(message);
    expect(page.fieldInvalid('REJECT', 0, 'reason')).toBe(true);
    expect(page.fieldInvalid('REJECT', 0, 'qty')).toBe(false);
    expect(svc.saveQuality).not.toHaveBeenCalled();
  });

  it('the same reason for the same component twice is one line, not two', () => {
    const { page, svc } = pageWith();
    page.openQualityEdit('REJECT');
    page.qualityLines.REJECT = [{ qty: 1, reason: 'Hole oversize', component_id: 31 }, { qty: 2, reason: 'hole  OVERSIZE', component_id: 31 },
                                { qty: 1, reason: 'Hole oversize', component_id: 32 }];
    page.saveQualityEdit();
    expect(page.lineErrors.REJECT).toEqual(['', 'Line 1 has the same reason for the same component: put these parts on that line.', '']);
    expect(svc.saveQuality).not.toHaveBeenCalled();
  });

  it('a save over lines someone else changed: the API says so, and "Load the latest" opens the dialog again on theirs', () => {
    const svc = service();
    svc.saveQuality.mockReturnValue(throwError(() => ({ status: 409, error: { code: 'QUALITY_CHANGED',
      message: 'Someone else changed the rejected parts of this shift after you opened them. Load the latest, then make your change again.' } })));
    const { page } = pageWith({}, svc);
    page.openQualityEdit('REJECT');
    page.qualityLines.REJECT[0] = { qty: 1, reason: 'Hole oversize', component_id: 31 };
    page.saveQualityEdit();
    expect(page.changedElsewhere).toBe(true);
    expect(page.qualitySaveError).toMatch(/^Someone else changed the rejected parts/);
    expect(page.editingQuality).toBe(true);
    svc.getDashboard.mockReturnValue(of({ success: true, data: { production: { produced: 20 }, hourly: [],
      quality_lines: [{ kind: 'REJECT', qty: 3, reason: 'Burr', component_id: 31 }],
      made: { started: true, live: false, total: 20, without_job: 0 }, components: [comp(31, 'Gear housing', true, 20)],
      versions: { REJECT: 'cccccccccccccccc', REWORK: 'bbbbbbbbbbbbbbbb' } } }));
    page.loadLatest();
    expect(page.editingQuality).toBe(true);
    expect(page.qualityLines.REJECT).toEqual([{ qty: 3, reason: 'Burr', component_id: 31 }]);
    expect(page.changedElsewhere).toBe(false);
    page.saveQualityEdit();
    expect(svc.saveQuality).toHaveBeenLastCalledWith(expect.objectContaining({ version: 'cccccccccccccccc' }));
  });

  it('closing with lines typed asks first; untouched, it just closes', async () => {
    const confirm = { ask: vi.fn().mockResolvedValue(false) };
    const { page } = pageWith({}, service(), confirm);
    page.openQualityEdit('REJECT');
    await page.closeQualityEdit();
    expect(confirm.ask).not.toHaveBeenCalled();
    expect(page.editingQuality).toBe(false);

    page.openQualityEdit('REJECT');
    page.qualityLines.REJECT[0].qty = 2;
    await page.closeQualityEdit();
    expect(confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Discard the changes to rejected parts?',
      confirmText: 'Discard changes', cancelText: 'Keep editing' }));
    // "Keep editing": the lines stay as typed
    expect(page.editingQuality).toBe(true);
    expect(page.qualityLines.REJECT[0].qty).toBe(2);
    confirm.ask.mockResolvedValue(true);
    await page.closeQualityEdit();
    expect(page.editingQuality).toBe(false);
  });
});
