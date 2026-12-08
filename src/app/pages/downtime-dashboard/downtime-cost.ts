import { qty } from '../../shared/format-number';
import { barFigures, wrapLabel } from '../../shared/bar-figures';

/*
 * Recorded downtime in rupees (8 Dec 2026, the user: "Loading for 2 hours on
 * a machine at ₹200 an hour is ₹400 lost — a correct chart for every reason
 * and every machine"). The API prices each machine's stops at that machine's
 * own hour rate (Master → Machine Hour Rates); this turns its rows into the two
 * bar charts on the Downtime page and the words around them.
 *
 * A machine with no rate has no rupee figure. It is never drawn as ₹0. The
 * page names it instead, so someone can set its rate.
 */

/** A reason from the API's by_reason, with what it cost. */
export interface ReasonCostRow {
  reason: string;
  reason_id?: number | null;
  category?: string;
  events?: number;
  seconds: number;
  cost?: number | null;
  unpriced_seconds?: number;
  machines?: number;
  priced_machines?: number;
}

/** One reason on one machine. */
export interface MachineReasonCost {
  reason: string;
  reason_id?: number | null;
  category?: string;
  events?: number;
  seconds: number;
  cost: number | null;
}

/** A machine from the API's by_machine. */
export interface MachineCostRow {
  machine_id: number | null;
  machine: string;
  hour_rate: number | null;
  events?: number;
  seconds: number;
  cost: number | null;
  reasons?: MachineReasonCost[];
}

/** One bar: its name, its rupees, and the line its tooltip adds. */
export interface CostBar { key: string; label: string; value: number; note: string; }

/** At most this many bars: a long tail of tiny bars says nothing. */
export const COST_BARS = 12;

/** ₹1,76,040: whole rupees in Indian grouping; '--' when there is no figure. */
export function money(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '--';
  return `₹${qty(Math.round(Number(v)), 0)}`;
}

/** ₹200/h, ₹350.5/h. */
export function perHour(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return '--';
  return `₹${qty(Number(rate), 2)}/h`;
}

/** 2h 0m, 45m, 30s: the page's durations. */
export function dur(seconds: number | null | undefined): string {
  const n = Math.max(0, Math.round(Number(seconds) || 0));
  if (n < 60) return `${n}s`;
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** The same key for a reason in by_reason and in a machine's reasons, as the API pairs them. */
export function reasonKeyOf(r: { reason: string; reason_id?: number | null; category?: string }): string {
  return `${r.reason_id ?? ''}|${r.reason}|${r.category ?? ''}`;
}

const machineOrder = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The tooltip line for a reason: how long, on how many machines, and what is not priced. */
function reasonNote(r: ReasonCostRow): string {
  const on = r.machines ? ` on ${plural(r.machines, 'machine')}` : '';
  const unpriced = (r.unpriced_seconds ?? 0) > 0 ? ` · ${dur(r.unpriced_seconds)} not priced` : '';
  return `${dur(r.seconds)}${on}${unpriced}`;
}

/**
 * The reasons that cost something, costliest first. Past COST_BARS the rest
 * are one "Other reasons" bar, so the total still shows.
 */
export function reasonBars(rows: readonly ReasonCostRow[] | null | undefined, limit = COST_BARS): CostBar[] {
  const priced = (rows ?? [])
    .filter(r => r.cost !== null && r.cost !== undefined && Number(r.cost) > 0)
    .sort((a, b) => Number(b.cost) - Number(a.cost) || b.seconds - a.seconds || a.reason.localeCompare(b.reason));
  const bars = priced.map(r => ({ key: reasonKeyOf(r), label: r.reason, value: Number(r.cost), note: reasonNote(r) }));
  if (bars.length <= limit) return bars;
  const rest = priced.slice(limit - 1);
  return [...bars.slice(0, limit - 1), {
    key: 'other',
    label: `Other reasons (${rest.length})`,
    value: rest.reduce((sum, r) => sum + Number(r.cost), 0),
    note: `${dur(rest.reduce((sum, r) => sum + r.seconds, 0))} over ${plural(rest.length, 'more reason')}`
  }];
}

/** The reasons worth picking on the machine chart: those that cost something, costliest first. */
export function reasonChoices(rows: readonly ReasonCostRow[] | null | undefined): { key: string; label: string }[] {
  return (rows ?? [])
    .filter(r => r.cost !== null && r.cost !== undefined && Number(r.cost) > 0)
    .sort((a, b) => Number(b.cost) - Number(a.cost) || a.reason.localeCompare(b.reason))
    .map(r => ({ key: reasonKeyOf(r), label: r.reason }));
}

/**
 * The machines that lost money, costliest first: over every reason, or over
 * the one picked (`key`, from reasonKeyOf). Each bar's note gives the hours
 * and the machine's own rate. `of` counts every machine that would have a bar,
 * so the page can say when some are left off.
 */
export function machineBars(rows: readonly MachineCostRow[] | null | undefined, key = '', limit = COST_BARS):
  { bars: CostBar[]; of: number } {
  const items: { m: MachineCostRow; cost: number; seconds: number; reason: string }[] = [];
  for (const m of rows ?? []) {
    if (m.hour_rate === null || m.hour_rate === undefined) continue;
    const part = key ? (m.reasons ?? []).find(r => reasonKeyOf(r) === key) : m;
    if (!part || part.cost === null || part.cost === undefined || !(Number(part.cost) > 0)) continue;
    items.push({ m, cost: Number(part.cost), seconds: Number(part.seconds) || 0, reason: key ? (part as MachineReasonCost).reason : '' });
  }
  items.sort((a, b) => b.cost - a.cost || b.seconds - a.seconds || machineOrder(a.m.machine, b.m.machine));
  return {
    of: items.length,
    bars: items.slice(0, limit).map(x => ({
      key: String(x.m.machine_id ?? x.m.machine),
      label: x.m.machine,
      value: x.cost,
      note: `${x.reason ? `${x.reason}: ` : ''}${dur(x.seconds)} at ${perHour(x.m.hour_rate)}`
    }))
  };
}

/** Machines with recorded downtime and no hour rate: their time is not priced. */
export function unpricedMachines(rows: readonly MachineCostRow[] | null | undefined): MachineCostRow[] {
  return (rows ?? []).filter(m => (m.hour_rate === null || m.hour_rate === undefined) && m.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds || machineOrder(a.machine, b.machine));
}

/** "VMC - 9 - M, HMC - 7 - F and 2 more". */
export function nameList(names: readonly string[], show = 3): string {
  if (names.length <= show) {
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '');
  }
  return `${names.slice(0, show).join(', ')} and ${names.length - show} more`;
}

/** A machine's reasons in a line: "Tool change ₹1,000 · Loading ₹400". */
export function reasonLine(m: MachineCostRow, show = 3): string {
  const reasons = (m.reasons ?? []).filter(r => r.seconds > 0);
  const parts = reasons.slice(0, show).map(r => `${r.reason} ${r.cost === null ? dur(r.seconds) : money(r.cost)}`);
  const more = reasons.length > show ? ` · ${reasons.length - show} more` : '';
  return parts.join(' · ') + more;
}

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 2 });

/**
 * The ₹ axis, one style per axis: in full below ₹10,000 (₹1,250, not
 * "₹1.3K"), in lakh and crore above it (₹25K, ₹1.25L, ₹2Cr).
 */
export function rupeeTick(axisMax: number): (v: number | string) => string {
  return v => {
    const n = Number(v);
    if (!Number.isFinite(n)) return '';
    return axisMax < 10000 ? `₹${qty(Math.round(n), 0)}` : `₹${compact.format(n)}`;
  };
}

/** Names typed by people go into the tooltip's HTML: never as markup. */
export function escapeHtml(text: unknown): string {
  return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

/** Bar ink: MEXA navy on the light card, a lighter indigo on the dark one (navy disappears there). */
export function costInk(dark: boolean): { bar: string; figure: string } {
  return dark ? { bar: '#8b88f0', figure: '#14123a' } : { bar: '#2f2d8f', figure: '#ffffff' };
}

/**
 * A ranked bar chart of rupees, as the other dashboards' bar charts read
 * (shared/bar-figures): one colour, the figure inside a bar long enough to hold
 * it, the rest on hover; ₹ on the axis. Grows with its bars so each keeps the
 * same thickness.
 */
export function costBarChart(bars: readonly CostBar[], dark: boolean, emptyText: string): any {
  const values = bars.map(b => b.value);
  const rows = Math.max(1, bars.length);
  const height = Math.max(150, rows * 36 + 60);
  // a bar about 24px thick however few there are: one bar alone does not fill its card as a block
  const barHeight = `${Math.min(68, Math.round((24 / ((height - 60) / rows)) * 100))}%`;
  // four steps at most: the ₹ ticks stay apart on a phone, and the grid stays quiet
  const fig = barFigures(values, v => money(v), { bar: { borderRadius: 4, borderRadiusApplication: 'end', barHeight }, maxTicks: 4 });
  const ink = costInk(dark);
  return {
    series: [{ name: 'Cost', data: values }],
    chart: { type: 'bar', height, toolbar: { show: false }, fontFamily: 'inherit', events: fig.events },
    plotOptions: fig.plotOptions,
    colors: [ink.bar],
    dataLabels: { ...fig.dataLabels, style: { ...fig.dataLabels.style, colors: [ink.figure] } },
    // one series: the card's title says what the bars are
    legend: { show: false },
    xaxis: {
      categories: bars.map(b => wrapLabel(b.label, 20)),
      ...fig.xaxis,
      labels: { formatter: rupeeTick(fig.xaxis.max) }
    },
    yaxis: { labels: { maxWidth: 170 } },
    grid: { borderColor: 'rgba(148,163,184,.25)' },
    tooltip: {
      theme: 'light', ...fig.tooltip,
      x: { formatter: (_v: unknown, o?: any) => escapeHtml(bars[o?.dataPointIndex]?.label ?? '') },
      y: {
        formatter: (v: number, o?: any) => `${money(v)} · ${escapeHtml(bars[o?.dataPointIndex]?.note ?? '')}`,
        title: { formatter: () => '' }
      }
    },
    noData: { text: emptyText }
  };
}
