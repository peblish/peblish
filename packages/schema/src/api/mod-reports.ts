import { type } from 'arktype';
import { noteMax } from './mod.ts';
import { CommunityRef, PersonRef } from './refs.ts';
import { Id, listQuery, Page, Timestamp } from './wire.ts';

// The report queue as a moderator sees it (/api/v1/mod/reports). A group is every open report
// on one post, comment or person for one audience; a moderator acts on the moderators' groups.

/** The queue's tabs a moderator has (the admins' own tab is not theirs). */
export const ReportTab = type("'open' | 'escalated' | 'resolved' | 'dismissed'");
export const ReportSort = type("'oldest' | 'newest' | 'most'");
export const ReportTargetKind = type("'post' | 'comment' | 'actor'");

export const ReportsQuery = type({
  '+': 'reject',
  ...listQuery,
  /** Open when absent. */
  'tab?': ReportTab,
  /** Oldest first when absent (newest on Resolved and Dismissed). */
  'sort?': ReportSort,
  /** Only this community's groups; one the caller does not moderate holds none. */
  'communityId?': Id,
});

export const ReportParams = type({ '+': 'reject', kind: ReportTargetKind, id: Id });
export const ReportQuery = type({
  '+': 'reject',
  'tab?': ReportTab,
  /** The moderators' group when absent; `admins` for one the caller escalated. */
  'audience?': "'moderators' | 'admins'",
});

const Report = type({
  id: Id,
  /** The case number. */
  number: 'number.integer',
  /** A report category key, such as `spam` or `hate`. */
  category: 'string',
  details: 'string | null',
  createdAt: Timestamp,
  reporter: PersonRef.or('null'),
  /** Sent by another server. */
  remote: 'boolean',
});

const Subject = type({
  kind: "'post' | 'comment'",
  id: Id,
  /** The post it is on (the post itself for a post). */
  postId: Id,
  /** Plain text, at most 120 characters; null when withheld. */
  quote: 'string | null',
  withheld: "'admins' | 'sensitive' | 'removed' | 'deleted' | null",
  removed: 'boolean',
  deleted: 'boolean',
  author: PersonRef,
  community: CommunityRef,
})
  .or({ kind: "'actor'", id: Id, person: PersonRef })
  .or({ kind: "'gone'", id: Id });

export const ReportGroup = type({
  target: { kind: ReportTargetKind, id: Id },
  audience: "'moderators' | 'admins'",
  subject: Subject,
  categories: 'string[]',
  /** Reports in the group; `reports` holds the newest 20. */
  count: 'number.integer',
  oldestAt: Timestamp,
  newestAt: Timestamp,
  reports: Report.array(),
  escalatedBy: PersonRef.or('null'),
  /** How the group was closed, on Resolved and Dismissed. */
  closed: type({
    by: PersonRef.or('null'),
    at: Timestamp.or('null'),
    resolution: 'string | null',
    note: 'string | null',
    modlogId: Id.or('null'),
  }).or('null'),
});
export const ReportPage = Page(ReportGroup);

export const ResolveBody = type({ '+': 'reject', 'note?': `string <= ${noteMax}` });
/** A removal from a report: the community rule (1 to 7) it broke and why, which become its statement of reasons. */
export const RemoveReportedBody = type({ '+': 'reject', rule: '1 <= number.integer <= 7', explanation: `0 < string <= ${noteMax}` });
/** How many reports the action closed or moved. */
export const ReportsDone = type({ count: 'number.integer' });
