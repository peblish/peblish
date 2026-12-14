import type { CurrentSession } from '@peblish/core/identity/session';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';

// The Moderators page (/c/<handle>/mods): who may change it, which rows offer Remove, what the page draws for an
// owner and for a plain moderator, and its POST. Core is stubbed; its rules (never an owner, never yourself, never
// someone banned) are tested in core/src/communities/moderators.test.ts and core/src/bans/service.test.ts.

const origin = 'https://feddit.test';
const id = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [community, viewer, owner, moderator, member] = [id(1), id(2), id(3), id(4), id(5)];

const core = vi.hoisted(() => ({
  findActorByHandle: vi.fn(),
  setModeratorAs: vi.fn(),
  findCommunityId: vi.fn(),
  labelActors: vi.fn(),
}));
vi.mock('@peblish/core/bans/read', () => ({ findActorByHandle: core.findActorByHandle }));
vi.mock('@peblish/core/communities/moderators', () => ({ setModeratorAs: core.setModeratorAs }));
vi.mock('@peblish/core/communities/read', () => ({ findCommunityId: core.findCommunityId }));
vi.mock('@peblish/core/modlog/describe', () => ({ labelActors: core.labelActors }));
const signedIn = vi.hoisted(() => ({ session: null as CurrentSession | null }));
vi.mock('../../server/auth.ts', async (original) => {
  const real = await original<typeof import('../../server/auth.ts')>();
  return { ...real, formSession: async (request: Request) => real.withSession(request, signedIn.session) };
});
vi.mock('../../i18n/use-translate.ts', () => ({
  useTranslate: () => ({
    locale: 'en',
    t: (_area: string, key: string, params?: Record<string, string>) => `${key}${params ? JSON.stringify(params) : ''}`,
  }),
}));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ navigate: vi.fn(), invalidate: vi.fn() }),
}));
// The page's bar reads the router's matches; drawn here as its title alone.
vi.mock('../../shell/view-header.tsx', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));

const { postModerators } = await import('./-moderators-post.ts');
const { managesModerators, moderatorRows } = await import('./-moderators-load.ts');
const { ModeratorsPage } = await import('./-ui/moderators-page.tsx');

beforeEach(() => {
  signedIn.session = {
    view: {
      userId: id(9),
      actorId: viewer,
      name: 'rosa',
      displayName: null,
      siteRole: 'user',
      emailVerified: true,
      twoFactorEnabled: false,
      ageDeclaredAt: null,
    },
    sessionId: id(10),
    email: 'rosa@example.test',
    role: 'user',
    sessionCreatedAt: new Date(),
    setCookies: [],
  };
  core.findCommunityId.mockReset().mockResolvedValue(community);
  core.findActorByHandle.mockReset().mockResolvedValue({ id: member, handle: 'kestrel' });
  core.setModeratorAs.mockReset().mockResolvedValue({ ok: true, modlogId: id(11) });
  core.labelActors.mockReset().mockResolvedValue(new Map([[moderator, { handle: 'juniper' }]]));
});

const actor = (actorId: string, handle: string) =>
  ({ id: actorId, handle, name: handle, apId: '', kind: 'Person', displayName: null, local: true }) as const;
const list = [
  { actor: actor(viewer, 'rosa'), role: 'owner', since: '2025-03-03T00:00:00.000Z' },
  { actor: actor(owner, 'wren'), role: 'owner', since: '2025-03-03T00:00:00.000Z' },
  { actor: actor(moderator, 'juniper'), role: 'moderator', since: '2025-08-14T00:00:00.000Z' },
] as const;
const note = (isOwner: boolean, since: string) => `${isOwner ? 'since' : 'added'} ${since.slice(0, 10)}`;

test('an owner or a site admin manages the moderators; a plain moderator does not', () => {
  expect(managesModerators({ kind: 'site-admin', actorId: viewer })).toBe(true);
  expect(managesModerators({ kind: 'local-role', actorId: viewer, role: 'owner', communityId: community })).toBe(true);
  expect(managesModerators({ kind: 'local-role', actorId: viewer, role: 'moderator', communityId: community })).toBe(false);
});

test('Remove is on a manager’s rows of other moderators only: never an owner’s, never their own', () => {
  const rows = (canManage: boolean, viewerId = viewer) =>
    moderatorRows(list, viewerId, canManage, note).map(({ handle, owner: isOwner, you, removable, note: text }) => [
      handle,
      isOwner,
      you,
      removable,
      text,
    ]);
  expect(rows(true)).toEqual([
    ['rosa', true, true, false, 'since 2025-03-03'],
    ['wren', true, false, false, 'since 2025-03-03'],
    ['juniper', false, false, true, 'added 2025-08-14'],
  ]);
  // A site admin in no row; a plain moderator, who sees their own row marked and nothing removable.
  expect(rows(true, id(99)).map(([handle, , , removable]) => [handle, removable])).toEqual([
    ['rosa', false],
    ['wren', false],
    ['juniper', true],
  ]);
  expect(rows(false, moderator).map(([handle, , you, removable]) => [handle, you, removable])).toEqual([
    ['rosa', false, false],
    ['wren', false, false],
    ['juniper', true, false],
  ]);
});

test('the page gives an owner Add and Remove, a plain moderator the list and why it is read-only', () => {
  const page = (canManage: boolean, viewerId: string) =>
    renderToStaticMarkup(
      <ModeratorsPage
        data={{ status: 'ok', handle: 'orchards', canManage, moderators: moderatorRows(list, viewerId, canManage, note), done: null }}
        search={{}}
        back="orchards"
      />,
    );
  const asOwner = page(true, viewer);
  expect(asOwner).toContain('mods.add.label');
  expect(asOwner.match(/data-testid="moderator-row"/g)).toHaveLength(3);
  // One Remove, on juniper's row; before hydration it is the link to the row's confirmation.
  expect(asOwner.match(/>mods.remove</g)).toHaveLength(1);
  expect(asOwner).toContain(`href="/c/orchards/mods?remove=${moderator}#mod-${moderator}"`);
  const asModerator = page(false, moderator);
  expect(asModerator).not.toContain('mods.add.label');
  expect(asModerator).not.toContain('>mods.remove<');
  expect(asModerator).toContain('error.community.owner_required');
});

type Fields = Record<string, string>;
function post(fields: Fields, json = false, headers: Record<string, string> = {}): Promise<Response> {
  const sent = new Headers({ host: 'feddit.test', origin, ...headers });
  if (json) sent.set('accept', 'application/json');
  return postModerators(
    new Request(`${origin}/c/orchards/mods`, { method: 'POST', headers: sent, body: new URLSearchParams(fields) }),
    'orchards',
  );
}
const where = (response: Response) => [response.status, response.headers.get('location')];

test('Add finds the person by the handle typed and appoints them a moderator, never an owner', async () => {
  expect(where(await post({ intent: 'add', person: ' @kestrel ' }))).toEqual([303, `/c/orchards/mods?added=${member}`]);
  expect(core.findActorByHandle).toHaveBeenCalledWith('@kestrel', 'Person');
  expect(core.setModeratorAs).toHaveBeenCalledWith(expect.objectContaining({ kind: 'local', actorId: viewer }), {
    communityId: community,
    actorId: member,
    role: 'moderator',
  });
  expect(await (await post({ intent: 'add', person: '@kestrel' }, true)).json()).toEqual({
    ok: true,
    done: { kind: 'added', handle: 'kestrel' },
  });
});

test('Add refuses a handle nobody holds before core, and comes back with core’s refusal and the handle as typed', async () => {
  core.findActorByHandle.mockResolvedValue(null);
  expect(where(await post({ intent: 'add', person: '@nobody' }))).toEqual([
    303,
    '/c/orchards/mods?error=person.not_found&person=%40nobody',
  ]);
  expect(core.setModeratorAs).not.toHaveBeenCalled();

  core.findActorByHandle.mockResolvedValue({ id: member, handle: 'fennel' });
  core.setModeratorAs.mockResolvedValue({ ok: false, reason: 'target.banned' });
  expect(where(await post({ intent: 'add', person: '@fennel' }))).toEqual([303, '/c/orchards/mods?error=target.banned&person=%40fennel']);
  expect(await (await post({ intent: 'add', person: '@fennel' }, true)).json()).toEqual({ error: 'target.banned' });
});

test('Remove takes the moderator off by id; a refusal comes back without a handle, and a malformed id reaches no one', async () => {
  expect(await (await post({ intent: 'remove', person: moderator }, true)).json()).toEqual({
    ok: true,
    done: { kind: 'removed', handle: 'juniper' },
  });
  expect(core.setModeratorAs).toHaveBeenCalledWith(expect.anything(), { communityId: community, actorId: moderator, role: null });
  expect(where(await post({ intent: 'remove', person: moderator }))).toEqual([303, `/c/orchards/mods?removed=${moderator}`]);

  core.setModeratorAs.mockClear().mockResolvedValue({ ok: false, reason: 'community.owner_change_unavailable' });
  expect(where(await post({ intent: 'remove', person: owner }))).toEqual([
    303,
    '/c/orchards/mods?error=community.owner_change_unavailable',
  ]);
  core.setModeratorAs.mockClear();
  expect(await (await post({ intent: 'remove', person: 'juniper' }, true)).json()).toEqual({ error: 'target.not_found' });
  expect(core.setModeratorAs).not.toHaveBeenCalled();
});

test('a cross-site post is forbidden, a signed-out one goes to sign-in, and an unknown intent is refused', async () => {
  expect((await post({ intent: 'add', person: '@kestrel' }, false, { origin: 'https://evil.example' })).status).toBe(403);
  expect(await (await post({ intent: 'promote', person: '@kestrel' }, true)).json()).toEqual({ error: 'generic' });
  signedIn.session = null;
  expect(where(await post({ intent: 'add', person: '@kestrel' }))).toEqual([303, '/auth/sign-in?redirect=%2Fc%2Forchards%2Fmods']);
  expect(await (await post({ intent: 'add', person: '@kestrel' }, true)).json()).toEqual({ error: 'auth.required' });
  expect(core.setModeratorAs).not.toHaveBeenCalled();
});
