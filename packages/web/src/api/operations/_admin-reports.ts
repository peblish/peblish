import type { QueueGroup } from '@peblish/core/reports/read';
import type { ReportGroupKey } from '@peblish/core/reports/types';
import type { ReportGroup, ReportGroupParams } from '@peblish/schema/api/admin-reports';
import type { ActorRef } from '@peblish/schema/views';
import { communityRef, personRef } from './_admin-refs.ts';

/** The group the path names: every report of one target for one audience. */
export const groupKey = (params: typeof ReportGroupParams.infer): ReportGroupKey => ({
  target: { kind: params.kind, id: params.id },
  audience: params.audience,
});

/** One queue group as the API answers it, filed under `community` (null: the admins' own). */
export function reportGroup(group: QueueGroup, community: ActorRef | null, host: string): typeof ReportGroup.infer {
  const person = (actor: ActorRef) => personRef(actor, host);
  const { subject } = group;
  return {
    audience: group.audience,
    target: group.target,
    community: community && communityRef(community, host),
    subject:
      subject.kind === 'actor'
        ? { kind: 'actor', id: subject.id, person: person(subject.person) }
        : subject.kind === 'gone'
          ? { kind: 'gone', id: subject.id }
          : {
              kind: subject.kind,
              id: subject.id,
              postId: subject.postId,
              quote: subject.quote,
              withheld: subject.withheld,
              removed: subject.removed,
              deleted: subject.deleted,
              author: person(subject.author),
              community: communityRef(subject.community, host),
            },
    categories: group.categories,
    count: group.count,
    oldestAt: group.oldestAt,
    newestAt: group.newestAt,
    escalatedBy: group.escalatedBy && person(group.escalatedBy),
    reports: group.reports.map((report) => ({
      id: report.id,
      number: report.number,
      category: report.category,
      details: report.details,
      createdAt: report.createdAt,
      reporter: report.reporter && person(report.reporter),
      remote: report.remote,
    })),
    closed: group.closed && {
      by: group.closed.by && person(group.closed.by),
      at: group.closed.at,
      resolution: group.closed.resolution,
      note: group.closed.note,
    },
  };
}
