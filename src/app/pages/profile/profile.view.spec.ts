import { describe, expect, it } from 'vitest';
import {
  PasswordDraft, dayLabel, managedNote, passwordChecks, passwordProblems, plantLabel, roleIcon, whenLabel
} from './profile.view';

const draft = (current_password: string, new_password: string, confirm_password: string): PasswordDraft =>
  ({ current_password, new_password, confirm_password });

describe('what My Profile says about an account', () => {
  it('says who can change the details, by kind of account', () => {
    expect(managedNote('snt')).toBe('These details cannot be changed in the app.');
    expect(managedNote('company-admin')).toContain('Ask S&T to change your username or email');
    expect(managedNote('member')).toContain('Your company admin manages these details');
    expect(roleIcon('snt')).toBe('admin_panel_settings');
    expect(roleIcon('company-admin')).toBe('manage_accounts');
    expect(roleIcon('member')).toBe('badge');
  });

  it('names the plant; no plant on a company account means all of them; S&T has no plant line', () => {
    expect(plantLabel({ company_id: 4, plant_id: 2, plant_name: 'Hosur Plant 2' })).toBe('Hosur Plant 2');
    expect(plantLabel({ company_id: 4, plant_id: null, plant_name: null })).toBe('All plants');
    expect(plantLabel({ company_id: 4, plant_id: 3, plant_name: '  ' })).toBe('Plant 3');
    expect(plantLabel({ company_id: null, plant_id: null })).toBeNull();
    expect(plantLabel(null)).toBeNull();
  });

  it('says today and yesterday in words, an older sign-in with its date', () => {
    const now = new Date(2026, 11, 7, 10, 30);
    expect(whenLabel(new Date(2026, 11, 7, 3, 39).toISOString(), 'en-US', now)).toBe('Today, 3:39 AM');
    expect(whenLabel(new Date(2026, 11, 6, 18, 10).toISOString(), 'en-US', now)).toBe('Yesterday, 6:10 PM');
    expect(whenLabel(new Date(2026, 11, 3, 9, 15).toISOString(), 'en-US', now)).toBe('3 Dec 2026, 9:15 AM');
    // across a month and a year
    expect(whenLabel(new Date(2025, 11, 31, 23, 50).toISOString(), 'en-US', new Date(2026, 0, 1, 0, 5))).toBe('Yesterday, 11:50 PM');
    expect(whenLabel(null, 'en-US', now)).toBeNull();
    expect(whenLabel('not a date', 'en-US', now)).toBeNull();
    expect(dayLabel('2025-08-14T12:00:00.000Z', 'en-US')).toBe('14 Aug 2025');
    expect(dayLabel(undefined, 'en-US')).toBeNull();
  });
});

describe('the new password', () => {
  it('ticks what it already meets as it is typed', () => {
    expect(passwordChecks(draft('', '', ''))).toEqual({ strong: false, different: false });
    expect(passwordChecks(draft('Old#pass1', 'short', ''))).toEqual({ strong: false, different: true });
    expect(passwordChecks(draft('Old#pass1', 'Old#pass1', ''))).toEqual({ strong: true, different: false });
    expect(passwordChecks(draft('Old#pass1', 'Spindle#2026', ''))).toEqual({ strong: true, different: true });
  });

  it('gives one problem per field, as the API would refuse it', () => {
    expect(passwordProblems(draft('', '', ''))).toEqual({
      current: 'Enter your current password.', new: 'Enter a new password.', confirm: 'Enter the new password again.'
    });
    expect(passwordProblems(draft('Old#pass1', 'short', 'short')).new)
      .toBe('New password needs at least 8 characters, an uppercase letter (A-Z), a number (0-9) and a special character (such as ! @ # $ %).');
    expect(passwordProblems(draft('Old#pass1', 'Old#pass1', 'Old#pass1')).new).toBe('Choose a password different from your current one.');
    expect(passwordProblems(draft('Old#pass1', 'Spindle#2026', 'Spindle#2025')).confirm).toBe('The two new passwords do not match.');
    expect(passwordProblems(draft('Old#pass1', 'Spindle#2026', 'Spindle#2026'))).toEqual({});
  });

  it('holds to the four rules (16 Dec 2026): eight digits are no longer enough', () => {
    expect(passwordProblems(draft('Old#pass1', '12345678', '12345678')).new)
      .toBe('New password needs an uppercase letter (A-Z), a lowercase letter (a-z) and a special character (such as ! @ # $ %).');
    // exactly eight characters with all four kinds is enough
    expect(passwordProblems(draft('Old#pass1', 'Aa1!aaaa', 'Aa1!aaaa'))).toEqual({});
  });
});
