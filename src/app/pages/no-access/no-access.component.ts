import { Component } from '@angular/core';
import { Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-no-access',
  standalone: true,
  imports: [CommonModule],
  template: `
    <section class="access-state" aria-labelledby="access-title">
      <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v12H5zM12 15v3"/></svg>
      <span class="workspace-eyebrow">WORKSPACE / ACCESS CONTROL</span>
      <h1 id="access-title">Access Denied</h1>
      <p>You don't have permission to access this page.<br>Contact your administrator to request access.</p>
      <div class="access-state-actions"><button type="button" class="ui-btn ui-btn-primary" (click)="goBack()">Go Back</button><button type="button" class="ui-btn ui-btn-ghost" (click)="logout()">Logout</button></div>
    </section>
  `
})
export class NoAccessComponent {
  constructor(private router: Router, private auth: AuthService) {}

  goBack() {
    window.history.length > 1 ? window.history.back() : this.router.navigate(['/']);
  }

  logout() {
    this.auth.logout();
  }
}
