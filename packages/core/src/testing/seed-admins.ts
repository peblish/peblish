import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { closePools } from '../db/pools.ts';
import { authUser } from '../db/tables/auth.ts';
import { writer } from '../db/write.ts';

// The Admins tab's seeds (e2e/admin/admins*.spec.ts). Test code only.

/**
 * An admin with two-factor (its own, so specs running at once never share a sign-in: a code
 * counts once), a second admin to remove, a member with two-factor on to make an admin, and one
 * with it off. Fresh names on every run, so the lane database can keep earlier ones.
 */
async function e2e() {
  const { seedAccount, seedTwoFactor, PASSWORD } = await import('./seed-a.ts');
  const suffix = Math.random().toString(36).slice(2, 8);
  const [admin, other, maple, marten] = await Promise.all([
    seedAccount(`rosa_${suffix}`, { role: 'admin' }),
    seedAccount(`juniper_${suffix}`, { role: 'admin' }),
    seedAccount(`maple_${suffix}`),
    seedAccount(`marten_${suffix}`),
  ]);
  if (!admin || !other || !maple || !marten) throw new Error('accounts');
  const secrets = {
    admin: 'peblish-e2e-admins-totp-secret-01',
    other: 'peblish-e2e-admins-totp-secret-02',
    maple: 'peblish-e2e-admins-totp-secret-03',
  };
  await seedTwoFactor(admin.userId, secrets.admin);
  await seedTwoFactor(other.userId, secrets.other);
  await seedTwoFactor(maple.userId, secrets.maple);
  const person = (account: { name: string; actorId: string }, totpSecret?: string) => ({
    name: account.name,
    actorId: account.actorId,
    ...(totpSecret && { totpSecret }),
  });
  return {
    password: PASSWORD,
    admin: person(admin, secrets.admin),
    other: person(other, secrets.other),
    maple: person(maple, secrets.maple),
    marten: person(marten),
  };
}

/**
 * Where `solo` records the admins it made members, before it does, so a run stopped before its
 * `restore` is mended by the next run's `tidy` (e2e/global-setup.ts). Under e2e/artifacts, which git ignores.
 */
const demotedFile = join(import.meta.dirname, '../../../../e2e/artifacts/admins-demoted.json');

/** The account ids a `solo` recorded and has not restored yet. */
function pendingDemoted(): string[] {
  try {
    return JSON.parse(readFileSync(demotedFile, 'utf8')) as string[];
  } catch {
    return [];
  }
}

/**
 * Makes every admin but `name` and `idle` a member, for a spec that needs the last usable admin, and turns
 * `idle`'s two-factor off, so it stays an admin who cannot use the admin pages. `restore` gives the role back.
 */
async function solo(name: string, idle?: string) {
  const { db } = await import('../db/read.ts');
  const { actors } = await import('../db/tables/actors.ts');
  const userOf = async (who: string) => {
    const [row] = await db().select({ userId: actors.userId }).from(actors).where(eq(actors.name, who));
    if (!row?.userId) throw new Error(`no account ${who}`);
    return row.userId;
  };
  const keep = [await userOf(name), ...(idle ? [await userOf(idle)] : [])];
  const others = await db()
    .select({ id: authUser.id })
    .from(authUser)
    .where(and(eq(authUser.role, 'admin'), notInArray(authUser.id, keep)));
  const ids = [...new Set([...pendingDemoted(), ...others.map((row) => row.id)])];
  mkdirSync(dirname(demotedFile), { recursive: true });
  writeFileSync(demotedFile, JSON.stringify(ids));
  if (ids.length > 0) await writer().update(authUser).set({ role: 'user' }).where(inArray(authUser.id, ids));
  if (idle) await writer().update(authUser).set({ twoFactorEnabled: false }).where(eq(authUser.id, keep[1]!));
  return ids.length;
}

/** Makes the admins a `solo` made members admins again, and forgets them. */
async function restore() {
  const ids = pendingDemoted();
  if (ids.length > 0) await writer().update(authUser).set({ role: 'admin' }).where(inArray(authUser.id, ids));
  rmSync(demotedFile, { force: true });
  return ids.length;
}

/** Makes the named accounts members again: a spec's own admins, once it is done with them, so they do not pile up. */
async function retire(names: string[]) {
  const { actors } = await import('../db/tables/actors.ts');
  const rows = await writer()
    .update(authUser)
    .set({ role: 'user' })
    .where(
      and(
        eq(authUser.role, 'admin'),
        inArray(authUser.id, sql`(select ${actors.userId} from ${actors} where ${inArray(actors.name, names)})`),
      ),
    )
    .returning({ id: authUser.id });
  return rows.length;
}

/**
 * The start of every e2e run (e2e/global-setup.ts): gives back what a stopped `solo` took, and retires the
 * admins earlier runs of the Admins specs left (this seed's names), whether or not they cleaned up.
 */
async function tidy() {
  const restored = await restore();
  const { actors } = await import('../db/tables/actors.ts');
  const leftovers = await writer()
    .update(authUser)
    .set({ role: 'user' })
    .where(
      and(
        eq(authUser.role, 'admin'),
        inArray(
          authUser.id,
          sql`(select ${actors.userId} from ${actors} where ${actors.local} and ${actors.name} ~ '^(rosa|juniper|maple)_[a-z0-9]{1,8}$')`,
        ),
      ),
    )
    .returning({ id: authUser.id });
  return { restored, retired: leftovers.length };
}

if (import.meta.main) {
  try {
    const [command, arg, extra] = process.argv.slice(2);
    if (command === 'e2e') console.log(JSON.stringify(await e2e()));
    else if (command === 'solo' && arg) console.log(JSON.stringify(await solo(arg, extra)));
    else if (command === 'restore') console.log(JSON.stringify(await restore()));
    else if (command === 'retire') console.log(JSON.stringify(await retire(process.argv.slice(3))));
    else if (command === 'tidy') console.log(JSON.stringify(await tidy()));
    else if (command === 'drain') {
      // The e2e server runs no outbox worker: write the notices the changes so far call for.
      const { drainNotices } = await import('./seed-e2.ts');
      await drainNotices();
      console.log('true');
    } else
      throw new Error(
        'usage: node packages/core/src/testing/seed-admins.ts e2e | solo <name> [idle admin] | restore | retire <names...> | tidy | drain',
      );
  } finally {
    await closePools();
  }
}
