import { describe, expect, it } from 'vitest';
import { accountKind, roleLabel } from './account-role';

describe('the role an account is shown with (top bar and My Profile)', () => {
  it('knows S&T, a company admin (ADMIN is its older name) and everyone else', () => {
    expect(accountKind(['SNT_SUPER'])).toBe('snt');
    expect(accountKind([], 'snt_super')).toBe('snt');
    expect(accountKind(['COMPANY_ADMIN'], 'company_user')).toBe('company-admin');
    expect(accountKind(['ADMIN'])).toBe('company-admin');
    expect(accountKind(['OPERATOR'], 'company_user')).toBe('member');
    expect(accountKind([])).toBe('member');
  });

  it('names the role in words, never the stored code', () => {
    expect(roleLabel(['SNT_SUPER'])).toBe('S&T Super Admin');
    expect(roleLabel(['ADMIN'])).toBe('Company Admin');
    expect(roleLabel(['COMPANY_ADMIN'])).toBe('Company Admin');
    expect(roleLabel(['OPERATOR'])).toBe('Operator');
    expect(roleLabel(['PLANT_ADMIN'])).toBe('Plant Admin');
    expect(roleLabel([], 'company_user')).toBe('Company User');
    expect(roleLabel([])).toBe('User');
  });

  it('shows a role a company named itself as it was typed', () => {
    expect(roleLabel(['CNC Setter'])).toBe('CNC Setter');
    expect(roleLabel(['QA'])).toBe('QA');
    expect(roleLabel(['Shift lead'])).toBe('Shift lead');
    expect(roleLabel(['  Line-2 Inspector '])).toBe('Line-2 Inspector');
  });
});
