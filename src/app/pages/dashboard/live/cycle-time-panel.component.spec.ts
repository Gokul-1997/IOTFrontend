import { againstStandard, cycleText, cycleView } from './cycle-time-panel.component';

const at = (hhmm: string) => new Date(`2026-11-24T${hhmm}:00+05:30`).toISOString();

test('every hour from the first to the last, an hour without output kept as a gap', () => {
  const v = cycleView([
    { hour_start: at('14:00'), produced: 18, run_seconds: 2700, cycle_seconds: 150 },
    { hour_start: at('16:00'), produced: 22, run_seconds: 2600, cycle_seconds: 118.2 }
  ]);
  expect(v.hours.map(h => [h.label, h.parts, h.cycle])).toEqual([['2 pm', 18, 150], ['3 pm', 0, null], ['4 pm', 22, 118.2]]);
  expect(v.unit).toBe('Sec');
});

test('the day is counted whole: parts summed, the average is total running time ÷ total parts', () => {
  const v = cycleView([
    { hour_start: at('08:00'), produced: 0, run_seconds: 3600, cycle_seconds: null },   // a long part, finished next hour
    { hour_start: at('09:00'), produced: 1, run_seconds: 1200, cycle_seconds: 1200 },
    { hour_start: at('10:00'), produced: 3, run_seconds: null, cycle_seconds: null }    // running time not recorded
  ]);
  expect(v.parts).toBe(4);
  expect(v.hoursWithParts).toBe(2);
  expect(v.avgSeconds).toBe(4800);          // 4,800 s for the one part whose running time is known
  expect(v.unit).toBe('Min');               // an hour over ten minutes puts the chart in minutes
  expect(v.hours.map(h => h.cycle)).toEqual([null, 20, null]);
  expect(v.latest).toEqual({ label: '9 am', parts: 1, seconds: 1200 });
});

test('nothing to count says so rather than zero', () => {
  const v = cycleView([]);
  expect(v.hours).toEqual([]);
  expect(v.parts).toBeNull();
  expect(v.avgSeconds).toBeNull();
  expect(v.latest).toBeNull();
  // an API before 7 Dec 2026 sent cycle times only
  const old = cycleView([{ hour_start: at('08:00'), cycle_seconds: 120 }]);
  expect(old.parts).toBeNull();
  expect(old.hours[0].cycle).toBe(120);
});

test('the standard is the job\'s, named by its part', () => {
  expect(cycleView([], { seconds: 95, part_name: 'Gear Housing', part_number: 'GH-2207' }).standard)
    .toEqual({ seconds: 95, part: 'Gear Housing · GH-2207' });
  expect(cycleView([], { seconds: 0 }).standard).toBeNull();
  expect(cycleView([], null).standard).toBeNull();
});

test('cycle times read the same everywhere', () => {
  expect(cycleText(95)).toBe('95 s');
  expect(cycleText(95.44)).toBe('95.4 s');
  expect(cycleText(150.4)).toBe('150 s');
  expect(cycleText(750)).toBe('12.5 min');
  expect(cycleText(null)).toBe('--');
});

test('the average against the standard: slower, faster, or on it', () => {
  expect(againstStandard(98, 95)).toEqual({ text: '3 s slower than standard', tone: 'warn' });
  expect(againstStandard(90, 95)).toEqual({ text: '5 s faster than standard', tone: 'good' });
  expect(againstStandard(96, 95)).toEqual({ text: 'On standard', tone: 'good' });
  expect(againstStandard(null, 95)).toBeNull();
  expect(againstStandard(96, null)).toBeNull();
});

test('the difference agrees with the rounded figures beside it', () => {
  // 125.2 s reads "125 s" beside a "95 s" standard: 30 s slower, not 30.2
  expect(againstStandard(125.2, 95)).toEqual({ text: '30 s slower than standard', tone: 'warn' });
  expect(againstStandard(98.44, 95)).toEqual({ text: '3.4 s slower than standard', tone: 'warn' });
});

/* Two or three components in a day (8 Dec 2026): each hour against its own job's standard. */
test('each hour carries the standard and part of the job that ran in it', () => {
  const v = cycleView([
    { hour_start: at('08:00'), produced: 30, run_seconds: 2880, cycle_seconds: 96, standard_seconds: 95, part_name: 'Gear housing', part_number: 'GH-2207' },
    { hour_start: at('09:00'), produced: 20, run_seconds: 2500, cycle_seconds: 125, standard_seconds: 120, part_name: 'Flange', part_number: null },
    { hour_start: at('10:00'), produced: 0, run_seconds: 600, cycle_seconds: null, standard_seconds: 120, part_name: 'Flange' }
  ], { seconds: 120, part_name: 'Flange' });
  expect(v.hours.map(h => [h.std, h.stdCycle, h.part])).toEqual([[95, 95, 'Gear housing · GH-2207'], [120, 120, 'Flange'], [120, 120, 'Flange']]);
  expect(v.standards).toEqual([95, 120]);
  // 30 parts against 95 s and 20 against 120 s: 105 s; the hours' own running time over the same parts
  expect(v.measured).toEqual({ avg: 107.6, std: 105 });
  expect(v.standard).toEqual({ seconds: 120, part: 'Flange' });
});

test('hours from an older API, or without a job, carry no standard', () => {
  const v = cycleView([{ hour_start: at('08:00'), produced: 10, run_seconds: 900, cycle_seconds: 90 }], { seconds: 95 });
  expect(v.hours[0]).toMatchObject({ std: null, stdCycle: null, part: '' });
  expect(v.standards).toEqual([]);
  expect(v.measured).toBeNull();
});

test('an hour without parts does not count as a standard the day ran to', () => {
  const v = cycleView([
    { hour_start: at('08:00'), produced: 10, run_seconds: 900, cycle_seconds: 90, standard_seconds: 95 },
    { hour_start: at('09:00'), produced: 0, run_seconds: 0, cycle_seconds: null, standard_seconds: 120 }
  ]);
  expect(v.standards).toEqual([95]);
});
