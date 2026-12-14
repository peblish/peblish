import { type } from 'arktype';
import { eq } from 'drizzle-orm';
import { openGroup } from '../authz/actions/reports.ts';
import { actors } from '../db/tables/actors.ts';
import { comments, posts } from '../db/tables/content.ts';
import { reports } from '../db/tables/moderation.ts';
import type { WriteTx } from '../db/write.ts';
import { writeModlog } from '../modlog/write.ts';
import { Uuid } from '@peblish/schema/ids';
import { defineMutation } from '../tx/mutation.ts';
import { Refused } from '../tx/refused.ts';
import { storable } from '../storable.ts';
import { detailsLimit } from './create.ts';
import type { ReportTarget } from './types.ts';

export const ResolveInput = type({
  resolution: "'resolved' | 'dismissed' | 'removed'",
  'note?': 'string | null',
  /** The modlog row of the removal, for the resolution `removed`. */
  'modlogId?': Uuid.or('null'),
});
export type ResolveInput = typeof ResolveInput.infer;

/** The ap_id of what a report is about, for its modlog row. */
async function apIdOf(q: WriteTx, target: ReportTarget): Promise<string> {
  const table = target.kind === 'post' ? posts : target.kind === 'comment' ? comments : actors;
  const [row] = await q.select({ apId: table.apId }).from(table).where(eq(table.id, target.id));
  if (!row) throw new Error(`report target ${target.kind} ${target.id} vanished`);
  return row.apId;
}

/**
 * Closes every open report of a group in one statement: who, when, how and the note stay on
 * the rows. One private modlog row (report.resolve) records who handled the group and how; a
 * removal also has its own row, which the reports and the event point at. The row names the
 * target by ap_id only, so it is not one of the rows "about" the reported person that they read
 * (modlog/filters.ts), and names the community only for a moderators' group, so moderators never
 * see that an admins' report existed. The note stays on the reports, not in the row. The update
 * matches only rows still open, so two people resolving the same group cannot both succeed.
 * The recheck reads the acting person, the community row (FOR NO KEY UPDATE) and the moderator
 * row (FOR SHARE) inside the transaction, never from the moderator cache, so a demotion or a
 * site ban that landed after authorize() refuses the write, and one in flight waits for it.
 */
export const resolveReports = defineMutation({
  action: 'report.resolve',
  emits: ['report.resolved'],
  recheck: true,
  async run(t, grant, raw: ResolveInput) {
    const input = ResolveInput.assert(raw);
    const { target, audience } = grant.subject;
    const note = input.note?.trim() || null;
    // A note the database cannot store (a NUL, storable.ts) is refused like one too long.
    if (note !== null && (note.length > detailsLimit || !storable.allows(note)))
      throw new Refused('report.resolve', 'report.reason_required');
    if (input.resolution === 'removed' && target.kind === 'actor') throw new Refused('report.resolve', 'report.not_content');
    const rows = await t.db
      .update(reports)
      .set({
        status: input.resolution === 'dismissed' ? 'dismissed' : 'resolved',
        resolution: input.resolution,
        resolvedBy: grant.actorId,
        resolvedAt: new Date(),
        resolutionNote: note,
        modlogId: input.modlogId ?? null,
      })
      .where(openGroup(target, audience))
      .returning({ id: reports.id, number: reports.number, reporterId: reports.reporterId, communityId: reports.communityId });
    if (rows.length === 0) throw new Refused('report.resolve', 'report.not_open');
    const communityId = audience === 'moderators' ? rows[0]!.communityId : null;
    const [community] = communityId
      ? await t.db.select({ id: actors.id, apId: actors.apId }).from(actors).where(eq(actors.id, communityId))
      : [];
    await writeModlog(t.db, grant, {
      community: community ?? null,
      target: { apId: await apIdOf(t.db, target) },
      reason: null,
      details: { public: false, resolution: input.resolution },
    });
    await t.emit({
      type: 'report.resolved',
      v: 1,
      target,
      communityId: rows[0]!.communityId,
      audience,
      resolution: input.resolution,
      resolvedBy: grant.actorId,
      modlogId: input.modlogId ?? null,
      reports: rows.map(({ id, number, reporterId }) => ({ id, number, reporterId })),
    });
    return { count: rows.length };
  },
});
