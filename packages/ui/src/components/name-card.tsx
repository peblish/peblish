import { createContext, use, useEffect, useSyncExternalStore, type ComponentType, type ReactElement } from 'react';

// Hover cards on a community's or a person's name (a feed row's meta line, a comment's head): resting
// the pointer on the name, or focusing it by keyboard, opens a card about them. This module is what a
// row carries, kept small: the context a page fills, and NameCard, which leaves the name a plain link
// on the server, while the page hydrates, on a device without hover (a tap opens the page, as before)
// and wherever no page supplied cards. Otherwise it loads Mux's PreviewTrigger around the link
// (name-card-preview.tsx) once per page; the card's content is the page's own (NameCards.Card),
// which loads its parts when a card first opens.

/**
 * What a card is about. A person's card carries the post (and comment) it was opened from, whose community
 * Ban is about, the handle of that community where the row knows it (the page's NameCards fills it in
 * otherwise), and whether the row shows the person's Mod badge there.
 */
export type NameCardTarget =
  | { kind: 'community'; handle: string }
  | {
      kind: 'person';
      handle: string;
      post?: string | undefined;
      comment?: string | undefined;
      community?: string | undefined;
      moderator?: boolean | undefined;
    };

/** What an open card's content may ask of the card around it. */
export interface NameCardControl {
  /** Closes the card (Report, Block), which does not reopen while it fades out. */
  close: () => void;
}

export interface NameCards {
  /** The card's accessible name, "About !news@feddit.test". An empty one leaves the plain link. */
  label: (target: NameCardTarget) => string;
  /** The open card's content. It mounts when the card opens and unmounts when it closes. */
  Card: ComponentType<{ target: NameCardTarget; control: NameCardControl }>;
}

/** The page's cards. Without a provider every name stays a plain link. */
export const NameCardsContext = createContext<NameCards | null>(null);

const hoverQuery = '(hover: hover)';
function subscribeHover(listener: () => void) {
  const query = window.matchMedia(hoverQuery);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/** True once hydrated on a device whose main pointer can hover; false on the server and while hydrating. */
export function useCanHover(): boolean {
  return useSyncExternalStore(
    subscribeHover,
    () => window.matchMedia(hoverQuery).matches,
    () => false,
  );
}

// The PreviewTrigger module, asked for once per page by the first name that can open a card. Loaded by
// hand rather than with React.lazy: a chunk that fails to load (a tab left open across a deploy) leaves
// every name a plain link instead of throwing to the page's error boundary.
type PreviewModule = typeof import('./name-card-preview.tsx');
let preview: PreviewModule | null = null;
let asked = false;
const previewListeners = new Set<() => void>();
function loadPreview() {
  if (asked) return;
  asked = true;
  import('./name-card-preview.tsx').then(
    (module) => {
      preview = module;
      for (const listener of previewListeners) listener();
    },
    () => undefined,
  );
}
function subscribePreview(listener: () => void) {
  previewListeners.add(listener);
  return () => void previewListeners.delete(listener);
}

/**
 * A name that opens a card: `children` is the name's link, which stays exactly as it is wherever the
 * card cannot open. PreviewTrigger refuses to render without an accessible name, so a target without
 * a label keeps the plain link rather than take the row down.
 */
export function NameCard({ target, children }: { target: NameCardTarget; children: ReactElement }) {
  const cards = use(NameCardsContext);
  const canHover = useCanHover();
  const label = cards && canHover ? cards.label(target).trim() : '';
  useEffect(() => {
    if (label) loadPreview();
  }, [label]);
  const module = useSyncExternalStore(
    subscribePreview,
    () => preview,
    () => null,
  );
  if (!cards || !label || !module) return children;
  const Preview = module.default;
  return (
    <Preview target={target} label={label} cards={cards}>
      {children}
    </Preview>
  );
}
