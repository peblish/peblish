import { type } from 'arktype';
import { Id } from './wire.ts';

// A report a member files, as the website's report form takes it.

/**
 * The categories, as core's report form offers them (core reports/categories.ts; a test in web's
 * api/operations holds the two lists together). Which apply depends on the target: core refuses a
 * category that does not fit it (report.category_invalid).
 */
export const reportCategoryKeys = [
  'child_safety',
  'terror_violence',
  'intimate_image',
  'copyright',
  'under_16',
  'threats_harassment',
  'hate',
  'spam',
  'fraud_illegal',
  'sexual_content',
  'other',
] as const;

/**
 * A report about a post, a comment, or an actor (a person or a community). `details` is required
 * for the category other. `forward` also sends a report about content to the moderators of the
 * remote community or author it came from, where the category allows it (core refuses
 * report.forward_unavailable otherwise).
 */
export const NewReport = type({
  '+': 'reject',
  target: { '+': 'reject', kind: "'post' | 'comment' | 'actor'", id: Id },
  category: type.enumerated(...reportCategoryKeys),
  'details?': 'string <= 2000',
  'forward?': 'boolean',
});
export type NewReport = typeof NewReport.infer;

/** The report's case number, as the website's confirmation shows it. */
export const ReportFiled = type({ number: 'number.integer > 0' });
export type ReportFiled = typeof ReportFiled.infer;
