import { ModlogDetails } from '@peblish/schema/modlog';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { closePools } from '../db/pools.ts';
import { db } from '../db/read.ts';
import { actors } from '../db/tables/actors.ts';
import { modlog } from '../db/tables/moderation.ts';
import { siteSettings } from '../db/tables/site.ts';
import { writer } from '../db/write.ts';
import { pageRevisions, pages } from '../pages/tables.ts';
import { localInstance } from '../db/local-instance.ts';
import { PASSWORD, seedAccount, seedTwoFactor } from './seed-a.ts';
import { seedModerator, seedPost } from './seed-az.ts';
import { seedActor } from './seed.ts';

// Lane ADM's seed, a CLI for the e2e run (`node packages/core/src/testing/seed-adm.ts e2e | e2e-pages | e2e-switches | e2e-google | e2e-custom-code`).
// Test code only.

/** The settings the Settings spec saves, and those the Pages spec fills: back to their contract defaults (a missing row is the default). */
const savedBySettingsSpec = ['site.name', 'site.description', 'modlog.trusted_instances', 'remote_nsfw.accepted'] as const;
const filledByPagesSpec = ['operator.name', 'operator.address', 'operator.jurisdiction', 'contact.email'] as const;

async function resetSettings(keys: readonly string[]): Promise<void> {
  await writer()
    .delete(siteSettings)
    .where(inArray(siteSettings.key, [...keys]));
}

/**
 * No pages and no revisions: the state a fresh instance starts in. Revisions are append-only
 * (trigger in 0009); a lane database may be emptied, so the guard is suspended for the delete.
 */
async function resetPages(): Promise<void> {
  await writer().transaction(async (t) => {
    await t.update(pages).set({ publishedRevision: null });
    await t.execute(sql`alter table page_revisions disable trigger page_revisions_append_only`);
    await t.delete(pageRevisions);
    await t.execute(sql`alter table page_revisions enable trigger page_revisions_append_only`);
    await t.delete(pages);
  });
}

/**
 * An admin for the ADM specs: their own account (not lane A's e2e admin, whose two-factor secret
 * the auth specs reset), created once, with two-factor on under a known secret on every run. Each
 * spec file has its own, because the server takes a TOTP code once per 30-second step and the
 * files run side by side.
 */
async function seedAdmin(name: string, secretKey: string) {
  const [existing] = await db().select({ userId: actors.userId }).from(actors).where(eq(actors.name, name));
  const userId = existing?.userId ?? (await seedAccount(name, { role: 'admin' })).userId;
  const { secret, backupCodes } = await seedTwoFactor(userId, secretKey);
  return { name, email: `${name}@example.test`, password: PASSWORD, totpSecret: secret, backupCodes };
}

/** A member with no admin role, for the specs that check the admin pages turn them away. */
export async function seedAdmMember() {
  const name = 'adm_member';
  const find = async () => (await db().select({ id: actors.id }).from(actors).where(eq(actors.name, name)))[0];
  if (!(await find())) {
    // Both ADM spec files seed side by side: on a fresh database the other may have made it first.
    await seedAccount(name).catch(async (error: unknown) => {
      if (!(await find())) throw error;
    });
  }
  return { name, password: PASSWORD };
}

/** Custom code's rows (settings/custom-code.ts): gone, as on an instance that never had any. */
const resetCustomCode = () => resetSettings(['custom.header', 'custom.footer', 'custom.css']);

/**
 * For the custom code spec: its admin, a moderator of a fresh community who is no admin, a member who wrote a post
 * in that community, and the post, under this run's own names; custom code cleared.
 */
async function seedCustomCode() {
  await resetCustomCode();
  const suffix = Math.random().toString(36).slice(2, 8);
  const here = await localInstance(db());
  const instance = { ...here, domain: new URL(here.origin).host, local: true };
  const moderator = await seedAccount(`code_mod_${suffix}`);
  const author = await seedAccount(`code_author_${suffix}`);
  const community = await seedActor(instance, 'Group', `code_${suffix}`);
  await seedModerator(community, { id: moderator.actorId });
  const post = await seedPost(
    instance,
    community,
    { id: author.actorId },
    { title: `Custom code ${suffix}`, bodyMd: 'Body', contentHtml: '<p>Body</p>' },
  );
  return {
    admin: await seedAdmin('adm_code_admin', 'peblish-e2e-adm-code-secret-0001'),
    moderator: { name: moderator.name, password: PASSWORD },
    member: { name: author.name, password: PASSWORD },
    community: { handle: community.name },
    post: { id: post.id },
  };
}

/** The changes each settings.update modlog row recorded, oldest first, with whether the row is public. */
export async function settingsLog() {
  const rows = await db()
    .select({ details: modlog.details, public: modlog.public })
    .from(modlog)
    .where(eq(modlog.action, 'settings.update'))
    .orderBy(asc(modlog.createdAt));
  return rows.map(({ details, public: isPublic }) => ({ changes: ModlogDetails.assert(details).changes ?? {}, public: isPublic }));
}

if (import.meta.main) {
  try {
    const [command] = process.argv.slice(2);
    if (command === 'e2e') {
      await resetSettings(savedBySettingsSpec);
      console.log(
        JSON.stringify({ admin: await seedAdmin('adm_admin', 'peblish-e2e-adm-totp-secret-0123'), member: await seedAdmMember() }),
      );
    } else if (command === 'e2e-pages') {
      await resetSettings(filledByPagesSpec);
      await resetPages();
      console.log(
        JSON.stringify({ admin: await seedAdmin('adm_pages_admin', 'peblish-e2e-adm-pages-secret-01'), member: await seedAdmMember() }),
      );
    } else if (command === 'e2e-switches') {
      console.log(JSON.stringify({ admin: await seedAdmin('adm_switch_admin', 'peblish-e2e-adm-switch-secret-01') }));
    } else if (command === 'e2e-google') {
      // Google sign-in as a fresh instance has it: not set up (identity/google-config.ts keeps it in this one row).
      await resetSettings(['google.sign_in']);
      console.log(JSON.stringify({ admin: await seedAdmin('adm_google_admin', 'peblish-e2e-adm-google-secret-01') }));
    } else if (command === 'google-reset') {
      await resetSettings(['google.sign_in']);
      console.log('{}');
    } else if (command === 'e2e-custom-code') console.log(JSON.stringify(await seedCustomCode()));
    else if (command === 'custom-code-set') {
      // Each field as an admin saved it (no modlog row: test setup), from a JSON object of field to text.
      const code = JSON.parse(process.argv[3] ?? '{}') as Record<string, string>;
      await resetCustomCode();
      const rows = Object.entries(code).map(([field, text]) => ({ key: `custom.${field}`, value: text }));
      if (rows.length > 0) await writer().insert(siteSettings).values(rows);
      console.log('{}');
    } else if (command === 'custom-code-reset') {
      await resetCustomCode();
      console.log('{}');
    } else if (command === 'settings-log') console.log(JSON.stringify(await settingsLog()));
    else
      throw new Error(
        'usage: node packages/core/src/testing/seed-adm.ts e2e | e2e-pages | e2e-switches | e2e-google | google-reset | e2e-custom-code | custom-code-set <json> | custom-code-reset | settings-log',
      );
  } finally {
    await closePools();
  }
}
