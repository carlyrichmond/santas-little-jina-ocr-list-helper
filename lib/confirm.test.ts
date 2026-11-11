import { describe, expect, it } from 'vitest';
import { isConfirmed } from './confirm';

describe('isConfirmed', () => {
  it.each(['y', 'Y', 'yes', 'YES', 'Yes', ' y ', '\tyes\n'])('accepts %j', (answer) => {
    expect(isConfirmed(answer)).toBe(true);
  });

  it.each(['', ' ', 'n', 'N', 'no', 'delete', 'recreate', 'yeah', 'yy', 'y es', 'ye'])('rejects %j', (answer) => {
    expect(isConfirmed(answer)).toBe(false);
  });
});
