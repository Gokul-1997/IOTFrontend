import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ThemeService } from '../../core/services/theme.service';
import { AuthService } from '../../core/services/auth.service';
import { AlarmNotificationSettingsComponent } from './alarm-notification-settings.component';

/**
 * Personal display and alarm preferences, plus company administration. How
 * much Mexa AI may be used is not here: S&T alone sets it (23 Oct 2026).
 *
 * 10 Dec 2026, the user: "Settings page also look better, very professional
 * feel". Each section is a card with a head (its title, and its reach as a
 * chip), and every setting is one row: an icon tile, what it is and does, and
 * its switch or link. My Profile, its neighbour in the account menu, uses the
 * same shapes. The look is in styles/_settings.scss, keyed to the page.
 */
@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, RouterLink, AlarmNotificationSettingsComponent],
  templateUrl: './settings.component.html'
})
export class SettingsComponent {
  readonly companyAdmin: boolean;
  readonly alarmNotifications: boolean;

  constructor(public theme: ThemeService, auth: AuthService) {
    this.companyAdmin = auth.isAdmin() && !auth.isSntSuper();
    this.alarmNotifications = !auth.isSntSuper() && ['page:alarms:view', 'page:analytics-alarms:view', 'page:dashboard:view']
      .some(permission => auth.hasPermission(permission));
  }
}
