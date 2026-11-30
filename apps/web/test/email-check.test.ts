import { describe, expect, it } from 'vitest';

import { emailProblem } from '@/lib/email';
import en from '@/i18n/en.json';

describe('the login says what is wrong with the e-mail address', () => {
  it('empty asks for one; "abc" is not an address; a real one passes', () => {
    expect(emailProblem('')).toBe('email_required');
    expect(emailProblem('   ')).toBe('email_required');
    expect(emailProblem('abc')).toBe('email_invalid');
    expect(emailProblem('abc@')).toBe('email_invalid');
    expect(emailProblem('a@b')).toBe('email_invalid');
    expect(emailProblem(' owner@example.lk ')).toBeNull();
    expect(en.account.email_invalid).toBe('That is not an e-mail address.');
    expect(en.account.email_required).toBe('Enter your e-mail address.');
  });
});
