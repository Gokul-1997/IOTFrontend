import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, QueryList, ViewChild, ViewChildren,
         afterNextRender, effect, inject, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationStart, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs/operators';
import { PhotoCropService, PendingCrop } from './photo-crop.service';
import { PhotoSpec, formatBytes } from './photo-crop.specs';
import { EncodedPhoto, LoadedPhoto, PhotoCropError, drawPreview, drawStage, encodePhoto, fileNameFor, loadPhoto } from './photo-crop.canvas';
import { Rotation, Size, View, clampView, cropRect, fitView, minZoom, outputSize, pan, rotateClockwise, sliderToZoom, turned,
         zoomAt, zoomToSlider } from './photo-crop.geometry';

/** The room round the frame, so the photo's edge beyond it shows (darkened). */
const MARGIN = 20;
const SLIDER_STEPS = 1000;

/*
 * Adjust a photo before it is uploaded, as WhatsApp does (3 Dec 2026): the
 * frame stays still — a circle for a person or the company, 4 : 3 for a
 * machine — and the photo is dragged and zoomed beneath it (mouse, finger,
 * pinch, wheel, or the arrow and + / − keys), turned a quarter at a time, or
 * reset. Small previews show it at the sizes the app shows it, and the line
 * under them says the size it will be saved at. "Use photo" writes exactly
 * the framed part, made small (PhotoCropService says how it is used).
 */
@Component({
  selector: 'app-photo-crop',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div *ngIf="crop.pending() as job" class="ui-overlay">
      <div class="ui-dialog pc-dialog" role="dialog" aria-modal="true" aria-labelledby="pcTitle" aria-describedby="pcHelp">
        <div class="ui-dialog-header">
          <div class="min-w-0">
            <h2 id="pcTitle" class="ui-dialog-title">{{ job.spec.title }}</h2>
            <p id="pcHelp" class="ui-dialog-subtitle">
              Drag to move it and zoom to fit.
              {{ job.spec.round ? 'The circle is what lists show; the full photo view shows the whole square.' : 'Only what is inside the frame is kept.' }}
            </p>
          </div>
          <button type="button" class="ui-close" (click)="cancel()" aria-label="Close without using the photo">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="ui-dialog-body pc-body">
          <div #stage *ngIf="status() !== 'error'" class="pc-stage" [class.is-dragging]="dragging()" tabindex="0" role="group"
               [attr.aria-label]="'Position of the ' + job.spec.noun" aria-describedby="pcKeys"
               (pointerdown)="onPointerDown($event)" (pointermove)="onPointerMove($event)"
               (pointerup)="onPointerUp($event)" (pointercancel)="onPointerUp($event)" (lostpointercapture)="onPointerUp($event)"
               (wheel)="onWheel($event)" (keydown)="onKey($event)">
            <canvas #canvas class="pc-canvas" aria-hidden="true"
                    [style.width.px]="stageSize().width" [style.height.px]="stageSize().height"></canvas>
            <div *ngIf="status() === 'loading'" class="pc-state" role="status">
              <span class="ui-spinner" aria-hidden="true"></span> Opening the {{ job.spec.noun }}…
            </div>
          </div>
          <p id="pcKeys" class="sr-only">Arrow keys move the {{ job.spec.noun }}; plus and minus zoom.</p>

          <div *ngIf="error()" class="ui-alert ui-alert-error" role="alert">{{ error() }}</div>

          <ng-container *ngIf="status() === 'ready'">
            <div class="pc-tools">
              <button type="button" class="ux-icon-btn" (click)="zoomBy(1 / 1.25)" aria-label="Zoom out" title="Zoom out">
                <span class="material-icons" aria-hidden="true">remove</span>
              </button>
              <input type="range" class="pc-zoom" min="0" [max]="steps" step="1" [value]="slider()" (input)="onSlider($event)"
                     aria-label="Zoom" [attr.aria-valuetext]="zoomText()" />
              <button type="button" class="ux-icon-btn" (click)="zoomBy(1.25)" aria-label="Zoom in" title="Zoom in">
                <span class="material-icons" aria-hidden="true">add</span>
              </button>
              <button type="button" class="ui-btn ui-btn-ghost ui-btn-xs" (click)="rotate()">
                <span class="material-icons pc-icon" aria-hidden="true">rotate_right</span>Rotate
              </button>
              <button type="button" class="ui-btn ui-btn-ghost ui-btn-xs" (click)="reset()">Reset</button>
            </div>

            <div class="pc-previews" role="group" aria-label="How it will look">
              <figure *ngFor="let p of job.spec.previews" class="pc-preview">
                <canvas #preview [class.is-round]="p.round" [style.width.px]="p.width" [style.height.px]="p.height"
                        role="img" [attr.aria-label]="'Preview in the ' + p.label"></canvas>
                <figcaption>{{ p.label }}</figcaption>
              </figure>
            </div>

            <p *ngIf="facts() as f" class="pc-facts" aria-live="polite">
              Saved as {{ f.width }} × {{ f.height }} px · {{ f.bytes ? size(f.bytes) : 'working out the size…' }}
              <span>· the file you chose: {{ size(job.file.size) }}</span>
            </p>
            <p *ngIf="lowResolution()" class="ui-alert ui-alert-warn pc-note">{{ lowResolution() }}</p>
          </ng-container>
        </div>

        <div class="ui-dialog-footer">
          <button type="button" class="ui-btn ui-btn-ghost" (click)="cancel()">Cancel</button>
          <button type="button" class="ui-btn ui-btn-primary" (click)="use()" [disabled]="status() !== 'ready' || busy()">
            <span *ngIf="busy()" class="ui-spinner" aria-hidden="true"></span>{{ busy() ? 'Preparing…' : 'Use ' + job.spec.noun }}
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .pc-dialog { max-width: 34rem; }
    .pc-body { display: grid; gap: .75rem; }
    .pc-stage { position: relative; display: flex; justify-content: center; width: 100%; touch-action: none;
      user-select: none; -webkit-user-select: none; cursor: grab; border-radius: 12px; }
    .pc-stage.is-dragging { cursor: grabbing; }
    .pc-canvas { display: block; border-radius: 12px; background: #0b1220; }
    .pc-state { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: .5rem;
      color: #e2e8f0; font-size: .9rem; }
    .pc-tools { display: flex; align-items: center; justify-content: center; gap: .4rem; flex-wrap: wrap; }
    .pc-zoom { flex: 1 1 5rem; min-width: 4rem; max-width: 15rem; accent-color: var(--accent-strong, #123f32); }
    .pc-icon { font-size: 1.05rem; margin-right: .2rem; }
    .pc-previews { display: flex; align-items: flex-end; justify-content: center; gap: 1.25rem; flex-wrap: wrap; }
    .pc-preview { display: grid; justify-items: center; gap: .35rem; margin: 0; }
    .pc-preview canvas { display: block; border-radius: 8px; box-shadow: 0 0 0 1px var(--mexa-rule, #b4b8c5); }
    .pc-preview canvas.is-round { border-radius: 50%; }
    .pc-preview figcaption { font-size: .72rem; color: var(--mexa-ink-3, #5d6679); text-align: center; }
    .pc-facts { margin: 0; text-align: center; font-size: .8rem; color: var(--mexa-ink-2, #4b5262); font-variant-numeric: tabular-nums; }
    .pc-facts span { color: var(--mexa-ink-3, #5d6679); }
    .pc-note { margin: 0; font-size: .8rem; }
  `]
})
export class PhotoCropComponent {
  readonly crop = inject(PhotoCropService);
  private readonly injector = inject(Injector);

  @ViewChild('stage') private stageRef?: ElementRef<HTMLDivElement>;
  @ViewChild('canvas') private canvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChildren('preview') private previewRefs?: QueryList<ElementRef<HTMLCanvasElement>>;

  readonly steps = SLIDER_STEPS;
  readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly dragging = signal(false);
  readonly slider = signal(0);
  readonly stageSize = signal<Size>({ width: 320, height: 320 });
  readonly facts = signal<{ width: number; height: number; bytes: number | null } | null>(null);
  readonly lowResolution = signal('');
  readonly zoomText = signal('');
  readonly size = formatBytes;

  private job: PendingCrop | null = null;
  private photo: LoadedPhoto | null = null;
  private rotation: Rotation = 0;
  private view: View = { zoom: 1, cx: 0, cy: 0 };
  private frame: Size = { width: 280, height: 280 };
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch: { distance: number; zoom: number } | null = null;
  private drawRequest = 0;
  private estimateTimer: ReturnType<typeof setTimeout> | undefined;
  private estimate: { key: string; encoded: EncodedPhoto } | null = null;
  private resize?: ResizeObserver;
  private run = 0;

  constructor() {
    effect(() => {
      const job = this.crop.pending();
      untracked(() => this.start(job));
    });
    // another page: the form that asked has gone, so nothing is uploaded for it
    const router = inject(Router);
    router.events.pipe(
      filter((e): e is NavigationStart => e instanceof NavigationStart),
      filter(e => e.url.split(/[?#]/)[0] !== router.url.split(/[?#]/)[0]),
      takeUntilDestroyed()
    ).subscribe(() => this.crop.cancel());
    inject(DestroyRef).onDestroy(() => {
      this.crop.cancel();
      this.teardown();
    });
  }

  cancel(): void {
    this.job?.finish(null);
  }

  async use(): Promise<void> {
    const job = this.job, photo = this.photo;
    if (!job || !photo || this.status() !== 'ready' || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const key = this.key();
      const encoded = this.estimate?.key === key ? this.estimate.encoded
        : await encodePhoto(photo, this.rotation, cropRect(this.view, this.frame), job.spec);
      if (this.job !== job) return;
      const file = new File([encoded.blob], fileNameFor(job.spec, encoded.blob.type), { type: encoded.blob.type });
      job.finish({ file, width: encoded.width, height: encoded.height, originalBytes: job.file.size });
    } catch (e) {
      if (this.job === job) this.error.set(e instanceof PhotoCropError ? e.message : 'The photo could not be prepared. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  zoomBy(factor: number): void {
    if (!this.ready()) return;
    this.view = zoomAt(this.view, this.view.zoom * factor, 0, 0, this.source(), this.frame);
    this.settle();
  }

  onSlider(event: Event): void {
    if (!this.ready()) return;
    const position = Number((event.target as HTMLInputElement).value) / SLIDER_STEPS;
    this.view = zoomAt(this.view, sliderToZoom(position, this.source(), this.frame), 0, 0, this.source(), this.frame);
    this.settle(false);
  }

  rotate(): void {
    if (!this.ready() || !this.photo) return;
    const turnedView = rotateClockwise(this.view, this.rotation, this.photo.size, this.frame);
    this.rotation = turnedView.rotation;
    this.view = turnedView.view;
    this.settle();
  }

  reset(): void {
    if (!this.ready()) return;
    this.rotation = 0;
    this.view = fitView(this.source(), this.frame);
    this.settle();
  }

  onPointerDown(event: PointerEvent): void {
    if (!this.ready() || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const stage = this.stageRef?.nativeElement;
    stage?.focus({ preventScroll: true });
    try { stage?.setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: this.view.zoom };
    }
    this.dragging.set(true);
    event.preventDefault();
  }

  onPointerMove(event: PointerEvent): void {
    const last = this.pointers.get(event.pointerId);
    if (!last || !this.ready()) return;
    const next = { x: event.clientX, y: event.clientY };
    this.pointers.set(event.pointerId, next);
    if (this.pointers.size >= 2 && this.pinch) {
      const [a, b] = [...this.pointers.values()];
      const centre = this.frameCentre();
      const mid = { x: (a.x + b.x) / 2 - centre.x, y: (a.y + b.y) / 2 - centre.y };
      const distance = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      this.view = zoomAt(this.view, this.pinch.zoom * distance / this.pinch.distance, mid.x, mid.y, this.source(), this.frame);
    } else {
      this.view = pan(this.view, next.x - last.x, next.y - last.y, this.source(), this.frame);
    }
    this.requestDraw();
  }

  onPointerUp(event: PointerEvent): void {
    if (!this.pointers.delete(event.pointerId)) return;
    if (this.pointers.size < 2) this.pinch = null;
    if (this.pointers.size === 0) {
      this.dragging.set(false);
      this.settle();
    }
  }

  onWheel(event: WheelEvent): void {
    if (!this.ready()) return;
    event.preventDefault();
    const centre = this.frameCentre();
    const factor = Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * 0.0025);
    this.view = zoomAt(this.view, this.view.zoom * factor, event.clientX - centre.x, event.clientY - centre.y, this.source(), this.frame);
    this.settle();
  }

  onKey(event: KeyboardEvent): void {
    if (!this.ready()) return;
    const step = event.shiftKey ? 40 : 10;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]
    };
    if (moves[event.key]) {
      // the arrow says which way the photo goes
      this.view = pan(this.view, moves[event.key][0], moves[event.key][1], this.source(), this.frame);
    } else if (event.key === '+' || event.key === '=') {
      this.view = zoomAt(this.view, this.view.zoom * 1.1, 0, 0, this.source(), this.frame);
    } else if (event.key === '-' || event.key === '_') {
      this.view = zoomAt(this.view, this.view.zoom / 1.1, 0, 0, this.source(), this.frame);
    } else {
      return;
    }
    event.preventDefault();
    this.settle();
  }

  /* ── the job's life ─────────────────────────────────────── */

  private async start(job: PendingCrop | null): Promise<void> {
    if (job === this.job) return;
    this.teardown();
    this.job = job;
    if (!job) return;
    const run = ++this.run;
    this.status.set('loading');
    this.error.set('');
    this.facts.set(null);
    this.lowResolution.set('');
    this.rotation = 0;
    try {
      const photo = await loadPhoto(job.file);
      if (run !== this.run) { photo.release(); return; }
      this.photo = photo;
      this.status.set('ready');
      afterNextRender(() => { if (run === this.run) this.layout(true); }, { injector: this.injector });
    } catch (e) {
      if (run !== this.run) return;
      this.status.set('error');
      this.error.set(e instanceof PhotoCropError ? e.message : 'This file could not be opened as a picture. Choose another JPG, PNG or WebP.');
    }
  }

  private teardown(): void {
    this.run++;
    cancelAnimationFrame(this.drawRequest);
    this.drawRequest = 0;
    clearTimeout(this.estimateTimer);
    this.resize?.disconnect();
    this.resize = undefined;
    this.photo?.release();
    this.photo = null;
    this.estimate = null;
    this.pointers.clear();
    this.pinch = null;
    this.dragging.set(false);
    this.busy.set(false);
    this.job = null;
  }

  /** Sizes the view to the dialog (again when the dialog changes size), keeping the chosen part. */
  private layout(first: boolean): void {
    const host = this.stageRef?.nativeElement;
    if (!host || !this.photo || !this.job) return;
    const spec = this.job.spec;
    const width = Math.max(200, Math.min(host.clientWidth || 320, spec.aspect === 1 ? 360 : 480));
    const frame = { width: width - MARGIN * 2, height: (width - MARGIN * 2) / spec.aspect };
    const stage = { width, height: Math.round(frame.height + MARGIN * 2) };
    const source = this.source();
    this.view = first ? fitView(source, frame)
      : clampView({ ...this.view, zoom: this.view.zoom * frame.width / this.frame.width }, source, frame);
    this.frame = frame;
    this.stageSize.set(stage);
    this.settle();
    if (first) {
      host.focus({ preventScroll: true });
      this.resize = new ResizeObserver(() => {
        const now = Math.max(200, Math.min(host.clientWidth || 320, spec.aspect === 1 ? 360 : 480));
        if (Math.abs(now - this.stageSize().width) >= 1) this.layout(false);
      });
      this.resize.observe(host);
    }
  }

  /** After a change: redraw, and update the zoom slider, the facts and the size estimate. */
  private settle(updateSlider = true): void {
    const spec = this.job?.spec;
    if (!spec || !this.photo) return;
    const source = this.source();
    if (updateSlider) this.slider.set(Math.round(zoomToSlider(this.view.zoom, source, this.frame) * SLIDER_STEPS));
    this.zoomText.set(`${Math.round(this.view.zoom / minZoom(source, this.frame) * 100)} %`);
    const crop = cropRect(this.view, this.frame);
    const out = outputSize(crop, spec.aspect, spec.maxWidth, spec.maxHeight);
    this.facts.set({ ...out, bytes: this.estimate?.key === this.key() ? this.estimate.encoded.blob.size : null });
    this.lowResolution.set(this.lowNote(spec, crop.width, crop.height));
    this.requestDraw();
    this.scheduleEstimate();
  }

  private lowNote(spec: PhotoSpec, width: number, height: number): string {
    if (width >= spec.maxWidth / 2) return '';
    return `The part chosen is only ${Math.round(width)} × ${Math.round(height)} pixels, so it may look soft when shown large. `
      + 'Zoom out, or choose a sharper photo.';
  }

  private requestDraw(): void {
    if (this.drawRequest) return;
    this.drawRequest = requestAnimationFrame(() => {
      this.drawRequest = 0;
      this.draw();
    });
  }

  private draw(): void {
    const spec = this.job?.spec, photo = this.photo, canvas = this.canvasRef?.nativeElement;
    if (!spec || !photo || !canvas) return;
    drawStage(canvas, photo, this.rotation, this.view, this.stageSize(), this.frame, spec, this.dragging());
    const crop = cropRect(this.view, this.frame);
    // the Foundry top bar's avatar ground (header.component.scss --chrome-soft)
    const ground = spec.kind === 'company' ? '#edf2eb' : '';
    this.previewRefs?.forEach((ref, i) => {
      const preview = spec.previews[i];
      if (preview) drawPreview(ref.nativeElement, photo, this.rotation, crop, preview, spec, ground);
    });
  }

  /** The saved size is worked out once the photo has stayed still a moment. */
  private scheduleEstimate(): void {
    clearTimeout(this.estimateTimer);
    const key = this.key();
    if (this.estimate?.key === key || this.dragging()) return;
    const run = this.run;
    this.estimateTimer = setTimeout(async () => {
      const spec = this.job?.spec, photo = this.photo;
      if (!spec || !photo || run !== this.run || key !== this.key()) return;
      try {
        const encoded = await encodePhoto(photo, this.rotation, cropRect(this.view, this.frame), spec);
        if (run !== this.run || key !== this.key()) return;
        this.estimate = { key, encoded };
        const facts = this.facts();
        if (facts) this.facts.set({ ...facts, bytes: encoded.blob.size });
      } catch { /* "Use photo" says what went wrong */ }
    }, 350);
  }

  private key(): string {
    const v = this.view;
    return `${this.rotation}|${v.zoom.toFixed(6)}|${v.cx.toFixed(2)}|${v.cy.toFixed(2)}|${this.frame.width}`;
  }

  private ready(): boolean {
    return this.status() === 'ready' && !!this.photo && !this.busy();
  }

  private source(): Size {
    return this.photo ? turned(this.photo.size, this.rotation) : { width: 1, height: 1 };
  }

  /** The frame's centre on the screen. */
  private frameCentre(): { x: number; y: number } {
    const box = this.canvasRef?.nativeElement.getBoundingClientRect();
    return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: 0, y: 0 };
  }
}
