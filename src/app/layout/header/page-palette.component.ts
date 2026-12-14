import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatIconModule } from '@angular/material/icon';

export interface PageDestination { label: string; path: string; hint: string; icon: string; section: string; key: string; }

@Component({
  selector: 'app-page-palette', standalone: true,
  imports: [CommonModule, MatIconModule],
  templateUrl: './page-palette.component.html', styleUrl: './page-palette.component.scss',
})
export class PagePaletteComponent {
  @Input() query = '';
  @Input() results: PageDestination[] = [];
  @Input() selectedIndex = 0;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly chosen = new EventEmitter<string>();
  @Output() readonly hovered = new EventEmitter<number>();
  @Output() readonly queryChanged = new EventEmitter<Event>();
  @Output() readonly keyPressed = new EventEmitter<KeyboardEvent>();
  trackPalette(_index: number, item: PageDestination): string { return item.path; }
}
