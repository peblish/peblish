import { eq } from 'drizzle-orm';
import { closePools } from '../db/pools.ts';
import { db } from '../db/read.ts';
import { localInstance } from '../db/local-instance.ts';
import { actors } from '../db/tables/actors.ts';
import { writer } from '../db/write.ts';
import { throttles } from '../identity/tables.ts';
import { PASSWORD, seedAccount } from './seed-a.ts';
import { seedModerator, seedPost } from './seed-az.ts';
import { seedReply } from './seed-d.ts';
import { seedActor, seedInstance } from './seed.ts';

// The hover cards' seeds for e2e/feeds/name-cards.spec.ts (`node packages/core/src/testing/seed-cards.ts e2e`):
// invented night-train and rock-pool people and communities, local and remote, with posts in the All
// feed and comments under the first post. `thread <count>` adds a post with that many comments, for
// measuring a long thread. Every run uses fresh names, so the lane database can keep earlier runs.
// Test code only.

const hour = 3_600_000;
/**
 * The posts and comments are seconds old, so a newest-first feed lists them on its first page above what
 * other runs and other specs seeded in the minutes before, in the order the specs expect.
 */
const second = 1000;

async function world(suffix: string) {
  const origin = (await localInstance(db())).origin;
  const local = { ...(await localInstance(db())), domain: new URL(origin).host, local: true };
  await writer().delete(throttles);
  const name = (base: string) => (suffix ? `${base}_${suffix}` : base);

  const [viewer, moderator, juniper, wren] = await Promise.all(
    ['viewer', 'moderator', 'juniper', 'wren'].map((base) => seedAccount(name(base))),
  );
  const set = (actorId: string, fields: { displayName: string; summaryMd: string }) =>
    writer().update(actors).set(fields).where(eq(actors.id, actorId));
  await set(juniper!.actorId, {
    displayName: 'Juniper Vale',
    summaryMd:
      'Rides night trains and writes about them badly. Mostly here for timetable trivia, cheap couchettes and photos of empty platforms.',
  });
  await set(wren!.actorId, {
    displayName: 'Wren Halloway',
    summaryMd: 'New to sleeper trains. Asking the questions everyone else is too polite to ask, mostly about luggage.',
  });

  const [ferryman, lowlight, platform9] = await Promise.all(
    ['ferryman', 'lowlight', 'platform9'].map((base) => seedActor(local, 'Person', name(base))),
  );
  const nighttrains = await seedActor(local, 'Group', name('nighttrains'), {
    displayName: 'Night Trains',
    summaryMd:
      'Sleeper routes, overnight timetables and the small joys of waking up somewhere new. Trip reports welcome; booking questions go in the weekly thread. Photos of empty platforms at 3am are always on topic.',
    publishedAt: new Date('2024-03-12T10:00:00Z'),
  });
  for (const person of [{ id: juniper!.actorId }, ferryman!, lowlight!, platform9!, { id: moderator!.actorId }]) {
    await seedModerator(nighttrains, person);
  }

  const shore = await seedInstance(suffix ? `shore-${suffix}.example` : 'shore.example', false);
  const quay = await seedInstance(suffix ? `quay-${suffix}.example` : 'quay.example', false);
  const tidepools = await seedActor(shore, 'Group', 'tidepools', {
    displayName: 'Tide Pools',
    summaryHtml:
      '<p>Rock pools, low tides and the small things living in them. Post a photo, say where and when, and someone will help name it.</p>',
    fetchedAt: new Date(Date.now() - 2 * hour),
    publishedAt: new Date('2023-06-02T10:00:00Z'),
  });
  const [limpet, kelp] = await Promise.all(['limpet', 'kelp'].map((base) => seedActor(shore, 'Person', base)));
  for (const person of [limpet!, kelp!])
    await seedModerator(tidepools, person, { source: 'remote', verifiedAt: new Date(), expiresAt: new Date(Date.now() + 10 * hour) });
  const pell = await seedActor(quay, 'Person', 'pell', {
    displayName: 'Pell Arden',
    summaryHtml: '<p>Harbour pilot and weekend sketcher. I post drawings of boats and ask too many questions about knots.</p>',
    fetchedAt: new Date(Date.now() - 5 * hour),
    publishedAt: new Date('2022-09-19T10:00:00Z'),
  });

  const post = (community: { id: string }, author: { id: string }, title: string, body: string, ago: number, remote = false) =>
    seedPost(remote ? shore : local, community, author, {
      title,
      bodyMd: body,
      contentHtml: `<p>${body}</p>`,
      publishedAt: new Date(Date.now() - ago),
      ...(remote && { local: false }),
    });
  const vienna = await post(
    nighttrains,
    { id: juniper!.actorId },
    'The overnight from Vienna now stops at a station nobody can pronounce',
    'Two minutes at 4:12 in the morning, no announcement, and the platform lights were off. Has anyone else had this on the new timetable?',
    3 * second,
  );
  const pool = await post(
    tidepools,
    pell,
    'Found this in a pool at low tide. What is it?',
    'About the size of a thumb, soft, and it moved away from my shadow. North-facing rocks, about an hour after low water.',
    5 * second,
    true,
  );
  const couchette = await post(
    nighttrains,
    { id: wren!.actorId },
    'Sketches from a couchette: six bunks, one window',
    'Drawn between midnight and the border, mostly by the light of the corridor.',
    9 * second,
  );
  // Flagged posts for the Atom feed spec, older than the rest so no feed's first rows change: one
  // flagged itself, one in a flagged community. A signed-out reader, and so every feed, never lists them.
  const flagged = await seedPost(
    local,
    nighttrains,
    { id: juniper!.actorId },
    {
      title: 'Flagged: the couchette photos nobody asked for',
      sensitive: true,
      publishedAt: new Date(Date.now() - 20 * second),
    },
  );
  const latenight = await seedActor(local, 'Group', name('latenight'), { displayName: 'Late Night', sensitive: true });
  const flaggedCommunity = await seedPost(
    local,
    latenight,
    { id: juniper!.actorId },
    {
      title: 'A post in a flagged community',
      publishedAt: new Date(Date.now() - 25 * second),
    },
  );
  const said = (text: string) => ({ bodyMd: text, contentHtml: `<p>${text}</p>` });
  const depot = await seedReply(
    local,
    vienna,
    null,
    { id: juniper!.actorId },
    {
      ...said('It is the stop for the depot. They added it so the crew can change, which is why nobody announces it.'),
      publishedAt: new Date(Date.now() - 2 * second),
    },
  );
  const lamp = await seedReply(quay, vienna, depot, pell, {
    ...said('That explains the lights. I drew that platform once and it was the same: one lamp, one bench.'),
    publishedAt: new Date(Date.now() - second),
  });

  return {
    password: PASSWORD,
    suffix,
    people: { viewer: viewer!.name, moderator: moderator!.name, juniper: juniper!.name, wren: wren!.name, pell: `pell@${quay.domain}` },
    communities: { nighttrains: nighttrains.name, tidepools: `tidepools@${shore.domain}`, latenight: latenight.name },
    posts: { vienna: vienna.id, pool: pool.id, couchette: couchette.id, flagged: flagged.id, flaggedCommunity: flaggedCommunity.id },
    comments: { depot: depot.id, lamp: lamp.id },
  };
}

/**
 * A post in a fresh community with a thread of 200 comments that one page draws whole: 25 top-level
 * comments (a page's worth), each with five replies, the first two of which have a reply of their own.
 * For measuring what a long thread's names cost.
 */
async function thread() {
  const suffix = Math.random().toString(36).slice(2, 8);
  const origin = (await localInstance(db())).origin;
  const local = { ...(await localInstance(db())), domain: new URL(origin).host, local: true };
  const community = await seedActor(local, 'Group', `longthread_${suffix}`, { displayName: 'Long thread' });
  const people = await Promise.all(Array.from({ length: 12 }, (_, index) => seedActor(local, 'Person', `talker${index}_${suffix}`)));
  const post = await seedPost(local, community, people[0]!, {
    title: `A long thread ${suffix}`,
    bodyMd: 'Many replies.',
    contentHtml: '<p>Many replies.</p>',
  });
  let made = 0;
  const say = (parent: Awaited<ReturnType<typeof seedReply>> | null) => {
    made += 1;
    const body = `Reply number ${made}, with a sentence or two so the row has some text to lay out.`;
    return seedReply(local, post, parent, people[made % people.length]!, {
      bodyMd: body,
      contentHtml: `<p>${body}</p>`,
      publishedAt: new Date(Date.now() - (300 - made) * 60_000),
    });
  };
  for (let top = 0; top < 25; top++) {
    const parent = await say(null);
    for (let reply = 0; reply < 5; reply++) {
      const child = await say(parent);
      if (reply < 2) await say(child);
    }
  }
  return { post: post.id, comments: made };
}

if (import.meta.main) {
  try {
    const [command] = process.argv.slice(2);
    if (command === 'e2e') console.log(JSON.stringify(await world(Math.random().toString(36).slice(2, 8))));
    else if (command === 'shots') console.log(JSON.stringify(await world('')));
    else if (command === 'thread') console.log(JSON.stringify(await thread()));
    else throw new Error('usage: node packages/core/src/testing/seed-cards.ts e2e | shots | thread');
  } finally {
    await closePools();
  }
}
