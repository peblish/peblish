import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { MEMBER_COMMUNITY_CAP, MEMBER_CREATE_RATE } from '../communities/member-create.ts';
import { closePools } from '../db/pools.ts';
import { db } from '../db/read.ts';
import { localInstance } from '../db/local-instance.ts';
import { actors } from '../db/tables/actors.ts';
import { communityModerators, modlog } from '../db/tables/moderation.ts';
import { writer } from '../db/write.ts';
import { throttles } from '../identity/tables.ts';
import { PASSWORD, seedAccount, seedSetting, seedTwoFactor } from './seed-a.ts';
import { seedActor } from './seed.ts';

// Seeds for e2e/communities/member-create.serial.spec.ts (`node packages/core/src/testing/seed-member-create.ts
// e2e`, then `... setting on|off` and `... two-factor <name> <secret>`): members who may or may not create
// communities. Test code only.

/**
 * - `maker` (two-factor on), `plain` (two-factor off), `early` (two-factor off until the spec
 *   turns it on with `two-factor`, after signing in), `capped` (two-factor on, who already
 *   created MEMBER_COMMUNITY_CAP live communities, long enough ago to be outside the rate window)
 *   and `rated` (two-factor on, who created MEMBER_CREATE_RATE.max communities an hour ago);
 * - each two-factor member has a secret of their own, so their sign-ins do not share TOTP steps.
 * Every run uses fresh names, so the lane database can keep earlier runs.
 */
async function e2e() {
  const suffix = Math.random().toString(36).slice(2, 8);
  const instance = await localInstance(db());
  const local = { id: instance.id, domain: new URL(instance.origin).host, local: true };
  await writer().delete(throttles);
  const [maker, plain, early, capped, rated] = await Promise.all(
    ['maker', 'plain', 'early', 'capped', 'rated'].map((role) => seedAccount(`mc${role}_${suffix}`)),
  );
  const secret = async (person: typeof maker, role: string) =>
    (await seedTwoFactor(person!.userId, `member-create-${role}-${suffix}-secret`)).secret;
  const secrets = { maker: await secret(maker, 'maker'), capped: await secret(capped, 'capped'), rated: await secret(rated, 'rated') };

  /** `count` communities `person` created at `at`: the Group, its owner and the modlog row createCommunity writes, which the cap and the rate count. */
  const created = async (person: typeof maker, role: string, count: number, at: Date) => {
    const [actor] = await db().select({ apId: actors.apId }).from(actors).where(eq(actors.id, person!.actorId));
    for (let index = 0; index < count; index++) {
      const community = await seedActor(local, 'Group', `mc${role}${index}_${suffix}`);
      await writer()
        .insert(communityModerators)
        .values({ communityId: community.id, moderatorId: person!.actorId, role: 'owner', source: 'local', verifiedAt: at });
      await writer()
        .insert(modlog)
        .values({
          id: uuidv7(),
          action: 'community.create',
          actorId: person!.actorId,
          actorApId: actor!.apId,
          communityId: community.id,
          communityApId: community.apId,
          authority: { kind: 'local-role', actorId: person!.actorId, role: 'user', communityId: null },
          createdAt: at,
        });
    }
  };
  await created(capped, 'cap', MEMBER_COMMUNITY_CAP, new Date(Date.now() - (MEMBER_CREATE_RATE.hours + 24) * 3_600_000));
  await created(rated, 'rate', MEMBER_CREATE_RATE.max, new Date(Date.now() - 3_600_000));
  return {
    password: PASSWORD,
    suffix,
    people: {
      maker: { name: maker!.name, totpSecret: secrets.maker },
      plain: { name: plain!.name },
      early: { name: early!.name, totpSecret: `member-create-early-${suffix}-secret` },
      capped: { name: capped!.name, totpSecret: secrets.capped },
      rated: { name: rated!.name, totpSecret: secrets.rated },
    },
  };
}

/** Turns two-factor on for the account named `name`, with `secret`, leaving its sessions as they are. */
async function twoFactor(name: string, secret: string) {
  const [actor] = await db().select({ userId: actors.userId }).from(actors).where(eq(actors.name, name));
  if (!actor?.userId) throw new Error(`no account named ${name}`);
  await seedTwoFactor(actor.userId, secret);
}

if (import.meta.main) {
  try {
    const [command, state, secret] = process.argv.slice(2);
    if (command === 'e2e') console.log(JSON.stringify(await e2e()));
    else if (command === 'setting' && (state === 'on' || state === 'off')) await seedSetting('communities.member_create', state === 'on');
    else if (command === 'two-factor' && state && secret) await twoFactor(state, secret);
    else throw new Error('usage: node packages/core/src/testing/seed-member-create.ts e2e | setting on|off | two-factor <name> <secret>');
  } finally {
    await closePools();
  }
}
