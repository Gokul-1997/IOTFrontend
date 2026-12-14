import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ChartComponent, NgApexchartsModule } from 'ng-apexcharts';
import { AssistantChart } from '../../core/services/assistant.service';
import { saveBlob } from '../report-file';

/*
 * A chart in a Mexa AI answer (30 Nov 2026, the user: "any chart question —
 * show it as a chart; customers ask for the data visual"). The server draws
 * every value from the database (assistant.charts) — this only lays it out:
 * a bar, a line over days or hours, or a donut for one whole. Under it, what
 * it is from, and the person may keep it: the picture (PNG) or its figures
 * (CSV). A screen reader gets the figures as a table.
 */
let uid = 0;
const PALETTE = { light: ['#2b3a8f', '#c13e48', '#0b7267', '#6e3b71'], dark: ['#7b86e6', '#e0626b', '#13917e', '#b06ad0'] };

/** "40 pcs", "61.2%", "1,248.6 kWh". */
export function withUnit(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '--';
  const n = Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return !unit ? n : unit === '%' ? `${n}%` : `${n} ${unit}`;
}

/** A data: URL as a file, without fetch (a page's connect rules may not allow data: there). */
function dataUrlBlob(url: unknown): Blob | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(url ?? ''));
  if (!m) return null;
  const raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: m[1] || 'image/png' });
}

/** A spreadsheet cell, safe to open: quoted when it must be, never read as a formula. */
function cell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The chart's figures as CSV: what it is by, then one column per series. */
export function chartCsv(c: AssistantChart): string {
  const head = [c.by ? c.by.replace(/^./, x => x.toUpperCase()) : 'Name', ...c.series.map(s => (c.unit ? `${s.name} (${c.unit})` : s.name))];
  const rows = c.categories.map((cat, i) => [cat, ...c.series.map(s => s.values[i])]);
  return [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** The chart's options, built once for its figures (never series-only updates: ApexCharts leaks a tooltip on each). */
export function chartOptions(c: AssistantChart, dark: boolean): any {
  const colors = dark ? PALETTE.dark : PALETTE.light;
  const fmt = (v: number | null) => withUnit(v, c.unit);
  const base = { fontFamily: 'inherit', toolbar: { show: false }, animations: { enabled: false }, background: 'transparent', parentHeightOffset: 0 };
  if (c.type === 'donut') {
    const values = (c.series[0]?.values || []).map(v => Number(v) || 0);
    return {
      series: values, labels: c.categories, colors: [...colors, '#94a3b8', '#d97706', '#0891b2'],
      chart: { ...base, type: 'donut', height: 250 },
      plotOptions: { pie: { donut: { size: '62%' } } },
      dataLabels: { enabled: true, formatter: (pct: number) => `${Math.round(pct)}%`, dropShadow: { enabled: false } },
      legend: { position: 'bottom', fontSize: '12px', markers: { size: 6 } },
      tooltip: { theme: dark ? 'dark' : 'light', y: { formatter: fmt } },
      stroke: { width: 2, colors: [dark ? '#1f1e52' : '#ffffff'] }
    };
  }
  const many = c.categories.length;
  const longest = Math.max(0, ...c.categories.map(x => x.length));
  const across = c.type === 'bar' && (many > 6 || longest > 12);      // machines read best as rows
  const series = c.series.map(s => ({ name: s.name, data: s.values }));
  const noNegatives = c.series.every(s => s.values.every(v => v === null || v >= 0));
  const height = across ? Math.min(640, Math.max(180, many * (18 + 10 * series.length) + 70)) : 250;
  return {
    series, colors,
    chart: { ...base, type: c.type === 'line' ? 'line' : 'bar', height },
    plotOptions: { bar: { horizontal: across, borderRadius: 4, borderRadiusApplication: 'end', barHeight: '70%', columnWidth: '60%' } },
    // straight between the days: a smooth curve dips and peaks where nothing was recorded
    stroke: c.type === 'line' ? { curve: 'straight', width: 3 } : { show: true, width: 2, colors: ['transparent'] },
    markers: { size: c.type === 'line' ? 4 : 0, strokeWidth: 0 },
    // the figure on each bar when there are few to read
    dataLabels: { enabled: c.type === 'bar' && many <= 12 && series.length === 1, formatter: (v: number) => withUnit(v, c.unit === '%' ? '%' : ''),
                  style: { fontSize: '11px', fontWeight: 600 }, offsetX: across ? 6 : 0 },
    legend: { show: series.length > 1, position: 'bottom', fontSize: '12px', markers: { size: 6 } },
    xaxis: { categories: c.categories, labels: { trim: true, rotate: -40, hideOverlappingLabels: true, style: { fontSize: '11px' },
                                                 ...(across ? { formatter: (v: number) => withUnit(v, c.unit === '%' ? '%' : '') } : {}) },
             axisTicks: { show: false } },
    yaxis: { labels: { maxWidth: 140, style: { fontSize: '11px' }, ...(across ? {} : { formatter: (v: number) => withUnit(v, c.unit === '%' ? '%' : '') }) },
             // from zero, so a small change does not look like a large one
             ...(c.unit === '%' ? { min: 0, max: 100, tickAmount: 4 } : noNegatives ? { min: 0 } : {}) },
    // room for the last label ("100%", the last day)
    grid: { borderColor: 'rgba(148,163,184,.25)', strokeDashArray: 4, padding: { left: 4, right: 22 } },
    tooltip: { theme: dark ? 'dark' : 'light', shared: series.length > 1, intersect: false, y: { formatter: fmt } },
    noData: { text: 'Nothing recorded' }
  };
}

@Component({
  selector: 'app-assistant-chart',
  standalone: true,
  imports: [CommonModule, NgApexchartsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './assistant-chart.component.scss',
  template: `
    <figure class="ac" [attr.aria-labelledby]="id + '-title'" [attr.aria-describedby]="id + '-sub'">
      <figcaption class="ac-head">
        <span class="ac-title" [id]="id + '-title'"><span class="material-icons" aria-hidden="true">insights</span>{{ chart.title }}</span>
        <span class="ac-sub" [id]="id + '-sub'">{{ chart.subtitle || chart.source }}</span>
      </figcaption>
      <div class="ac-plot" aria-hidden="true">
        <apx-chart #apx [series]="o.series" [chart]="o.chart" [labels]="o.labels" [colors]="o.colors" [plotOptions]="o.plotOptions"
                   [dataLabels]="o.dataLabels" [legend]="o.legend" [stroke]="o.stroke" [markers]="o.markers" [xaxis]="o.xaxis"
                   [yaxis]="o.yaxis" [grid]="o.grid" [tooltip]="o.tooltip" [noData]="o.noData"></apx-chart>
      </div>
      <!-- the same figures, for a screen reader -->
      <table class="sr-only">
        <caption>{{ chart.title }}{{ chart.subtitle ? ', ' + chart.subtitle : '' }}</caption>
        <thead><tr><th scope="col">{{ byLabel }}</th><th *ngFor="let s of chart.series" scope="col">{{ s.name }}</th></tr></thead>
        <tbody><tr *ngFor="let c of chart.categories; let i = index"><th scope="row">{{ c }}</th><td *ngFor="let s of chart.series">{{ fmt(s.values[i]) }}</td></tr></tbody>
      </table>
      <div class="ac-foot">
        <span class="ac-src"><span class="material-icons" aria-hidden="true">verified</span>Drawn from your database records{{ chart.source ? ' · ' + chart.source : '' }}</span>
        <span class="ac-actions">
          <button type="button" class="ac-link" (click)="saveImage()" [disabled]="saving" [attr.aria-label]="'Save the chart ' + chart.title + ' as an image'">
            <span class="material-icons" aria-hidden="true">image</span>{{ saving ? 'Saving…' : 'Save image' }}
          </button>
          <button type="button" class="ac-link" (click)="saveData()" [attr.aria-label]="'Save the figures of ' + chart.title + ' as CSV'">
            <span class="material-icons" aria-hidden="true">table_view</span>Save data
          </button>
        </span>
      </div>
      <p *ngIf="problem" class="ac-problem" role="alert">{{ problem }}</p>
    </figure>`
})
export class AssistantChartComponent implements OnChanges {
  private readonly cdr = inject(ChangeDetectorRef);

  @Input({ required: true }) chart!: AssistantChart;
  @ViewChild('apx') private apx?: ChartComponent;

  readonly id = `ac-${++uid}`;
  o: any = {};
  saving = false;
  problem = '';

  get byLabel(): string { return this.chart?.by ? this.chart.by.replace(/^./, x => x.toUpperCase()) : 'Name'; }
  fmt(v: number | null): string { return withUnit(v, this.chart.unit); }

  ngOnChanges(): void {
    this.o = chartOptions(this.chart, document.documentElement.classList.contains('dark'));
  }

  /** "mexa-parts-by-machine-22-oct-2026.png" */
  private fileName(ext: string): string {
    const slug = `${this.chart.title} ${this.chart.subtitle || ''}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
    return `mexa-${slug || 'chart'}.${ext}`;
  }

  async saveImage(): Promise<void> {
    if (this.saving || !this.apx) return;
    this.saving = true;
    this.problem = '';
    this.cdr.markForCheck();
    try {
      const out: any = await this.apx.dataURI({ scale: 2 });
      const blob: Blob | null = out?.blob ?? dataUrlBlob(out?.imgURI);
      if (!blob) throw new Error('no image');
      saveBlob(blob, this.fileName('png'));
    } catch {
      this.problem = 'The image could not be made. Save the data instead, or try again.';
    } finally {
      this.saving = false;
      this.cdr.markForCheck();
    }
  }

  saveData(): void {
    // the BOM: Excel reads the names (₹, en dashes) as they are
    saveBlob(new Blob(['﻿' + chartCsv(this.chart)], { type: 'text/csv;charset=utf-8' }), this.fileName('csv'));
  }
}
