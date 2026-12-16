import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { PASSWORD_MAX, passwordStrength } from './password-policy';

/** One more line for the list, such as My Profile's "Not the same as your current password". */
export interface PasswordExtraCheck { label: string; met: boolean; }

/**
 * Under a new-password field (16 Dec 2026): four bars and the level in words
 * (Weak, Fair, Good, Strong), then each rule ticked as it is met. The field
 * names the list in its aria-describedby (`listId`), so a screen reader reads
 * the rules with the field; the level is announced as it changes. Styles:
 * styles/_password.scss.
 */
@Component({
  selector: 'app-password-strength',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-level]': 'strength().level' },
  template: `
    <div class="pws-head">
      <span class="pws-bars" aria-hidden="true">
        @for (n of steps; track n) { <span class="pws-bar" [class.is-on]="strength().level >= n"></span> }
      </span>
      <span class="pws-level" aria-live="polite">
        @if (strength().level) { Strength: <strong>{{ strength().label }}</strong> } @else { 4 levels: Weak · Fair · Good · Strong }
      </span>
    </div>
    <ul class="pws-rules" [id]="listId()">
      @for (rule of strength().rules; track rule.key) {
        <li [class.is-met]="rule.met">
          <span class="material-icons" aria-hidden="true">{{ rule.met ? 'check_circle' : 'radio_button_unchecked' }}</span>
          {{ rule.label }}<span class="sr-only">{{ rule.met ? ' (done)' : ' (not yet)' }}</span>
        </li>
      }
      @for (check of extra(); track check.label) {
        <li [class.is-met]="check.met">
          <span class="material-icons" aria-hidden="true">{{ check.met ? 'check_circle' : 'radio_button_unchecked' }}</span>
          {{ check.label }}<span class="sr-only">{{ check.met ? ' (done)' : ' (not yet)' }}</span>
        </li>
      }
      @if (strength().tooLong) {
        <li class="is-over">
          <span class="material-icons" aria-hidden="true">error_outline</span>
          No more than {{ max }} characters
        </li>
      }
    </ul>
  `
})
export class PasswordStrengthComponent {
  /** the password as typed */
  readonly password = input<string | null | undefined>('');
  /** the id of the rule list, for the field's aria-describedby */
  readonly listId = input.required<string>();
  readonly extra = input<PasswordExtraCheck[]>([]);

  readonly strength = computed(() => passwordStrength(this.password()));
  readonly steps = [1, 2, 3, 4] as const;
  readonly max = PASSWORD_MAX;
}
