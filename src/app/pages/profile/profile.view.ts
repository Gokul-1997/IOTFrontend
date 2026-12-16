import { formatDate } from '@angular/common';
import { AccountKind } from '../../shared/account-role';
import { passwordProblem, passwordStrength } from '../../shared/password-policy/password-policy';

/*
 * What My Profile says about an account, worked out apart from the page so
 * each rule can be tested on its own (profile.view.spec.ts).
 */

export function roleIcon(kind: AccountKind): string {
  return kind === 'snt' ? 'admin_panel_settings' : kind === 'company-admin' ? 'manage_accounts' : 'badge';
}

/**
 * Who can change the details, so the page can say whom to ask. A company
 * admin edits everyone else in the company (Users), S&T edits each company's
 * admin (username and email only), and nobody edits the S&T account from the app.
 */
export function managedNote(kind: AccountKind): string {
  if (kind === 'snt') return 'These details cannot be changed in the app.';
  if (kind === 'company-admin') return 'S&T manages company admin accounts. Ask S&T to change your username or email.';
  return 'Your company admin manages these details. Ask them to change your username, email or role.';
}

/**
 * The plant line, for an account that belongs to a company. No plant on the
 * account means the company as a whole: a company admin's plant is empty by
 * design (users.plant_id NULL), and pages are company-wide.
 */
export function plantLabel(profile: { company_id?: unknown; plant_id?: unknown; plant_name?: unknown } | null): string | null {
  if (!profile || profile.company_id == null) return null;
  const name = typeof profile.plant_name === 'string' ? profile.plant_name.trim() : '';
  if (name) return name;
  return profile.plant_id == null ? 'All plants' : `Plant ${profile.plant_id}`;
}

function dateOf(value: unknown): Date | null {
  if (value == null || value === '') return null;
  const at = new Date(value as string);
  return Number.isFinite(at.getTime()) ? at : null;
}

/** "Today, 3:39 AM", "Yesterday, 6:10 PM", else "3 Dec 2026, 9:15 AM"; null when there is no time. */
export function whenLabel(value: unknown, locale: string, now: Date = new Date()): string | null {
  const at = dateOf(value);
  if (!at) return null;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  const time = formatDate(at, 'h:mm a', locale);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return formatDate(at, 'd MMM y, h:mm a', locale);
}

/** "14 Aug 2025"; null when there is no date. */
export function dayLabel(value: unknown, locale: string): string | null {
  const at = dateOf(value);
  return at ? formatDate(at, 'd MMM y', locale) : null;
}

/* ── the new password ──────────────────────────────────────────────── */

export interface PasswordDraft { current_password: string; new_password: string; confirm_password: string; }
export type PasswordField = 'current' | 'new' | 'confirm';

/** The API's rules (POST /auth/change-password, 16 Dec 2026): 8+ characters with an
 *  uppercase, a lowercase, a number and a special character — shared/password-policy. */
export { PASSWORD_MIN } from '../../shared/password-policy/password-policy';

/** What the new password already meets, shown as the person types: the rules
 *  (strong: every one met) and, here only, that it is not the current one. */
export function passwordChecks(draft: PasswordDraft): { strong: boolean; different: boolean } {
  return {
    strong: passwordStrength(draft.new_password).ok,
    different: !!draft.new_password && draft.new_password !== draft.current_password
  };
}

/** One problem per field, in the order the fields are filled in. */
export function passwordProblems(draft: PasswordDraft): Partial<Record<PasswordField, string>> {
  const problems: Partial<Record<PasswordField, string>> = {};
  if (!draft.current_password) problems.current = 'Enter your current password.';
  if (!draft.new_password) problems.new = 'Enter a new password.';
  else if (passwordProblem(draft.new_password, 'New password')) problems.new = `${passwordProblem(draft.new_password, 'New password')}.`;
  else if (draft.new_password === draft.current_password) problems.new = 'Choose a password different from your current one.';
  if (!draft.confirm_password) problems.confirm = 'Enter the new password again.';
  else if (draft.new_password && draft.confirm_password !== draft.new_password) problems.confirm = 'The two new passwords do not match.';
  return problems;
}
