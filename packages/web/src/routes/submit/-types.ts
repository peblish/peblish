import type { MessageKey } from '../../i18n/translate.ts';

// The composer's data and its error codes, shared by the server (the loader, the form handler)
// and the browser. Plain data only: nothing here imports server code.

export const postTypes = ['text', 'link', 'image'] as const;
export type PostType = (typeof postTypes)[number];

/** A community the picker lists. Remote ones are those the person follows. */
export interface PickerCommunity {
  id: string;
  /** `name` for a local community, `name@host` for a remote one. */
  handle: string;
  displayName: string | null;
  local: boolean;
  /** Null where this instance does not know (a remote community). */
  subscribers: number | null;
  /** False when posting is restricted to moderators and the person is none. */
  canPost: boolean;
  restricted: boolean;
}

/** What the page beside the form shows about the chosen community. */
export interface CommunityPanel {
  id: string;
  handle: string;
  /** The community's page (its full rules and age policy). */
  href: string;
  /** The first lines of the sidebar text, as plain text. */
  summary: string | null;
  /** Local communities only: what the moderators ask posters to read first. */
  warning: string | null;
  rules: { title: string; html: string | null }[];
  /** Every post in it is marked sensitive. */
  sensitive: boolean;
  restricted: boolean;
  canPost: boolean;
}

/** The post being edited, as its author sees it. */
export interface EditTarget {
  id: string;
  community: string;
  title: string;
  /** Set for a link post. */
  url: string | null;
  bodyMd: string;
  sensitive: boolean;
}

/**
 * Everything typed into the form when the server refused it. Without JavaScript the refusal is a
 * redirect and the form is built again from this (-flash.ts keeps it for the viewer); the file of
 * an image post cannot come back.
 */
export interface Kept {
  /** A community id, or null when none was chosen. */
  community: string | null;
  type: PostType;
  title: string;
  url: string;
  body: string;
  alt: string;
  nsfw: boolean;
}

export type Unavailable = 'signed-out' | 'not-found' | 'not-author' | 'deleted' | 'removed' | 'gated';

export type ComposerData =
  | { status: 'unavailable'; reason: Unavailable }
  | {
      status: 'ready';
      /** The viewer's actor id: what browser-kept drafts are scoped to. */
      actorId: string;
      /** `@name@host`, for "Posting as". */
      me: string;
      communities: PickerCommunity[];
      /** More communities exist than the picker lists (200): the person's own follows and the chosen one are kept first. */
      pickerTruncated: boolean;
      /** The community chosen to start with, or null. */
      selected: string | null;
      panel: CommunityPanel | null;
      /** uploads.enabled: the Image type is offered only while it is on. */
      uploads: boolean;
      /** remote_media.enabled: while it is off a link post goes out without a preview, and the URL field says so. */
      previews: boolean;
      edit: EditTarget | null;
      /** What the form had when it was refused without JavaScript; it wins over the saved post and the empty form. */
      kept: Kept | null;
    };

/** The codes the composer has a message for: field problems, refusals a post can meet, and the web's own. */
export const composerErrors = [
  'community.required',
  'title.required',
  'title.too_long',
  'url.required',
  'url.invalid',
  'body.too_long',
  'image.required',
  'alt.too_long',
  'auth.required',
  'auth.email_unverified',
  'auth.actor_deleted',
  'community.posting_restricted',
  'community.banned',
  'community.removed',
  'community.deleted',
  'target.not_found',
  'target.deleted',
  'target.removed',
  'post.author_required',
  // Posting is paused for the site (posting.enabled off): the policy's refusal of the post.
  'site.disabled',
  // The web's own: uploads are switched off (uploads.enabled), core's site.disabled for the upload.
  'upload.disabled',
  'rate.limited',
  // The post limit (core posts/limit.ts): its messages say in how many minutes the next post can be made.
  'post.too_soon',
  'post.hourly_limit',
  'media.unsupported_type',
  'media.invalid_image',
  'media.too_large',
  // Lane SAFE's scan of an upload: the image matched (the uploader is not told why), or no scanner answered.
  'media.rejected',
  'media.scan_unavailable',
  // The web's own: text the database cannot store (a NUL, core's storable), refused before anything is fetched or stored.
  'text.nul',
  'generic',
  'network',
] as const;

export type ComposerError = (typeof composerErrors)[number];

const known: ReadonlySet<string> = new Set(composerErrors);

/** A code from the URL or the server, as one the composer has a message for. */
export function asComposerError(code: string | undefined | null): ComposerError | undefined {
  if (!code) return undefined;
  return known.has(code) ? (code as ComposerError) : 'generic';
}

/** The form control a code is about, so the message sits beside it. Null codes show above the buttons. */
export function errorField(code: ComposerError): 'community' | 'title' | 'url' | 'body' | 'image' | 'alt' | null {
  switch (code) {
    case 'community.required':
      return 'community';
    case 'title.required':
    case 'title.too_long':
      return 'title';
    case 'url.required':
    case 'url.invalid':
      return 'url';
    case 'body.too_long':
      return 'body';
    case 'alt.too_long':
      return 'alt';
    case 'image.required':
    case 'media.unsupported_type':
    case 'media.invalid_image':
    case 'media.too_large':
    case 'media.rejected':
    case 'media.scan_unavailable':
    case 'upload.disabled':
      return 'image';
    default:
      return null;
  }
}

/** Where a code's message lives: media refusals have theirs in the media catalogue (lane B2). */
export function errorMessageKey(
  code: ComposerError,
): { area: 'media'; key: MessageKey<'media'> } | { area: 'composer'; key: MessageKey<'composer'> } {
  switch (code) {
    case 'media.unsupported_type':
    case 'media.invalid_image':
    case 'media.too_large':
    case 'media.rejected':
    case 'media.scan_unavailable':
      return { area: 'media', key: `error.${code}` };
    case 'upload.disabled':
      return { area: 'media', key: 'error.upload.disabled' };
    default:
      return { area: 'composer', key: `error.${code}` };
  }
}
