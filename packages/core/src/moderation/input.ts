import { ModInput } from '@peblish/schema/modlog';
import { storable } from '../storable.ts';

// A moderation action's input as core takes it: schema's ModInput with a reason the database can
// store (no NUL, storable.ts). Schema imports no core, so the check is added here. Pure, so the
// website's form and the API run it before calling core.

export const ModerationInput = ModInput.and({ 'reason?': storable.or('null') });
export type ModerationInput = typeof ModerationInput.infer;
