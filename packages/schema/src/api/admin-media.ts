import { type } from 'arktype';
import { PersonRef } from './refs.ts';
import { Id, Page, Timestamp } from './wire.ts';

// /api/v1/admin/media: the scanner's state, the quarantine review and the blocklist of image
// hashes. Facts about images only, never an image or a link to one.

const HoldAuthority = type("'afp' | 'ncmec' | 'nca'");

export const MediaOverview = type({
  scanner: { kind: "'provider' | 'local-only' | 'none'", providers: 'string[]' },
  uploadsEnabled: 'boolean',
  remoteMediaEnabled: 'boolean',
  /** Days an undecided quarantine waits before the image is blocked. */
  undecidedPurgeDays: 'number.integer >= 0',
  counts: {
    quarantined: 'number.integer >= 0',
    failed24h: 'number.integer >= 0',
    blocked: 'number.integer >= 0',
    hashes: 'number.integer >= 0',
    evidence: 'number.integer >= 0',
  },
  /** The latest failed scans. */
  failed: type({ mediaId: Id, uploader: PersonRef.or('null'), at: Timestamp, reason: 'string' }).array(),
  /** Decided incidents and held ones. */
  evidence: type({
    id: Id,
    mediaId: Id,
    manifestSha256: 'string',
    status: "'open' | 'confirmed' | 'released'",
    decidedAt: Timestamp.or('null'),
    decidedBy: PersonRef.or('null'),
    /** The image's stored bytes now: held, purged, kept (clean) or waiting. */
    bytes: "'held' | 'purged' | 'kept' | 'waiting'",
    holdAuthority: HoldAuthority.or('null'),
    holdReference: 'string | null',
    holdUntil: Timestamp.or('null'),
    retainUntil: Timestamp.or('null'),
    /** Facts about the image as JSON text. */
    manifest: 'string',
  }).array(),
});

export const QuarantinedImage = type({
  mediaId: Id,
  evidenceId: Id,
  sha256: 'string | null',
  mimeType: 'string | null',
  byteSize: 'number.integer >= 0 | null',
  uploader: PersonRef.or('null'),
  /** 'Blocklist' or the scanning provider. */
  source: 'string',
  classification: 'string',
  matchType: "'exact' | 'near' | null",
  uploadedAt: Timestamp,
  quarantinedAt: Timestamp,
  /** Posts that still show the image. */
  livePosts: type({ id: Id, title: 'string' }).array(),
  holdAuthority: HoldAuthority.or('null'),
  holdReference: 'string | null',
  holdUntil: Timestamp.or('null'),
  /** An AFP hold in force keeps the bytes and stops the automatic block. */
  bytesHeld: 'boolean',
  /** When the image is blocked unless decided or held first. */
  blocksAt: Timestamp,
});

/** A page of the quarantined images waiting for a decision, newest first. */
export const QuarantineList = Page(QuarantinedImage);

export const MediaParams = type({ '+': 'reject', mediaId: Id });

export const ConfirmBody = type({ '+': 'reject', 'removePosts?': 'boolean', 'note?': 'string <= 500' });
export const ConfirmResult = type({ removedPosts: 'number.integer >= 0', refusedPosts: 'number.integer >= 0' });

/** A release needs a note, as the review form requires one. */
export const ReleaseBody = type({ '+': 'reject', note: type(/\S/).and('string <= 500') });

export const HoldBody = type({ '+': 'reject', authority: HoldAuthority, reference: type(/\S/).and('string <= 200'), until: Timestamp });

export const blockCategories = ['csam', 'intimate_image', 'violent', 'spam', 'other'] as const;

export const BlockedHash = type({
  id: Id,
  sha256: 'string',
  category: type.enumerated(...blockCategories),
  reason: 'string | null',
  addedAt: Timestamp,
  addedBy: PersonRef.or('null'),
});

export const BlocklistView = type({ items: BlockedHash.array() });

export const BlocklistAddBody = type({
  '+': 'reject',
  sha256: /^[0-9a-fA-F]{64}$/,
  category: type.enumerated(...blockCategories),
  'reason?': 'string <= 500',
});

export const BlocklistAdded = type({ entry: BlockedHash, quarantined: 'number.integer >= 0' });

export const BlocklistParams = type({ '+': 'reject', id: Id });
