import { type } from 'arktype';
import { markdownMaxLength } from '../markdown.ts';
import { Handle, Timestamp } from './wire.ts';

// /api/v1/admin/pages: the instance's fixed pages (rules, terms, ...) in each language, their
// drafts, and save, publish and unpublish.

const Stamp = type({ at: Timestamp, by: Handle.or('null') });

export const PageSummary = type({
  slug: 'string',
  language: 'string',
  /** Live, live with edits not yet published, a draft only, or not written. */
  status: "'published' | 'changed' | 'draft' | 'missing'",
  /** When the live revision took effect and who published it. */
  published: Stamp.or('null'),
  /** When the draft was last saved and by whom. */
  edited: Stamp.or('null'),
});

export const PageList = type({ items: PageSummary.array() });

export const PageParams = type({ '+': 'reject', slug: '0 < string <= 64', language: '0 < string <= 16' });

export const PageDetail = PageSummary.and({
  /** Null when the page has no draft in this language yet. */
  draft: type({ title: 'string', body: 'string', updatedAt: Timestamp }).or('null'),
  /** Placeholders a publish would still find unfilled; empty when it is ready. */
  unresolved: 'string[]',
});

/** The body is Markdown. */
export const PageSaveBody = type({ '+': 'reject', title: '1 <= string <= 120', body: `string <= ${markdownMaxLength}` });
