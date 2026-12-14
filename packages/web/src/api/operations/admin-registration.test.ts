import type { InviteRow } from '@peblish/schema/invite';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation } from '../testing.ts';
import { adminCaller, expectScopes, memberCaller, refusal, refusedUnlessAdmin } from './_admin-testing.ts';
import { operation as createInvite } from './admin-create-invite.ts';
import { operation as getRegistration } from './admin-get-registration.ts';
import { operation as listInvites } from './admin-list-invites.ts';
import { operation as revokeInvite } from './admin-revoke-invite.ts';

const core = vi.hoisted(() => ({ overview: vi.fn(), list: vi.fn(), read: vi.fn(), create: vi.fn(), revoke: vi.fn(), person: vi.fn() }));
vi.mock('@peblish/core/registration/settings', () => ({ adminRegistrationOverview: core.overview }));
vi.mock('@peblish/core/registration/invites', () => ({
  pageInvites: core.list,
  readInvite: core.read,
  createInviteAs: core.create,
  revokeInviteAs: core.revoke,
}));
vi.mock('@peblish/core/identity/handles', () => ({ findLocalPerson: core.person }));

const inviteId = '019a0000-0000-7000-8000-0000000000c6';
const row: InviteRow = {
  id: inviteId,
  label: 'Founding group',
  referrer: { name: 'mira', handle: 'mira@feddit.test' },
  uses: 1,
  maxUses: 5,
  expiresAt: null,
  status: 'valid',
  createdAt: '2026-12-01T10:00:00.000Z',
  usedBy: [{ name: 'kim', handle: 'kim@feddit.test', usedAt: '2026-12-02T10:00:00.000Z', emailVerified: true, deleted: false }],
};

beforeEach(() => {
  vi.resetAllMocks();
  core.overview.mockImplementation(refusedUnlessAdmin({ enabled: true, cap: 25, accounts: 3 }));
  const position = { at: '2026-12-01 10:00:00.5+00', id: inviteId };
  core.list.mockImplementation(
    refusedUnlessAdmin({
      invites: [
        { ...row, position },
        { ...row, position },
      ],
    }),
  );
  core.read.mockImplementation(refusedUnlessAdmin({ invite: row }));
  core.create.mockImplementation(refusedUnlessAdmin({ id: inviteId, code: 'fresh-code' }));
  core.revoke.mockImplementation(refusedUnlessAdmin({}));
  core.person.mockResolvedValue({ id: '019a0000-0000-7000-8000-0000000000a2', name: 'mira' });
});

test('the overview and invites need admin:read, create and revoke admin:registration', async () => {
  await expectScopes([getRegistration, listInvites], [createInvite, revokeInvite], 'admin:registration');
});

test('the overview, and invites without their codes', async () => {
  expect(await callOperation(getRegistration, { caller: adminCaller() })).toMatchObject({
    status: 200,
    body: { enabled: true, cap: 25, accounts: 3 },
  });
  const listed = await callOperation(listInvites, { caller: adminCaller(), query: { limit: '1' } });
  expect(listed).toMatchObject({
    status: 200,
    body: { items: [{ id: inviteId, referrer: 'mira@feddit.test', usedBy: [{ handle: 'kim@feddit.test' }] }] },
  });
  expect(JSON.stringify(listed.body)).not.toContain('code');
  await callOperation(listInvites, { caller: adminCaller(), query: { cursor: (listed.body as { nextCursor: string }).nextCursor } });
  expect(core.list).toHaveBeenLastCalledWith(expect.anything(), { after: { at: '2026-12-01 10:00:00.5+00', id: inviteId }, limit: 25 });
});

test('a caller who is not an admin now is refused before the operation runs', async () => {
  expect(await callOperation(listInvites, { caller: memberCaller() })).toMatchObject(refusal('auth.admin_required', 403));
  expect(await callOperation(createInvite, { caller: memberCaller(), body: { maxUses: 1 } })).toMatchObject(
    refusal('auth.admin_required', 403),
  );
});

test('a new invite answers 201 with its code once, from the caller unless another referrer is named', async () => {
  const made = await callOperation(createInvite, {
    caller: adminCaller(),
    body: { maxUses: 5, label: ' Founding group ', expiresInDays: 30 },
  });
  expect(made).toMatchObject({ status: 201, body: { invite: { id: inviteId }, code: 'fresh-code' } });
  expect(core.read).toHaveBeenCalledWith(expect.anything(), inviteId);
  expect(core.person).toHaveBeenCalledWith(adminCaller().name);
  expect(core.create).toHaveBeenCalledWith(expect.objectContaining({ siteRole: 'admin' }), {
    referrerId: '019a0000-0000-7000-8000-0000000000a2',
    label: 'Founding group',
    maxUses: 5,
    expiresAt: expect.any(Date),
  });
  for (const body of [{ maxUses: 0 }, { maxUses: 2, expiresInDays: 14 }, {}]) {
    expect(await callOperation(createInvite, { caller: adminCaller(), body })).toMatchObject(refusal('form.invalid', 422));
  }
  core.person.mockResolvedValue(null);
  expect(await callOperation(createInvite, { caller: adminCaller(), body: { maxUses: 1, referrer: 'ghost' } })).toMatchObject(
    refusal('target.not_found', 404),
  );
});

test('a revoke answers 204', async () => {
  expect((await callOperation(revokeInvite, { caller: adminCaller(), params: { id: inviteId } })).status).toBe(204);
  expect(core.revoke).toHaveBeenCalledWith(expect.anything(), inviteId);
});
