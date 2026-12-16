import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { PASSWORD_MAX, PASSWORD_MIN, passwordProblem, passwordStrength } from './password-policy';
import { PasswordStrengthComponent } from './password-strength.component';

describe('the password rules (16 Dec 2026)', () => {
  it('are 8 to 64 characters with an uppercase, a lowercase, a number and a special character', () => {
    expect([PASSWORD_MIN, PASSWORD_MAX]).toEqual([8, 64]);
    for (const ok of ['Abcdef1!', 'Mexa@2026', 'Night Shift #7a', 'P4ss_word']) {
      expect(passwordProblem(ok)).toBe('');
      expect(passwordStrength(ok).ok).toBe(true);
    }
  });

  it('say what is missing in the API\'s own words (Backend lib/password-policy.js)', () => {
    expect(passwordProblem('abcdef1!')).toBe('Password needs an uppercase letter (A-Z)');
    expect(passwordProblem('ABCDEF1!')).toBe('Password needs a lowercase letter (a-z)');
    expect(passwordProblem('Abcdefg!')).toBe('Password needs a number (0-9)');
    expect(passwordProblem('Abcdefg1')).toBe('Password needs a special character (such as ! @ # $ %)');
    expect(passwordProblem('Abc 1def')).toBe('Password needs a special character (such as ! @ # $ %)');
    expect(passwordProblem('abc', 'New password'))
      .toBe('New password needs at least 8 characters, an uppercase letter (A-Z), a number (0-9) and a special character (such as ! @ # $ %)');
    expect(passwordProblem('')).toBe('Password is required');
    expect(passwordProblem('Aa1!' + 'x'.repeat(61))).toBe('Password must be 64 characters or fewer');
    // 40 characters but over bcrypt's 72 bytes
    expect(passwordProblem('Aa1!' + 'é'.repeat(36))).toBe('Password must be 64 characters or fewer');
  });

  it('give four levels by the rules met: Weak, Fair, Good, Strong', () => {
    const level = (p: string) => [passwordStrength(p).level, passwordStrength(p).label];
    expect(level('')).toEqual([0, '']);
    expect(level('a')).toEqual([1, 'Weak']);            // lowercase
    expect(level('abcdefgh')).toEqual([1, 'Weak']);     // lowercase + length
    expect(level('abcdefg1')).toEqual([2, 'Fair']);     // + number
    expect(level('Abcdefg1')).toEqual([3, 'Good']);     // + uppercase
    expect(level('Abcdef1!')).toEqual([4, 'Strong']);   // + special: every rule
    expect(level('Ab1!')).toEqual([3, 'Good']);         // all four kinds, too short
  });

  it('only Strong can be saved, and never a password over the limit', () => {
    expect(passwordStrength('Abcdefg1').ok).toBe(false);
    const long = passwordStrength('Aa1!' + 'x'.repeat(61));
    expect([long.level, long.tooLong, long.ok]).toEqual([4, true, false]);
  });
});

describe('PasswordStrengthComponent', () => {
  const render = (password: string, extra: { label: string; met: boolean }[] = []) => {
    const fixture = TestBed.createComponent(PasswordStrengthComponent);
    fixture.componentRef.setInput('password', password);
    fixture.componentRef.setInput('listId', 'pw-rules');
    fixture.componentRef.setInput('extra', extra);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('names the four levels before anything is typed, with every rule open', () => {
    const el = render('');
    expect(el.getAttribute('data-level')).toBe('0');
    expect(text(el.querySelector('.pws-level'))).toBe('4 levels: Weak · Fair · Good · Strong');
    expect(el.querySelectorAll('.pws-bar.is-on').length).toBe(0);
    expect(el.querySelectorAll('.pws-rules li').length).toBe(5);
    expect(el.querySelectorAll('.pws-rules li.is-met').length).toBe(0);
    expect(el.querySelector('ul')!.id).toBe('pw-rules');
  });

  it('fills one bar per level, says it in words, and ticks the rules met', () => {
    const el = render('abcdefg1');
    expect(el.getAttribute('data-level')).toBe('2');
    expect(text(el.querySelector('.pws-level'))).toBe('Strength: Fair');
    expect(el.querySelectorAll('.pws-bar.is-on').length).toBe(2);
    const met = [...el.querySelectorAll('.pws-rules li.is-met')].map(li => text(li).replace(/^check_circle /, ''));
    expect(met).toEqual(['At least 8 characters (done)', 'A lowercase letter (a–z) (done)', 'A number (0–9) (done)']);
    // the level is announced as it changes; the bars are not read out
    expect(el.querySelector('.pws-level')!.getAttribute('aria-live')).toBe('polite');
    expect(el.querySelector('.pws-bars')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('adds a page\'s own check, and says when the password is too long', () => {
    const el = render('Aa1!' + 'x'.repeat(61), [{ label: 'Not the same as your current password', met: true }]);
    expect(el.getAttribute('data-level')).toBe('4');
    expect(text(el.querySelector('.pws-rules li:nth-child(6)'))).toContain('Not the same as your current password (done)');
    expect(text(el.querySelector('.pws-rules li.is-over'))).toBe('error_outline No more than 64 characters');
  });
});
