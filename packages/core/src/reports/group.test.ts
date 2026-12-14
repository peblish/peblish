import { beforeEach, expect, test } from 'vitest';
import { truncateAll } from '../testing/db.ts';
import { seedModerationWorld, seedPost } from '../testing/seed-az.ts';
import { localUser } from '../testing/seed.ts';
import { createReportAs } from './actions.ts';
import { readQueue, readReportGroup } from './read.ts';
import type { ReportTarget } from './types.ts';

beforeEach(truncateAll);

test('one group by its target, and a smaller page, as the queue shows them to this viewer', async () => {
  const { people, subjects, communities, instances } = await seedModerationWorld();
  const local: ReportTarget = { kind: 'post', id: subjects.local.normal.postId };
  const second = await seedPost(instances.local, communities.local.live, people.author, { title: 'Second' });
  const other: ReportTarget = { kind: 'post', id: second.id };
  for (const target of [local, other]) {
    const made = await createReportAs(localUser(people.user.id), { target, category: 'spam', forward: false, details: '' });
    if (!made.ok) throw new Error(made.reason);
  }
  const mod = { actorId: people.moderator.id, siteRole: 'user' } as const;
  const group = await readReportGroup(mod, { tab: 'open', group: { target: local, audience: 'moderators' } });
  expect(group.ok && [group.group.target, group.group.count]).toEqual([local, 1]);
  // Nothing under another audience or tab, and nothing for someone who moderates nothing.
  expect(await readReportGroup(mod, { tab: 'resolved', group: { target: local, audience: 'moderators' } })).toEqual({
    ok: false,
    reason: 'target.not_found',
  });
  expect(
    await readReportGroup({ actorId: people.user.id, siteRole: 'user' }, { tab: 'open', group: { target: local, audience: 'moderators' } }),
  ).toEqual({ ok: false, reason: 'mod.moderator_required' });
  const first = await readQueue(mod, { tab: 'open', sort: 'oldest', limit: 1 });
  expect(first.ok && [first.groups.length, first.next]).toEqual([1, '1']);
  const next = await readQueue(mod, { tab: 'open', sort: 'oldest', limit: 1, cursor: '1' });
  expect(next.ok && [next.groups.length, next.next]).toEqual([1, null]);
  // A position past what the database takes starts again rather than reaching the query.
  const beyond = await readQueue(mod, { tab: 'open', sort: 'oldest', limit: 1, cursor: '1'.repeat(30) });
  expect(beyond.ok && [beyond.groups.length, beyond.next]).toEqual([1, '1']);
});
