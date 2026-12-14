import { storable } from '@peblish/core/storable';
import { type } from 'arktype';
import { refuse } from '../problem.ts';

// The write operations hold their input to core's own validators (NewPost, PostEdit, NewComment)
// before calling core, whose mutations assert the same and would otherwise throw a 500. Core's
// rules that are not plain data (characters counted after normalising, an address without
// credentials) are checked here and answer the same 422 as the operation's validators.

/**
 * `value` checked by core's `validator`, or a 422 naming each field as the request sent it:
 * `names` maps core's field names to the body's (bodyMd to body).
 */
export function checkedBy<T>(validator: (value: unknown) => T | type.errors, value: unknown, names: Record<string, string> = {}): T {
  const out = validator(value);
  if (!(out instanceof type.errors)) return out;
  return refuse('form.invalid', {
    errors: out.map((error) => {
      const [field = '', ...rest] = error.path.map(String);
      return { path: ['body', names[field] ?? field, ...rest].join('.'), message: `must be ${error.expected}` };
    }),
  });
}

/**
 * `text` as sent, or a 422 on `path` when it holds a NUL, which the database cannot store (core's
 * storable): for free text core writes without a validator that refuses one.
 */
export function storableAt<T extends string | null | undefined>(path: string, text: T): T {
  if (typeof text === 'string' && !storable.allows(text))
    refuse('form.invalid', { errors: [{ path, message: 'must be text without U+0000' }] });
  return text;
}

/** Browsers and some clients send line breaks as CRLF; posts and comments keep LF, as the website's forms do. */
export const lineFeeds = (text: string) => text.replace(/\r\n?/g, '\n');
