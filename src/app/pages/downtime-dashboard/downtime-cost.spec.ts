import {
  costBarChart, costInk, dur, escapeHtml, machineBars, MachineCostRow, money, nameList, perHour,
  reasonBars, reasonChoices, ReasonCostRow, reasonKeyOf, reasonLine, rupeeTick, unpricedMachines
} from './downtime-cost';

/*
 * Recorded downtime in rupees on the Downtime page (8 Dec 2026). The user's
 * example runs through it: Loading for 2 hours on a machine at ₹200 an hour
 * is ₹400.
 */

const loading = { reason_id: 3, reason: 'Loading', category: 'PLANNED' };
const toolChange = { reason_id: 4, reason: 'Tool change', category: 'CHANGEOVER' };

const reasons: ReasonCostRow[] = [
  { ...loading, events: 2, seconds: 10800, cost: 900, unpriced_seconds: 0, machines: 2, priced_machines: 2 },
  { ...toolChange, events: 1, seconds: 18000, cost: 1000, unpriced_seconds: 1800, machines: 2, priced_machines: 1 },
  { reason_id: 5, reason: 'No operator', category: 'UNPLANNED', events: 1, seconds: 900, cost: null, unpriced_seconds: 900, machines: 1, priced_machines: 0 }
];

const machines: MachineCostRow[] = [
  { machine_id: 7, machine: 'VMC - 1 - F', hour_rate: 200, events: 2, seconds: 25200, cost: 1400,
    reasons: [{ ...toolChange, events: 1, seconds: 18000, cost: 1000 }, { ...loading, events: 1, seconds: 7200, cost: 400 }] },
  { machine_id: 25, machine: 'HMC - 7 - F', hour_rate: 500, events: 1, seconds: 3600, cost: 500,
    reasons: [{ ...loading, events: 1, seconds: 3600, cost: 500 }] },
  { machine_id: 30, machine: 'VMC - 9 - M', hour_rate: null, events: 2, seconds: 2700, cost: null,
    reasons: [{ ...toolChange, events: 1, seconds: 1800, cost: null }, { reason_id: 5, reason: 'No operator', category: 'UNPLANNED', events: 1, seconds: 900, cost: null }] }
];

describe('downtime cost: words', () => {
  it('writes rupees in whole numbers with Indian grouping, and no figure as --', () => {
    expect(money(400)).toBe('₹400');
    expect(money(176040)).toBe('₹1,76,040');
    expect(money(399.6)).toBe('₹400');
    expect(money(0)).toBe('₹0');
    expect(money(null)).toBe('--');
    expect(perHour(200)).toBe('₹200/h');
    expect(perHour(350.5)).toBe('₹350.5/h');
    expect(perHour(null)).toBe('--');
  });

  it('writes durations as the page does', () => {
    expect(dur(7200)).toBe('2h 0m');
    expect(dur(2700)).toBe('45m');
    expect(dur(30)).toBe('30s');
    expect(dur(null)).toBe('0s');
  });

  it('lists names shortly', () => {
    expect(nameList(['A'])).toBe('A');
    expect(nameList(['A', 'B'])).toBe('A and B');
    expect(nameList(['A', 'B', 'C'])).toBe('A, B and C');
    expect(nameList(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more');
  });

  it('never lets a typed name become markup', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)> & "Hole"')).toBe('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Hole&quot;');
  });
});

describe('downtime cost by reason', () => {
  it('the user\'s example: Loading for 2 hours at ₹200 an hour is a ₹400 bar', () => {
    const bars = reasonBars([{ ...loading, events: 1, seconds: 7200, cost: 400, unpriced_seconds: 0, machines: 1, priced_machines: 1 }]);
    expect(bars).toEqual([{ key: reasonKeyOf(loading), label: 'Loading', value: 400, note: '2h 0m on 1 machine' }]);
  });

  it('costliest first; a reason with no priced time has no bar, and unpriced time is named on the one that has some', () => {
    const bars = reasonBars(reasons);
    expect(bars.map(b => [b.label, b.value])).toEqual([['Tool change', 1000], ['Loading', 900]]);
    expect(bars[0].note).toBe('5h 0m on 2 machines · 30m not priced');
  });

  it('folds a long tail into one "Other reasons" bar that keeps the total', () => {
    const many: ReasonCostRow[] = Array.from({ length: 15 }, (_, i) => ({ reason_id: i + 1, reason: `R${i + 1}`, category: 'UNPLANNED', seconds: 3600, cost: 1500 - i * 100 }));
    const bars = reasonBars(many, 12);
    expect(bars).toHaveLength(12);
    expect(bars[11].label).toBe('Other reasons (4)');
    // R12..R15: 400 + 300 + 200 + 100
    expect(bars[11].value).toBe(1000);
    expect(bars.reduce((s, b) => s + b.value, 0)).toBe(many.reduce((s, r) => s + Number(r.cost), 0));
  });

  it('offers only the reasons that cost something to pick, costliest first', () => {
    expect(reasonChoices(reasons)).toEqual([
      { key: reasonKeyOf(toolChange), label: 'Tool change' },
      { key: reasonKeyOf(loading), label: 'Loading' }
    ]);
  });
});

describe('downtime cost by machine', () => {
  it('every reason: each machine at its own rate, costliest first, no bar for a machine with no rate', () => {
    const { bars, of } = machineBars(machines);
    expect(of).toBe(2);
    expect(bars.map(b => [b.label, b.value, b.note])).toEqual([
      ['VMC - 1 - F', 1400, '7h 0m at ₹200/h'],
      ['HMC - 7 - F', 500, '1h 0m at ₹500/h']
    ]);
  });

  it('one reason picked: the user\'s example on its own machine, ₹400 for 2h 0m at ₹200/h', () => {
    const { bars } = machineBars(machines, reasonKeyOf(loading));
    expect(bars.map(b => [b.label, b.value, b.note])).toEqual([
      ['HMC - 7 - F', 500, 'Loading: 1h 0m at ₹500/h'],
      ['VMC - 1 - F', 400, 'Loading: 2h 0m at ₹200/h']
    ]);
  });

  it('a reason no priced machine had draws nothing', () => {
    expect(machineBars(machines, reasonKeyOf({ reason_id: 5, reason: 'No operator', category: 'UNPLANNED' })).bars).toEqual([]);
  });

  it('shows the costliest few and says how many there were', () => {
    const many: MachineCostRow[] = Array.from({ length: 20 }, (_, i) => ({ machine_id: i + 1, machine: `VMC - ${i + 1}`, hour_rate: 100, seconds: 3600, cost: 100 + i }));
    const { bars, of } = machineBars(many, '', 12);
    expect(of).toBe(20);
    expect(bars).toHaveLength(12);
    expect(bars[0].label).toBe('VMC - 20');
  });

  it('names the machines with no rate, the longest downtime first', () => {
    expect(unpricedMachines(machines).map(m => m.machine)).toEqual(['VMC - 9 - M']);
  });

  it('sums up a machine\'s reasons in a line', () => {
    expect(reasonLine(machines[0])).toBe('Tool change ₹1,000 · Loading ₹400');
    // no rate: the hours instead of a rupee figure
    expect(reasonLine(machines[2])).toBe('Tool change 30m · No operator 15m');
  });
});

describe('the ₹ axis', () => {
  it('reads in full below ₹10,000 — ₹1,250, never a rounded ₹1.3K', () => {
    expect(rupeeTick(1500)(1250)).toBe('₹1,250');
    expect(rupeeTick(1500)(0)).toBe('₹0');
  });

  it('reads in thousands, lakh and crore above it', () => {
    expect(rupeeTick(50000)(12500)).toBe('₹12.5K');
    expect(rupeeTick(500000)(125000)).toBe('₹1.25L');
    expect(rupeeTick(50000000)(20000000)).toBe('₹2Cr');
  });
});

describe('the cost bar chart', () => {
  const bars = reasonBars(reasons);

  it('one bar per row, in rupees, in one colour; thicker charts for more bars', () => {
    const c = costBarChart(bars, false, 'none');
    expect(c.series).toEqual([{ name: 'Cost', data: [1000, 900] }]);
    expect(c.chart.type).toBe('bar');
    expect(c.plotOptions.bar.horizontal).toBe(true);
    expect(c.colors).toEqual(['#2f2d8f']);
    expect(c.legend.show).toBe(false);
    expect(c.xaxis.categories).toEqual(['Tool change', 'Loading']);
    // an axis to ₹1,000 in four steps of ₹250, in whole rupees
    expect(c.xaxis.max).toBe(1000);
    expect(c.xaxis.tickAmount).toBe(4);
    expect(c.xaxis.labels.formatter(250)).toBe('₹250');
    expect(costBarChart(reasonBars([...reasons, ...reasons, ...reasons]), false, '').chart.height).toBeGreaterThan(c.chart.height);
  });

  it('keeps a bar about 24px thick, one bar or many', () => {
    const one = reasonBars([{ ...loading, seconds: 7200, cost: 400, machines: 1 }]);
    const ten = reasonBars(Array.from({ length: 10 }, (_, i) => ({ reason_id: i, reason: `R${i}`, category: 'UNPLANNED', seconds: 60, cost: 10 + i })));
    // 150px tall, 90px of it for the bars: 24 of 90
    expect(costBarChart(one, false, '').plotOptions.bar.barHeight).toBe('27%');
    expect(costBarChart(bars, false, '').plotOptions.bar.barHeight).toBe('53%');
    // a 36px row each: 24 of 36
    expect(costBarChart(ten, false, '').plotOptions.bar.barHeight).toBe('67%');
  });

  it('a lighter bar and a dark figure on the dark card, where navy disappears', () => {
    const c = costBarChart(bars, true, 'none');
    expect(c.colors).toEqual([costInk(true).bar]);
    expect(c.dataLabels.style.colors).toEqual([costInk(true).figure]);
  });

  it('the tooltip names the bar and its hours, escaped', () => {
    const typed = reasonBars([{ reason_id: 9, reason: '<b>Hole</b>', category: 'QUALITY', seconds: 7200, cost: 400, machines: 1 }]);
    const c = costBarChart(typed, false, 'none');
    expect(c.tooltip.x.formatter('x', { dataPointIndex: 0 })).toBe('&lt;b&gt;Hole&lt;/b&gt;');
    expect(c.tooltip.y.formatter(400, { dataPointIndex: 0 })).toBe('₹400 · 2h 0m on 1 machine');
    expect(c.tooltip.y.title.formatter()).toBe('');
  });
});
