import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { BRAND } from '../../brand';
import { NavItem, pathMatches } from '../nav-menu';
import { pageKey } from '../page-identity';

/** Navigation is presentational; HeaderComponent owns grants and drawer state. */
@Component({
  selector: 'app-workspace-sidebar', standalone: true,
  imports: [CommonModule, RouterModule, MatIconModule],
  templateUrl: './sidebar.component.html', styleUrl: './sidebar.component.scss',
})
export class SidebarComponent {
  private readonly router = inject(Router);
  readonly brand = BRAND;
  @Input() menus: NavItem[] = [];
  @Input() homeRoute = '/dashboard';
  @Input() companyName = '';
  @Input() planName = '';
  @Input() isSntSuper = false;
  @Input() isOpen = false;
  @Input() openMenu: string | null = null;
  @Input() connected = false;
  @Output() readonly menuToggled = new EventEmitter<string>();
  @Output() readonly menuClosed = new EventEmitter<void>();
  @Output() readonly drawerClosed = new EventEmitter<void>();
  isActive(path: string | undefined): boolean { return pathMatches(this.router.url, path); }
  isChildActive(children: NavItem[] | undefined): boolean { return !!children?.some(c => this.isActive(c.path)); }
  keyOf(path: string | undefined): string { return pageKey(path || ''); }
}
