import type { MediaOverview } from '@peblish/core/mediascan/overview';
import { beforeEach, expect, test, vi } from 'vitest';
import { callOperation } from '../testing.ts';
import { adminCaller, expectScopes, memberCaller, refusal, refusedUnlessAdmin } from './_admin-testing.ts';
import { operation as addBlocklist } from './admin-add-blocklist.ts';
import { operation as confirmMedia } from './admin-confirm-media.ts';
import { operation as getMedia } from './admin-get-media.ts';
import { operation as holdMedia } from './admin-hold-media.ts';
import { operation as listBlocklist } from './admin-list-blocklist.ts';
import { operation as listQuarantine } from './admin-list-quarantine.ts';
import { operation as releaseMedia } from './admin-release-media.ts';
import { operation as removeBlocklist } from './admin-remove-blocklist.ts';

const core = vi.hoisted(() => ({
  overview: vi.fn(),
  quarantine: vi.fn(),
  hash: vi.fn(),
  confirm: vi.fn(),
  release: vi.fn(),
  hold: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@peblish/core/mediascan/overview', () => ({
  mediaOverview: core.overview,
  pageQuarantine: core.quarantine,
  readBlockedHash: core.hash,
}));
vi.mock('@peblish/core/mediascan/review', () => ({
  confirmQuarantined: core.confirm,
  releaseQuarantined: core.release,
  holdQuarantined: core.hold,
}));
vi.mock('@peblish/core/mediascan/list', async (original) => ({
  ...(await original<typeof import('@peblish/core/mediascan/list')>()),
  addToBlocklist: core.add,
  removeFromBlocklist: core.remove,
}));

const mediaId = '019a0000-0000-7000-8000-0000000000c8';
const entryId = '019a0000-0000-7000-8000-0000000000c9';
const uploader = { id: '019a0000-0000-7000-8000-0000000000a3', handle: '@kim@feddit.test', local: true };
const sha256 = 'a'.repeat(64);
const overview: MediaOverview = {
  scanner: { kind: 'local-only', providers: [] },
  uploadsEnabled: true,
  remoteMediaEnabled: true,
  undecidedPurgeDays: 30,
  counts: { quarantined: 1, failed24h: 0, blocked: 0, hashes: 1, evidence: 0 },
  quarantine: [
    {
      mediaId,
      evidenceId: '019a0000-0000-7000-8000-0000000000ca',
      sha256,
      mimeType: 'image/png',
      byteSize: 1024,
      uploader,
      source: 'Blocklist',
      classification: 'csam',
      matchType: 'exact',
      uploadedAt: '2026-12-01T10:00:00.000Z',
      quarantinedAt: '2026-12-01T10:00:01.000Z',
      livePosts: [],
      holdAuthority: null,
      holdReference: null,
      holdUntil: null,
      bytesHeld: false,
      blocksAt: '2026-12-31T10:00:01.000Z',
    },
  ],
  failed: [],
  hashes: [{ id: entryId, sha256, category: 'csam', reason: null, addedAt: '2026-12-01T09:00:00.000Z', addedBy: null }],
  evidence: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  core.overview.mockImplementation(refusedUnlessAdmin(overview));
  const position = { at: '2026-12-01 10:00:01.000123+00', id: '019a0000-0000-7000-8000-0000000000ca' };
  core.quarantine.mockImplementation(refusedUnlessAdmin({ quarantine: overview.quarantine.map((row) => ({ ...row, position })) }));
  core.hash.mockImplementation(refusedUnlessAdmin({ hash: overview.hashes[0] }));
  core.confirm.mockImplementation(refusedUnlessAdmin({ removedPosts: 1, refusedPosts: 0 }));
  core.release.mockImplementation(refusedUnlessAdmin({}));
  core.hold.mockImplementation(refusedUnlessAdmin({}));
  core.add.mockImplementation(refusedUnlessAdmin({ entryId, quarantined: 1 }));
  core.remove.mockImplementation(refusedUnlessAdmin({}));
});

test('reading needs admin:read and every review and blocklist change admin:media', async () => {
  await expectScopes(
    [getMedia, listQuarantine, listBlocklist],
    [confirmMedia, releaseMedia, holdMedia, addBlocklist, removeBlocklist],
    'admin:media',
  );
});

test('the overview, the quarantine with people as refs, and the blocklist', async () => {
  expect(await callOperation(getMedia, { caller: adminCaller() })).toMatchObject({ status: 200, body: { counts: { quarantined: 1 } } });
  expect(await callOperation(listQuarantine, { caller: adminCaller(), query: { limit: '10' } })).toMatchObject({
    status: 200,
    body: { items: [{ mediaId, uploader: { handle: 'kim@feddit.test', local: true } }], nextCursor: null },
  });
  expect(core.quarantine).toHaveBeenLastCalledWith(expect.anything(), { after: null, limit: 10 });
  expect(await callOperation(listBlocklist, { caller: adminCaller() })).toMatchObject({
    status: 200,
    body: { items: [{ id: entryId, sha256 }] },
  });
});

test('a caller who is not an admin now is refused before the operation runs', async () => {
  expect(await callOperation(listQuarantine, { caller: memberCaller() })).toMatchObject(refusal('auth.admin_required', 403));
  expect(await callOperation(confirmMedia, { caller: memberCaller(), params: { mediaId }, body: {} })).toMatchObject(
    refusal('auth.admin_required', 403),
  );
});

test('the review actions pass the image and their inputs to core', async () => {
  const confirmed = await callOperation(confirmMedia, { caller: adminCaller(), params: { mediaId }, body: { removePosts: true } });
  expect(confirmed).toMatchObject({ status: 200, body: { removedPosts: 1, refusedPosts: 0 } });
  expect(core.confirm).toHaveBeenCalledWith(expect.objectContaining({ siteRole: 'admin' }), { mediaId, removePosts: true, note: null });
  expect((await callOperation(releaseMedia, { caller: adminCaller(), params: { mediaId }, body: { note: 'False match' } })).status).toBe(
    204,
  );
  const until = '2027-06-30T23:59:59.000Z';
  const held = await callOperation(holdMedia, {
    caller: adminCaller(),
    params: { mediaId },
    body: { authority: 'afp', reference: 'R-1', until },
  });
  expect(held.status).toBe(204);
  expect(core.hold).toHaveBeenCalledWith(expect.anything(), { mediaId, authority: 'afp', reference: 'R-1', until: new Date(until) });
});

test('a release needs a note and a hold a known authority, as the review form requires', async () => {
  expect(await callOperation(releaseMedia, { caller: adminCaller(), params: { mediaId }, body: { note: ' ' } })).toMatchObject(
    refusal('form.invalid', 422),
  );
  const body = { authority: 'fbi', reference: 'R-1', until: '2027-06-30T23:59:59.000Z' };
  expect(await callOperation(holdMedia, { caller: adminCaller(), params: { mediaId }, body })).toMatchObject(refusal('form.invalid', 422));
  expect(core.release).not.toHaveBeenCalled();
  expect(core.hold).not.toHaveBeenCalled();
});

test('a hash is added with 201 and its entry, refused when it is not a SHA-256, and removed with 204', async () => {
  const added = await callOperation(addBlocklist, { caller: adminCaller(), body: { sha256, category: 'csam' } });
  expect(added).toMatchObject({ status: 201, body: { entry: { id: entryId }, quarantined: 1 } });
  expect(core.hash).toHaveBeenCalledWith(expect.anything(), entryId);
  expect(core.overview).not.toHaveBeenCalled();
  for (const body of [
    { sha256: 'abc', category: 'csam' },
    { sha256, category: 'gore' },
  ]) {
    expect(await callOperation(addBlocklist, { caller: adminCaller(), body })).toMatchObject(refusal('form.invalid', 422));
  }
  expect((await callOperation(removeBlocklist, { caller: adminCaller(), params: { id: entryId } })).status).toBe(204);
});
