import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation, tokenCaller } from '../testing.ts';
import { adminCaller } from './_admin-testing.ts';
import { operation as modRemovePost } from './mod-remove-post.ts';
import { operation as modLockPost } from './mod-lock-post.ts';
import { operation as modBanPerson } from './mod-ban-person.ts';
import { operation as modAddModerator } from './mod-add-moderator.ts';
import { operation as adminCreateBan } from './admin-create-ban.ts';
import { operation as adminDeleteBan } from './admin-delete-ban.ts';
import { operation as adminActOnPeer } from './admin-act-on-peer.ts';
import { operation as adminCreateInvite } from './admin-create-invite.ts';
import { operation as adminAddBlocklist } from './admin-add-blocklist.ts';
import { operation as adminConfirmMedia } from './admin-confirm-media.ts';
import { operation as adminReleaseMedia } from './admin-release-media.ts';
import { operation as adminHoldMedia } from './admin-hold-media.ts';

// Free text that core writes as it comes (reasons, notes, labels) holds no NUL, which the
// database cannot store: each is a 422 naming the field, and core is never called.

const core = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock('@peblish/core/bans/service', () => ({
  removeAs: core.write,
  lockAs: core.write,
  banAs: core.write,
  siteBanAs: core.write,
  siteUnbanAs: core.write,
}));
vi.mock('@peblish/core/communities/moderators', () => ({ setModeratorAs: core.write }));
vi.mock('@peblish/core/peers/service', () => ({ updatePeerAs: core.write }));
vi.mock('@peblish/core/registration/invites', () => ({ createInviteAs: core.write, readInvite: core.write }));
vi.mock('@peblish/core/identity/handles', () => ({ findLocalPerson: async () => ({ id: '019a0000-0000-7000-8000-0000000000a1' }) }));
vi.mock('@peblish/core/mediascan/review', () => ({
  confirmQuarantined: core.write,
  releaseQuarantined: core.write,
  holdQuarantined: core.write,
}));
vi.mock('@peblish/core/mediascan/list', async (original) => ({
  ...(await original<typeof import('@peblish/core/mediascan/list')>()),
  addToBlocklist: core.write,
}));

const id = '019a0000-0000-7000-8000-0000000000f1';
const personId = '019a0000-0000-7000-8000-0000000000f2';
const nul = 'Spam\u0000wave';
const moderator = tokenCaller(['mod:write']);

beforeEach(() => core.write.mockReset());

test('a NUL in a reason, a note or a label is a 422 on that field, before core is asked', async () => {
  const cases: [Parameters<typeof callOperation>[0], Parameters<typeof callOperation>[1], string][] = [
    [modRemovePost, { caller: moderator, params: { id }, body: { reason: nul } }, 'body.reason'],
    [modLockPost, { caller: moderator, params: { id }, body: { reason: nul } }, 'body.reason'],
    [modBanPerson, { caller: moderator, params: { id, personId }, body: { reason: nul } }, 'body.reason'],
    [modAddModerator, { caller: moderator, params: { id, personId }, body: { reason: nul } }, 'body.reason'],
    [adminCreateBan, { caller: adminCaller(), body: { person: personId, reason: nul } }, 'body.reason'],
    [adminDeleteBan, { caller: adminCaller(), params: { person: personId }, body: { reason: nul } }, 'body.reason'],
    [adminActOnPeer, { caller: adminCaller(), params: { domain: 'lemmy.test', action: 'block' }, body: { reason: nul } }, 'body.reason'],
    [adminCreateInvite, { caller: adminCaller(), body: { label: nul, maxUses: 1 } }, 'body.label'],
    [adminAddBlocklist, { caller: adminCaller(), body: { sha256: 'a'.repeat(64), category: 'spam', reason: nul } }, 'body.reason'],
    [adminConfirmMedia, { caller: adminCaller(), params: { mediaId: id }, body: { note: nul } }, 'body.note'],
    [adminReleaseMedia, { caller: adminCaller(), params: { mediaId: id }, body: { note: nul } }, 'body.note'],
    [
      adminHoldMedia,
      { caller: adminCaller(), params: { mediaId: id }, body: { authority: 'afp', reference: nul, until: '2099-01-01T00:00:00.000Z' } },
      'body.reference',
    ],
  ];
  for (const [operation, input, path] of cases) {
    const answer = await callOperation(operation, input);
    expect([operation.path, answer]).toMatchObject([
      operation.path,
      { status: 422, body: { code: 'form.invalid', errors: [{ path, message: 'must be text without U+0000' }] } },
    ]);
  }
  expect(core.write).not.toHaveBeenCalled();
});
