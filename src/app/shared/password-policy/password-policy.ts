/**
 * The password rules (16 Dec 2026), the same as the API's lib/password-policy.js:
 * 8 to 64 characters with an uppercase letter, a lowercase letter, a number and
 * a special character. Every place a password is chosen uses them: adding or
 * editing a user, My Profile → Change password, and the reset / setup link.
 * Signing in never checks them, so an older password keeps working until it is
 * next changed.
 *
 * While the person types, the rules met give one of four levels —
 * Weak, Fair, Good, Strong — and only Strong (every rule met) can be saved.
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;
/** bcrypt reads only the first 72 bytes; a longer password would match on its start alone. */
const BCRYPT_MAX_BYTES = 72;

export type PasswordRuleKey = 'length' | 'upper' | 'lower' | 'number' | 'special';
export type PasswordLevel = 0 | 1 | 2 | 3 | 4;
export const PASSWORD_LEVELS: Record<PasswordLevel, string> = { 0: '', 1: 'Weak', 2: 'Fair', 3: 'Good', 4: 'Strong' };

export interface PasswordRule { key: PasswordRuleKey; label: string; met: boolean; }
export interface PasswordStrength {
  /** 0 with nothing typed; then 1 Weak (2 rules or fewer), 2 Fair (3), 3 Good (4), 4 Strong (all 5) */
  level: PasswordLevel;
  label: string;
  rules: PasswordRule[];
  tooLong: boolean;
  /** every rule met and not too long: the only password that can be saved */
  ok: boolean;
}

const RULES: { key: PasswordRuleKey; label: string; need: string; test: (p: string) => boolean }[] = [
  { key: 'length', label: `At least ${PASSWORD_MIN} characters`, need: `at least ${PASSWORD_MIN} characters`,
    test: p => [...p].length >= PASSWORD_MIN },
  { key: 'upper', label: 'An uppercase letter (A–Z)', need: 'an uppercase letter (A-Z)', test: p => /[A-Z]/.test(p) },
  { key: 'lower', label: 'A lowercase letter (a–z)', need: 'a lowercase letter (a-z)', test: p => /[a-z]/.test(p) },
  { key: 'number', label: 'A number (0–9)', need: 'a number (0-9)', test: p => /[0-9]/.test(p) },
  // anything that is not a letter, a number or a space: ! @ # $ % & * ? …
  { key: 'special', label: 'A special character (! @ # $ % …)', need: 'a special character (such as ! @ # $ %)',
    test: p => /[^A-Za-z0-9\s]/.test(p) }
];

const bytes = (p: string) => new TextEncoder().encode(p).length;

function isTooLong(p: string): boolean {
  return [...p].length > PASSWORD_MAX || bytes(p) > BCRYPT_MAX_BYTES;
}

/** The rules the password meets, and its level, for the meter under the field. */
export function passwordStrength(password: string | null | undefined): PasswordStrength {
  const p = password ?? '';
  const rules = RULES.map(r => ({ key: r.key, label: r.label, met: r.test(p) }));
  const met = rules.filter(r => r.met).length;
  const level: PasswordLevel = !p ? 0 : met >= 5 ? 4 : met === 4 ? 3 : met === 3 ? 2 : 1;
  const tooLong = isTooLong(p);
  return { level, label: PASSWORD_LEVELS[level], rules, tooLong, ok: level === 4 && !tooLong };
}

/** The API's own sentence for what is wrong ('' when the password meets every rule). */
export function passwordProblem(password: string | null | undefined, label = 'Password'): string {
  const p = password ?? '';
  if (!p) return `${label} is required`;
  if (isTooLong(p)) return `${label} must be ${PASSWORD_MAX} characters or fewer`;
  const missing = RULES.filter(r => !r.test(p)).map(r => r.need);
  if (!missing.length) return '';
  const list = missing.length < 2 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`;
  return `${label} needs ${list}`;
}
