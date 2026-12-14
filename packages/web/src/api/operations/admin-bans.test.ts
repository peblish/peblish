import type { SiteBanRow } from '@peblish/core/bans/read';
import type { ActorRef } from '@peblish/schema/views';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation } from '../testing.ts';
import { adminCaller, expectScopes, localHandlesStub, memberCaller, refusal, refusedUnlessAdmin } from './_admin-testing.ts';
import { operation as createBan } from './admin-create-ban.ts';
import { operation as deleteBan } from './admin-delete-ban.ts';
import { operation as getCandidate } from './admin-get-ban-candidate.ts';
import { operation as listBans } from './admin-list-bans.ts';

const core = vi.hoisted(() => ({ page: vi.fn(), read: vi.fn(), candidate: vi.fn(), ban: vi.fn(), unban: vi.fn() }));
vi.mock('@peblish/core/bans/read', () => ({ pageSiteBans: core.page, readSiteBan: core.read, siteBanCandidate: core.candidate }));
vi.mock('@peblish/core/bans/service', () => ({ siteBanAs: core.ban, siteUnbanAs: core.unban }));
vi.mock('@peblish/core/identity/handles', () => ({ localHandles: localHandlesStub }));

const wasp: ActorRef = {
  id: '019a0000-0000-7000-8000-0000000000b3',
  apId: 'https://lemmy.test/u/wasp',
  kind: 'Person',
  name: 'wasp',
  displayName: 'Wasp',
  local: false,
  handle: 'wasp@lemmy.test',
};
const andrew: ActorRef = {
  ...wasp,
  id: '019a0000-0000-7000-8000-0000000000b4',
  name: 'andrew',
  displayName: null,
  local: true,
  handle: 'andrew',
};
const ban: SiteBanRow = {
  person: wasp,
  home: 'lemmy.test',
  reason: 'Spam',
  bannedBy: andrew,
  source: 'local',
  removeContent: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  expiresAt: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  const position = { at: '2026-12-01 10:00:00.123456+00', actorId: wasp.id };
  core.page.mockImplementation(
    refusedUnlessAdmin({
      bans: [
        { ...ban, position },
        { ...ban, person: andrew, position },
      ],
    }),
  );
  core.read.mockImplementation(refusedUnlessAdmin({ ban }));
  core.candidate.mockImplementation(refusedUnlessAdmin({ candidate: { person: wasp, counts: { posts: 2, comments: 5 }, banned: true } }));
  core.ban.mockImplementation(refusedUnlessAdmin({ modlogId: '019a0000-0000-7000-8000-0000000000f1' }));
  core.unban.mockImplementation(refusedUnlessAdmin({ modlogId: '019a0000-0000-7000-8000-0000000000f2' }));
});

test('the list and the candidate need admin:read, ban and unban admin:bans', async () => {
  await expectScopes([listBans, getCandidate], [createBan, deleteBan], 'admin:bans');
});

test('bans list a page at a time with people as refs; a cursor whose time is no real instant is a 422', async () => {
  const first = await callOperation(listBans, { caller: adminCaller(), query: { limit: '1' } });
  expect(first).toMatchObject({
    status: 200,
    body: {
      items: [
        {
          person: { handle: 'wasp@lemmy.test', displayName: 'Wasp', local: false },
          bannedBy: { handle: 'andrew@feddit.test', local: true },
          removeContent: true,
          expiresAt: null,
        },
      ],
    },
  });
  expect(core.page).toHaveBeenLastCalledWith(expect.anything(), { after: null, limit: 1 });
  await callOperation(listBans, { caller: adminCaller(), query: { cursor: (first.body as { nextCursor: string }).nextCursor } });
  expect(core.page).toHaveBeenLastCalledWith(expect.anything(), {
    after: { at: '2026-12-01 10:00:00.123456+00', actorId: wasp.id },
    limit: 25,
  });
  const unreal = Buffer.from(JSON.stringify({ at: '2026-12-01 24:00:00+00', id: wasp.id })).toString('base64url');
  expect(await callOperation(listBans, { caller: adminCaller(), query: { cursor: unreal } })).toMatchObject(refusal('form.invalid', 422));
});

test('a caller who is not an admin now is refused before the operation runs', async () => {
  expect(await callOperation(listBans, { caller: memberCaller() })).toMatchObject(refusal('auth.admin_required', 403));
  const body = { person: wasp.id, reason: 'Spam' };
  expect(await callOperation(createBan, { caller: memberCaller(), body })).toMatchObject(refusal('auth.admin_required', 403));
});

test('the candidate carries the counts; a handle nobody holds is a 404', async () => {
  const found = await callOperation(getCandidate, { caller: adminCaller(), query: { handle: 'wasp@lemmy.test' } });
  expect(found).toMatchObject({ status: 200, body: { person: { id: wasp.id }, counts: { posts: 2, comments: 5 }, banned: true } });
  core.candidate.mockResolvedValue({ ok: true, candidate: null });
  expect(await callOperation(getCandidate, { caller: adminCaller(), query: { handle: 'nobody' } })).toMatchObject(
    refusal('target.not_found', 404),
  );
});

test('a ban needs a reason and a future expiry, and answers 201 with the ban', async () => {
  const until = new Date(Date.now() + 86_400_000).toISOString();
  const made = await callOperation(createBan, { caller: adminCaller(), body: { person: wasp.id, reason: ' Spam ', expiresAt: until } });
  expect(made).toMatchObject({ status: 201, body: { person: { id: wasp.id }, reason: 'Spam' } });
  expect(core.ban).toHaveBeenCalledWith(expect.objectContaining({ siteRole: 'admin' }), wasp.id, {
    reason: 'Spam',
    public: false,
    expiresAt: until,
    removeContent: false,
  });
  core.ban.mockClear();
  expect(core.read).toHaveBeenCalledWith(expect.anything(), wasp.id);
  core.ban.mockClear();
  // The moderator ban's guard: a real instant at least a minute ahead, so core is never handed one it cannot store as sent.
  for (const expiresAt of [
    '2020-01-01T00:00:00.000Z',
    '2030-13-41T00:00:00.000Z',
    '2030-01-01T24:00:00.000Z',
    '2030-02-30T10:00:00.000Z',
  ]) {
    const body = { person: wasp.id, reason: 'Spam', expiresAt };
    expect(await callOperation(createBan, { caller: adminCaller(), body })).toMatchObject({
      status: 422,
      body: { errors: [{ path: 'body.expiresAt' }] },
    });
  }
  for (const body of [{ person: wasp.id }, { person: wasp.id, reason: '  ' }]) {
    expect(await callOperation(createBan, { caller: adminCaller(), body })).toMatchObject(refusal('form.invalid', 422));
  }
  expect(core.ban).not.toHaveBeenCalled();
});

test('an unban answers 204 and takes its optional reason from the body, never the address', async () => {
  const lifted = await callOperation(deleteBan, {
    caller: adminCaller(),
    params: { person: wasp.id },
    body: { reason: 'Appeal', public: true },
  });
  expect(lifted.status).toBe(204);
  expect(core.unban).toHaveBeenLastCalledWith(expect.anything(), wasp.id, { reason: 'Appeal', public: true });
  expect((await callOperation(deleteBan, { caller: adminCaller(), params: { person: wasp.id } })).status).toBe(204);
  expect(core.unban).toHaveBeenLastCalledWith(expect.anything(), wasp.id, { reason: null, public: false });
  const queried = await callOperation(deleteBan, { caller: adminCaller(), params: { person: wasp.id }, query: { reason: 'Appeal' } });
  expect(queried.status).toBe(422);
});
