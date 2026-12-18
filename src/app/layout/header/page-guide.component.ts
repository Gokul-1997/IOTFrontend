import { Component, ElementRef, inject, viewChild } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { GuideStep, buildGuide } from './page-guide';

@Component({
  selector: 'app-page-guide',
  standalone: true,
  template: `
    <button type="button" class="hdr-icon-btn" aria-label="Info and walkthrough" title="How to use this page"
            aria-haspopup="dialog" (click)="open()">
      <span class="material-icons" aria-hidden="true">info_outline</span>
    </button>
    <dialog #guide aria-labelledby="guide-title" (close)="steps = []">
      @if (steps[index]; as step) {
        <div class="top">
          <strong> MEXA guide · {{ index + 1 }} of {{ steps.length }}</strong>
          <button type="button" class="hdr-icon-btn" aria-label="Close guide" (click)="guide.close()">
            <span class="material-icons" aria-hidden="true">close</span>
          </button>
        </div>
        <progress aria-label="Guide progress" [value]="index + 1" [max]="steps.length"></progress>
        <div aria-live="polite" aria-atomic="true" class="body">
          <h2 id="guide-title">{{ step.title }}</h2>
          @for (item of step.items; track $index) {
            <div class="entry"><strong>{{ item.label }}</strong><p>{{ item.text }}</p></div>
          }
        </div>
        <div class="actions">
          <button type="button" [disabled]="!index" (click)="move(-1)">Back</button>
          <button type="button" class="next" (click)="index + 1 === steps.length ? guide.close() : move(1)">
            {{ index + 1 === steps.length ? 'Done' : 'Next' }}
          </button>
        </div>
      }
    </dialog>
  `,
  styles: [`
    :host { display: inline-flex; }
    dialog { --ink: #171f35; --brand: #2b3990; --muted: #47556a; --rule: #e2e7ef;
      color: var(--ink); background: white; width: min(470px, calc(100vw - 32px)); padding: 20px 24px 24px;
      max-height: 88dvh; margin: auto; border: none; border-radius: 20px;
      box-shadow: 0 24px 80px #09103650; text-align: left; white-space: normal; overflow-wrap: anywhere; }
    :host-context(.dark) dialog { background: #141f3e; --ink: #f8faff; --brand: #bdccff; --muted: #d5dbee; --rule: #364466; }
    dialog::backdrop { background: #080e2e99; }
    .top, .actions { display: flex; justify-content: space-between; align-items: center; color: var(--brand); }
    .top { font-size: 14px; }
    progress { width: 100%; height: 6px; display: block; margin: 8px 0 20px; accent-color: var(--brand); }
    progress::-webkit-progress-bar { background: var(--rule); border-radius: 10px; }
    progress::-webkit-progress-value { background: #2b3990; border-radius: 10px; }
    progress { appearance: none; }
    h2 { font-size: 23px; line-height: 1.3; font-weight: 750; color: var(--ink); margin-bottom: 16px; }
    .entry { margin-top: 14px; font-size: 15px; line-height: 1.5; }
    p { margin-top: 4px; color: var(--muted); }
    .actions { border-top: 1px solid var(--rule); margin-top: 22px; padding-top: 16px; }
    .actions button { padding: 10px 20px; font-weight: 650; cursor: pointer; border-radius: 10px; }
    .actions button:disabled { visibility: hidden; }
    button:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
    .next { color: white; background: #2b3990; }
  `],
})
export class PageGuideComponent {
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('guide');
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  steps: GuideStep[] = [];
  index = 0;

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event instanceof NavigationStart && this.steps.length) this.dialog().nativeElement.close();
    });
  }

  open() {
    const root = this.host.nativeElement.ownerDocument.querySelector('.mexa-page') ?? this.host.nativeElement.parentElement;
    if (!root) return;
    this.steps = buildGuide(this.router.url, root);
    this.index = 0;
    this.dialog().nativeElement.showModal();
  }

  move(delta: number) {
    this.index += delta;
    this.dialog().nativeElement.scrollTop = 0;
  }
}
