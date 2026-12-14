import { type } from 'arktype';

// PostgreSQL's text type holds no NUL (U+0000): a write with one fails in the database. Every
// input that becomes text refuses it here instead, before anything is written. Pure (ArkType
// only), so a form in the browser can run the same check.

/** Text PostgreSQL can store; a string with a NUL is refused. */
export const storable = type('string').narrow((text, ctx) => !text.includes('\u0000') || ctx.mustBe('text without U+0000'));

/** `text` without its NULs, for text from another server that is stored as it came. */
export const withoutNul = (text: string): string => text.replaceAll('\u0000', '');
