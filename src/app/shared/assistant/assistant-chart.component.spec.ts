import { AssistantChart } from '../../core/services/assistant.service';
import { chartCsv, chartOptions, withUnit } from './assistant-chart.component';

/* A chart in a Mexa AI answer (30 Nov 2026): laid out from the server's figures, kept as a picture or as CSV. */
const bar: AssistantChart = { type: 'bar', title: 'Parts by machine', by: 'machine', subtitle: '22 Oct 2026', unit: 'pcs',
  categories: ['VMC - 12 - F', 'VMC - 13 - M'], series: [{ name: 'Parts', values: [40, 25] }], source: 'Production report' };

test('figures with their units; a missing one is a dash, never 0', () => {
  expect(withUnit(1248.6, 'kWh')).toBe('1,248.6 kWh');
  expect(withUnit(61.24, '%')).toBe('61.24%');
  expect(withUnit(40, '')).toBe('40');
  expect(withUnit(null, '%')).toBe('--');
});

test('the figures as CSV: what each row is, a column per series with its unit — and no cell read as a formula', () => {
  expect(chartCsv(bar)).toBe('Machine,Parts (pcs)\r\nVMC - 12 - F,40\r\nVMC - 13 - M,25\r\n');
  const odd: AssistantChart = { ...bar, categories: ['=HYPERLINK("x")', 'Line 1, Bay 2'], series: [{ name: 'Parts', values: [1, null] }] };
  expect(chartCsv(odd)).toBe('Machine,Parts (pcs)\r\n"\'=HYPERLINK(""x"")",1\r\n"Line 1, Bay 2",\r\n');
});

test('the layout follows the figures: few machines as columns, many as rows; a line straight from zero; a donut of one whole', () => {
  expect(chartOptions(bar, false).plotOptions.bar.horizontal).toBe(false);
  const many = { ...bar, categories: Array.from({ length: 9 }, (_, i) => `VMC - ${i + 1} - F`), series: [{ name: 'Parts', values: Array(9).fill(5) }] };
  expect(chartOptions(many, false).plotOptions.bar.horizontal).toBe(true);

  const line = chartOptions({ ...bar, type: 'line', by: 'day', categories: ['20 Oct', '21 Oct'], series: [{ name: 'Parts', values: [20, null] }] }, false);
  expect(line.chart.type).toBe('line');
  expect(line.stroke.curve).toBe('straight');
  expect(line.yaxis.min).toBe(0);
  expect(line.series).toEqual([{ name: 'Parts', data: [20, null] }]);              // a day with nothing stays empty

  const pct = chartOptions({ ...bar, unit: '%' }, false);
  expect(pct.yaxis).toMatchObject({ min: 0, max: 100 });

  const donut = chartOptions({ ...bar, type: 'donut', by: 'state', unit: '', categories: ['Running', 'In alarm'], series: [{ name: 'Machines', values: [2, 1] }] }, true);
  expect(donut).toMatchObject({ series: [2, 1], labels: ['Running', 'In alarm'] });
  expect(donut.chart).toMatchObject({ type: 'donut', toolbar: { show: false }, animations: { enabled: false } });
});
