import { type } from 'arktype';
import { CommunityRef, PersonRef } from './refs.ts';
import { Id, Page, Timestamp } from './wire.ts';

// /api/v1/admin/reports: the site-wide report queue and the actions on one group of reports
// (every report of one target for one audience), as the admin Reports tab offers them.

export const ReportAudience = type("'moderators' | 'admins'");
export const ReportTargetKind = type("'post' | 'comment' | 'actor'");

/** The admin Reports tab's own tabs. */
export const ReportTab = type("'open' | 'escalated' | 'admins' | 'resolved' | 'dismissed'");

export const ReportQueueQuery = type({
  '+': 'reject',
  'tab?': ReportTab,
  'sort?': "'oldest' | 'newest' | 'most'",
  /** A community's id or handle. */
  'community?': '0 < string <= 300',
  'cursor?': '0 < string <= 512',
});

/** One group of reports: its audience, and the kind and id of what was reported. */
export const ReportGroupParams = type({ '+': 'reject', audience: ReportAudience, kind: ReportTargetKind, id: Id });

/** The tab one group is read under: open when absent. */
export const ReportGroupQuery = type({ '+': 'reject', 'tab?': ReportTab });

export const ReportEntry = type({
  id: Id,
  number: 'number.integer',
  category: 'string',
  details: 'string | null',
  createdAt: Timestamp,
  reporter: PersonRef.or('null'),
  /** Sent by another server. */
  remote: 'boolean',
});

const ContentSubject = type({
  kind: "'post' | 'comment'",
  id: Id,
  postId: Id,
  /** Plain text, cut short; null when withheld. */
  quote: 'string | null',
  withheld: "'admins' | 'sensitive' | 'removed' | 'deleted' | null",
  removed: 'boolean',
  deleted: 'boolean',
  author: PersonRef,
  community: CommunityRef,
});

export const ReportSubject = ContentSubject.or({ kind: "'actor'", id: Id, person: PersonRef }).or({
  /** The reported row is gone. */
  kind: "'gone'",
  id: Id,
});

export const ReportGroup = type({
  audience: ReportAudience,
  target: { kind: ReportTargetKind, id: Id },
  /** The community the group is filed under; null for the admins' own reports. */
  community: CommunityRef.or('null'),
  subject: ReportSubject,
  categories: 'string[]',
  count: 'number.integer >= 0',
  oldestAt: Timestamp,
  newestAt: Timestamp,
  escalatedBy: PersonRef.or('null'),
  /** The newest reports; `count` is how many there are in all. */
  reports: ReportEntry.array(),
  /** Who closed the group and how; set under the resolved and dismissed tabs. */
  closed: type({ by: PersonRef.or('null'), at: Timestamp.or('null'), resolution: 'string | null', note: 'string | null' }).or('null'),
});

export const ReportQueue = Page(ReportGroup);

export const ResolveReportsBody = type({ '+': 'reject', resolution: "'resolved' | 'dismissed'", 'note?': 'string <= 2000' });

/** Escalate to the admins, or send an escalated group back to its moderators. */
export const RouteReportsBody = type({ '+': 'reject', to: ReportAudience });

/** Remove the reported post or comment: the community rule it broke and why, as the statement of reasons. */
export const RemoveReportedBody = type({ '+': 'reject', rule: '1 <= number.integer <= 7', explanation: type(/\S/).and('string <= 2000') });

/** How many reports the action closed or moved. */
export const ReportActionResult = type({ count: 'number.integer >= 0' });
