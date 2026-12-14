import type { Uuid } from '@peblish/schema/ids';
import { beforeEach, expect, test } from 'vitest';
import { blocksPage, instanceBlocksPage } from '../blocks/actions.ts';
import { followsPage } from '../follows/read.ts';
import { truncateAll } from '../testing/db.ts';
import { seedModerator } from '../testing/seed-az.ts';
import { seedFollow } from '../testing/seed-c1.ts';
import { seedBlock } from '../testing/seed-e1.ts';
import { person, seedPerson } from '../testing/seed-f.ts';
import { seedActor, seedInstance } from '../testing/seed.ts';
import { moderatingPage, readOwnAccount } from './own.ts';

// The account's own readers (the API's /account): its summary, and each list walked a page at a
// time, where a page's last position is where the next one starts.

beforeEach(truncateAll);

/** Every row of a list, one at a time. */
type Position = { at: string; id: Uuid };
async function walk<Row extends { position: Position }>(page: (after: Position | null) => Promise<Row[]>) {
  const seen: Row[] = [];
  let after: Position | null = null;
  for (;;) {
    const rows = await page(after);
    const [first, extra] = rows;
    if (first) seen.push(first);
    if (!extra || !first) return seen;
    after = first.position;
  }
}

test('the summary is the account itself, its profile text and two yes-or-no facts', async () => {
  const local = await seedInstance('feddit.test');
  const alice = await seedPerson(local, 'alice', { emailVerified: false });
  expect(await readOwnAccount(person(alice.id))).toMatchObject({
    ok: true,
    actor: { id: alice.id, handle: 'alice' },
    emailVerified: false,
    ageDeclared: false,
  });
  expect(await readOwnAccount({ kind: 'anonymous' })).toEqual({ ok: false, reason: 'auth.required' });
});

test('follows, moderated communities and blocks page newest first, each row once', async () => {
  const local = await seedInstance('feddit.test');
  const lemmy = await seedInstance('lemmy.test', false);
  const other = await seedInstance('kbin.test', false);
  const alice = await seedPerson(local, 'alice');
  const tea = await seedActor(local, 'Group', 'tea');
  const maps = await seedActor(local, 'Group', 'maps');
  const tech = await seedActor(lemmy, 'Group', 'tech');
  for (const community of [tea, maps, tech]) await seedFollow(alice, community);
  await seedModerator(tea, alice, { role: 'owner' });
  await seedModerator(maps, alice);
  const bob = await seedActor(local, 'Person', 'bob');
  const oak = await seedActor(lemmy, 'Person', 'oak');
  for (const target of [bob, oak]) await seedBlock(alice, target);
  for (const instance of [lemmy, other]) await seedBlock(alice, { instance });

  const follows = await walk((after) => followsPage(alice.id, { after, limit: 1 }));
  // Blocking lemmy.test hides its community from the list, as from the sidebar.
  expect(follows.map((row) => row.community.handle)).toEqual(['maps', 'tea']);
  const moderating = await walk(async (after) => {
    const page = await moderatingPage(person(alice.id), { after, limit: 1 });
    return page.ok ? page.rows : [];
  });
  expect(moderating.map((row) => [row.community.name, row.role])).toEqual([
    ['maps', 'moderator'],
    ['tea', 'owner'],
  ]);
  const people = await walk((after) => blocksPage(alice.id, 'person', { after, limit: 1 }));
  expect(people.map((row) => row.actor.handle)).toEqual(['oak@lemmy.test', 'bob']);
  const instances = await walk((after) => instanceBlocksPage(alice.id, { after, limit: 1 }));
  expect(instances.map((row) => row.domain)).toEqual(['kbin.test', 'lemmy.test']);
});
