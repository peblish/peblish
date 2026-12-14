import { expect, test } from 'vitest';
import { ModerationInput } from './input.ts';
import { moderationInput } from './shared.ts';

test('a moderation reason holds no NUL, which the database cannot store; every mutation asserts it before writing', () => {
  expect(ModerationInput.allows({ reason: 'Spam' })).toBe(true);
  expect(ModerationInput.allows({ reason: null })).toBe(true);
  expect(ModerationInput.allows({ reason: 'Spam\u0000wave' })).toBe(false);
  expect(() => moderationInput({ reason: 'Spam\u0000wave' })).toThrow();
});
