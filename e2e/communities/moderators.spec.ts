import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { landed, signIn } from '../auth/support.ts';
import { gotoHydrated } from '../support/route-marker.ts';

// The Moderators page (mock C, 2026-12-12): /c/<name>/mods, from the Moderation panel's Moderators and the
// aside's Manage. An owner adds a moderator by exact handle above the list and removes one after a question;
// owner rows and your own have no Remove; a plain moderator reads the list. Plain forms work without scripts.
// Each change is a modlog row, "Added a moderator" or "Removed a moderator". Seed: seed-modf.ts e2e-moderators.
test.skip(Boolean(process.env.BASE_URL), 'needs the lane database for its seed (DATABASE_URL)');
test.describe.configure({ mode: 'serial', timeout: 60_000 });

type World = {
  password: string;
  suffix: string;
  community: { handle: string };
  owner: { name: string };
  moderator: { name: string };
  member: { name: string };
  banned: { name: string };
  peer: { person: string };
};

let world: World;
test.beforeAll(() => {
  const out = execFileSync('node', ['packages/core/src/testing/seed-modf.ts', 'e2e-moderators'], {
    cwd: join(import.meta.dirname, '../..'),
    encoding: 'utf8',
  });
  world = JSON.parse(out) as World;
});

const page_ = () => `/c/${world.community.handle}/mods`;
const rows = (page: Page) => page.getByTestId('moderator-row');
const row = (page: Page, name: string) => rows(page).filter({ hasText: `@${name}` });

async function signedIn(browser: Browser, name: string, javaScriptEnabled = true): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await gotoHydrated(page, '/auth/sign-in');
  await signIn(page, `@${name}`, world.password);
  await landed(page, '/');
  if (javaScriptEnabled) return page;
  const plain = await (
    await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 1440, height: 900 },
      storageState: await page.context().storageState(),
    })
  ).newPage();
  await page.context().close();
  return plain;
}

/** Types a handle into Add and sends it. */
async function add(page: Page, handle: string) {
  await page.getByRole('textbox', { name: 'Add a moderator' }).fill(handle);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
}

test('an owner finds the page from the Moderation panel and the aside, sees Owner and You, and Remove only on others', async ({
  browser,
}) => {
  const owner = await signedIn(browser, world.owner.name);
  await gotoHydrated(owner, `/c/${world.community.handle}`);
  const rail = owner.getByRole('complementary', { name: `About ${world.community.handle}` });
  await expect(rail.getByRole('region', { name: 'Moderation' }).getByRole('link', { name: 'Moderators' })).toHaveAttribute('href', page_());
  await rail.getByRole('region', { name: 'Moderators' }).getByRole('link', { name: 'Manage' }).click();
  await owner.waitForURL(`**${page_()}`);
  await expect(owner.getByRole('heading', { level: 1 })).toHaveText('Moderators');
  await expect(owner.getByRole('textbox', { name: 'Add a moderator' })).toBeVisible();

  const own = row(owner, world.owner.name);
  await expect(own).toContainText('Owner');
  await expect(own).toContainText('You');
  await expect(own.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
  await expect(row(owner, world.moderator.name).getByRole('button', { name: `Remove @${world.moderator.name}` })).toBeVisible();
  await owner.context().close();
});

test('an owner adds a member and a peer’s person by handle, and removes one after the question', async ({ browser }) => {
  const owner = await signedIn(browser, world.owner.name);
  await gotoHydrated(owner, page_());
  await add(owner, `@${world.member.name}`);
  await expect(owner.getByRole('status')).toHaveText(`@${world.member.name} is now a moderator of !${world.community.handle}.`);
  await expect(row(owner, world.member.name)).toBeVisible();
  await expect(owner.getByRole('textbox', { name: 'Add a moderator' })).toHaveValue('');

  await add(owner, `@${world.peer.person}`);
  await expect(owner.getByRole('status')).toHaveText(`@${world.peer.person} is now a moderator of !${world.community.handle}.`);
  await expect(row(owner, world.peer.person)).toBeVisible();

  await row(owner, world.member.name)
    .getByRole('button', { name: `Remove @${world.member.name}` })
    .click();
  const dialog = owner.getByRole('dialog', { name: `Remove @${world.member.name} as a moderator` });
  await expect(dialog).toContainText('Their posts and comments stay.');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(owner.getByRole('status')).toHaveText(`@${world.member.name} is no longer a moderator.`);
  await expect(row(owner, world.member.name)).toHaveCount(0);
  await owner.context().close();
});

test('Add refuses an unknown handle, a person banned from the community and someone already moderating', async ({ browser }) => {
  const owner = await signedIn(browser, world.owner.name);
  await gotoHydrated(owner, page_());
  const field = owner.getByRole('textbox', { name: 'Add a moderator' });
  for (const [handle, refusal] of [
    [`@nobody_${world.suffix}`, 'No one found with that handle.'],
    [`@${world.banned.name}`, 'Banned people cannot be moderators. Lift the ban first.'],
    [`@${world.moderator.name}`, 'That person already has this role.'],
  ] as const) {
    await add(owner, handle);
    await expect(owner.getByText(refusal)).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
  }
  await expect(rows(owner)).toHaveCount(3);
  await owner.context().close();
});

test('a plain moderator reads the list: no Add, no Remove, no Manage', async ({ browser }) => {
  const moderator = await signedIn(browser, world.moderator.name);
  await gotoHydrated(moderator, `/c/${world.community.handle}`);
  const rail = moderator.getByRole('complementary', { name: `About ${world.community.handle}` });
  await expect(rail.getByRole('region', { name: 'Moderators' }).getByRole('link', { name: 'Manage' })).toHaveCount(0);
  await rail.getByRole('region', { name: 'Moderation' }).getByRole('link', { name: 'Moderators' }).click();
  await moderator.waitForURL(`**${page_()}`);
  await expect(moderator.getByText('Only the owners of the community and site admins can change its moderators.')).toBeVisible();
  await expect(moderator.getByRole('textbox', { name: 'Add a moderator' })).toHaveCount(0);
  await expect(moderator.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
  await expect(row(moderator, world.moderator.name)).toContainText('You');
  await moderator.context().close();
});

test('without scripts an owner adds a moderator, and removes one after confirming in the row', async ({ browser }) => {
  const plain = await signedIn(browser, world.owner.name, false);
  await plain.goto(page_());
  await add(plain, `@${world.member.name}`);
  await expect(plain.getByRole('status')).toHaveText(`@${world.member.name} is now a moderator of !${world.community.handle}.`);
  await expect(row(plain, world.member.name)).toBeVisible();

  await row(plain, world.member.name)
    .getByRole('link', { name: `Remove @${world.member.name}` })
    .click();
  const confirm = row(plain, world.member.name).getByRole('form', { name: `Remove @${world.member.name}` });
  await expect(confirm).toContainText(`Remove @${world.member.name} as a moderator? Their posts and comments stay.`);
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(plain.getByRole('status')).toHaveText(`@${world.member.name} is no longer a moderator.`);
  await expect(row(plain, world.member.name)).toHaveCount(0);

  // A refusal comes back with the handle as typed.
  await add(plain, `@nobody_${world.suffix}`);
  await expect(plain.getByText('No one found with that handle.')).toBeVisible();
  await expect(plain.getByRole('textbox', { name: 'Add a moderator' })).toHaveValue(`@nobody_${world.suffix}`);
  await plain.context().close();
});

test('the community’s modlog names each change an addition or a removal', async ({ browser }) => {
  const visitor = await (await browser.newContext()).newPage();
  await gotoHydrated(visitor, `/modlog?community=${world.community.handle}`);
  const entries = visitor.getByTestId('modlog-entry');
  await expect(entries.filter({ hasText: 'Added a moderator' })).toHaveCount(3);
  await expect(entries.filter({ hasText: 'Removed a moderator' })).toHaveCount(2);
  await visitor.context().close();
});
