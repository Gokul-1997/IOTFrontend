import { ChangeDetectorRef, Component, DestroyRef, inject, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AlarmService } from '../../core/services/alarm.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { alarmText } from '../alarm-text';
import { SEVERITY, severityOf } from '../severity';

interface Alarm {
  id: number | string;
  machine_serial_no: string;
  alarm_code?: string;
  alarm_type?: string;
  message?: string;
  severity?: string;
  started_at?: string;
  is_resolved?: boolean;
}

/** Machine Alarms and Alarms Details share the same resolution workflow. */
@Component({
  selector: 'app-resolve-alarm',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './resolve-alarm.component.html'
})
export class ResolveAlarmComponent {
  private readonly auth = inject(AuthService);
  private readonly alarms = inject(AlarmService);
  private readonly toast = inject(ToastService);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  readonly resolved = output<void>();
  readonly SEV = SEVERITY;
  readonly sevOf = severityOf;
  readonly alarmText = alarmText;
  resolving: Alarm | null = null;
  duration = '';
  resolveNote = '';
  resolveSaving = false;
  resolveError = '';

  open(alarm: Alarm, duration = ''): void {
    if (this.resolveSaving || !alarm.id || alarm.is_resolved || !this.auth.hasAction('alarms', 'resolve')) return;
    this.resolving = alarm;
    this.duration = duration;
    this.resolveNote = '';
    this.resolveError = '';
    this.cdr.markForCheck();
  }

  close(): void {
    if (this.resolveSaving) return;
    this.resolving = null;
    this.cdr.markForCheck();
  }

  resolve(): void {
    const alarm = this.resolving;
    if (!alarm || this.resolveSaving || !this.auth.hasAction('alarms', 'resolve')) return;
    this.resolveSaving = true;
    this.resolveError = '';
    this.alarms.resolveAlarm(alarm.id, this.resolveNote.trim()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.resolveSaving = false;
        this.close();
        this.toast.success(`Alarm on ${alarm.machine_serial_no} resolved`);
        this.resolved.emit();
      },
      error: err => {
        this.resolveSaving = false;
        this.resolveError = err?.error?.message || 'Could not resolve this alarm. Try again.';
        this.cdr.markForCheck();
      }
    });
  }
}
