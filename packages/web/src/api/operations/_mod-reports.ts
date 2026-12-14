import type { QueueGroup } from '@peblish/core/reports/read';
import type { ReportGroup } from '@peblish/schema/api/mod-reports';
import type { ApiCaller } from '../operation.ts';
import { refMaker } from './_mod.ts';

/** Who reads the queue: the caller as core's queue takes them (a mod:* caller is never an admin here). */
export const reportViewer = (caller: ApiCaller) => ({ actorId: caller.principal.actorId, siteRole: caller.principal.siteRole });

/** A queue group in the API's shape. */
export function reportGroupOf(group: QueueGroup, refs: Awaited<ReturnType<typeof refMaker>>): typeof ReportGroup.infer {
  const { subject } = group;
  return {
    target: group.target,
    audience: group.audience,
    subject:
      subject.kind === 'post' || subject.kind === 'comment'
        ? {
            kind: subject.kind,
            id: subject.id,
            postId: subject.postId,
            quote: subject.quote,
            withheld: subject.withheld,
            removed: subject.removed,
            deleted: subject.deleted,
            author: refs.person(subject.author),
            community: refs.community(subject.community),
          }
        : subject.kind === 'actor'
          ? { kind: 'actor', id: subject.id, person: refs.person(subject.person) }
          : { kind: 'gone', id: subject.id },
    categories: group.categories,
    count: group.count,
    oldestAt: group.oldestAt,
    newestAt: group.newestAt,
    reports: group.reports.map((report) => ({
      id: report.id,
      number: report.number,
      category: report.category,
      details: report.details,
      createdAt: report.createdAt,
      reporter: report.reporter && refs.person(report.reporter),
      remote: report.remote,
    })),
    escalatedBy: group.escalatedBy && refs.person(group.escalatedBy),
    closed: group.closed && { ...group.closed, by: group.closed.by && refs.person(group.closed.by) },
  };
}
