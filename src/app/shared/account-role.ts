/*
 * The role a signed-in account is shown with, the same in the top bar and on
 * My Profile: "Company Admin", "Operator" — never the stored code
 * ("OPERATOR", or "ADMIN", the older name of the company admin role).
 */

/** Who manages the account: S&T, a company's admin, or anyone else in a company. */
export type AccountKind = 'snt' | 'company-admin' | 'member';

export function accountKind(roles: readonly string[], userType?: string | null): AccountKind {
  if (userType === 'snt_super' || roles.includes('SNT_SUPER')) return 'snt';
  // ADMIN is the older name of the company admin role (auth.service isCompanyAdmin)
  if (roles.includes('COMPANY_ADMIN') || roles.includes('ADMIN')) return 'company-admin';
  return 'member';
}

/** The role in words: the person's role, not the coarse user_type
 *  ("company_user" is every company account, its admin included). A stored
 *  code reads as words (PLANT_ADMIN → "Plant Admin"); a role a company named
 *  itself ("CNC Setter") is shown as it was typed. */
export function roleLabel(roles: readonly string[], userType?: string | null): string {
  const kind = accountKind(roles, userType);
  if (kind === 'snt') return 'S&T Super Admin';
  if (kind === 'company-admin') return 'Company Admin';
  const raw = String(roles[0] || userType || '').trim();
  if (!raw) return 'User';
  // OPERATOR, PLANT_ADMIN, company_user — but not a short name such as "QA" or "CNC"
  const code = (/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(raw) && (raw.length > 3 || raw.includes('_')))
    || /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(raw);
  if (!code) return raw;
  return raw.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}
