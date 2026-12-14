import { eq, inArray, sql } from 'drizzle-orm';
import { closePools } from '../db/pools.ts';
import { db } from '../db/read.ts';
import { localInstance } from '../db/local-instance.ts';
import { posts } from '../db/tables/content.ts';
import { writer } from '../db/write.ts';
import { PASSWORD, seedAccount } from './seed-a.ts';
import { seedPost } from './seed-az.ts';
import { seedReply } from './seed-d.ts';
import { seedActor, seedInstance } from './seed.ts';

// e2e/feeds/recent-posts.spec.ts's seed, on the lane database (DATABASE_URL from scripts/lane.sh), fresh names
// every run. Test code only.
//   node packages/core/src/testing/seed-recent.ts                      two people who can sign in, seven posts in a
//                                                                      local community, the first with a comment, and
//                                                                      two in remote communities with long handles;
//                                                                      prints them as JSON
//   node packages/core/src/testing/seed-recent.ts remove <id>          a moderator removes the post
//   node packages/core/src/testing/seed-recent.ts score <id> <score>   the post's score moves on
// Its own title prefix, so no other spec's seed takes its posts out of the feeds mid-run.

if (import.meta.main) {
  const [command, id, value] = process.argv.slice(2);
  try {
    if (command === 'remove' && id) await writer().update(posts).set({ removedAt: new Date() }).where(eq(posts.id, id));
    else if (command === 'score' && id && value)
      await writer()
        .update(posts)
        .set({ upvotes: Number(value), downvotes: 0 })
        .where(eq(posts.id, id));
    else if (command === undefined) {
      const suffix = Math.random().toString(36).slice(2, 8);
      // Earlier runs' posts leave the feeds.
      const earlier = await db()
        .select({ id: posts.id })
        .from(posts)
        .where(sql`${posts.title} ~ '^Recent [a-z0-9]{6} [0-9]$' and ${posts.removedAt} is null`);
      if (earlier.length > 0)
        await writer()
          .update(posts)
          .set({ removedAt: new Date() })
          .where(
            inArray(
              posts.id,
              earlier.map((post) => post.id),
            ),
          );
      const local = await localInstance(db());
      const instance = { ...local, domain: new URL(local.origin).host, local: true };
      const [first, second] = await Promise.all([seedAccount(`recenta_${suffix}`), seedAccount(`recentb_${suffix}`)]);
      const author = await seedActor(instance, 'Person', `recent_author_${suffix}`);
      const community = await seedActor(instance, 'Group', `recent_${suffix}`);
      const ids: string[] = [];
      for (let n = 1; n <= 7; n += 1) {
        const post = await seedPost(instance, community, author, {
          title: `Recent ${suffix} ${n}`,
          publishedAt: new Date(Date.now() - n * 1_000),
          upvotes: n * 10,
          commentCount: n,
        });
        ids.push(post.id);
      }
      // A comment on the newest post, for its own page.
      const comment = await seedReply(instance, { id: ids[0]! }, null, author);
      // Two remote posts for the tile's long handles: a name and a host that fit the tile each but not together, by
      // an author as long; and a host too long for the tile. No hyphen in the first host, so it has no break of its own.
      const blahaj = await seedInstance(`lemmy.blahaj${suffix}.zone`, false);
      const longer = await seedInstance(`a-host-name-much-too-long-for-the-tile-${suffix}.example`, false);
      const far = [
        await seedPost(
          blahaj,
          await seedActor(blahaj, 'Group', `onehundredninetysix_${suffix}`),
          await seedActor(blahaj, 'Person', `twohundredandthirteen_${suffix}`),
          { title: `Recent ${suffix} 8`, publishedAt: new Date(Date.now() - 8_000) },
        ),
        await seedPost(longer, await seedActor(longer, 'Group', `weather_${suffix}`), author, {
          title: `Recent ${suffix} 9`,
          publishedAt: new Date(Date.now() - 9_000),
        }),
      ];
      console.log(
        JSON.stringify({
          password: PASSWORD,
          people: [first.name, second.name],
          suffix,
          community: community.name,
          posts: ids,
          comment: comment.id,
          far: far.map((post) => post.id),
          handles: [`onehundredninetysix_${suffix}@${blahaj.domain}`, `weather_${suffix}@${longer.domain}`],
          author: `twohundredandthirteen_${suffix}@${blahaj.domain}`,
        }),
      );
    } else throw new Error('usage: node packages/core/src/testing/seed-recent.ts [remove <id> | score <id> <score>]');
  } finally {
    await closePools();
  }
}
