import { IconButton } from '@peblish/ui/components/icon-button';
import { BellIcon, BellRingIcon } from '@peblish/ui/components/icons';
import { Text } from '@peblish/ui/components/text';
import { useToast } from '@peblish/ui/components/toast';
import { Tooltip } from '@peblish/ui/components/tooltip';
import { useRouter } from '@tanstack/react-router';
import { type } from 'arktype';
import { useEffect, useState, useSyncExternalStore, type AnimationEvent, type FormEvent } from 'react';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { watchAction } from '../../notifications/-search.ts';

// Follow thread on the post page (Commons' Thread.tsx FollowBell; lane f-notify): the bell in the view
// header, the thread's one control for it. The bell is a plain form, so it follows and unfollows without
// scripts (the inbox's endpoint answers 303 back to the post); once hydrated a press changes it by fetch,
// shows Mux's pending spinner until it is saved (for a second at least), goes back on a refusal (with a
// toast), and says it politely once it is saved. A press also marks the bell with the state it asked for
// (`data-changed`) once the spinner gives way, so post.css rings the bell on a follow and settles it on an
// unfollow as it shows again: only on a press, never as the page loads or moves to another post.

/** How long the spinner shows at least, from the press: a quicker save would only flicker it. */
export const MIN_PENDING_MS = 1000;

/** The state a press asked for, by post, until the server answers: what the bell is meanwhile. */
const asked = new Map<string, boolean>();
/** Posts whose asked state is saved and shows until the page's reloaded data agrees (see `useFollowThread`). */
const saved = new Set<string>();
/** The timer, by post, that ends the spinner's minimum. */
const held = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const notify = () => {
  for (const listener of listeners) listener();
};

/**
 * The bell's pending state, by post: a press starts it, asking for a state and holding the spinner for
 * MIN_PENDING_MS; it ends once the server has answered (`saved` or `refused`) and the minimum is over, or
 * at once when the bell leaves the post (`left`), so it never reaches another post.
 */
export const followPress = {
  pending: (postId: string) => (asked.has(postId) && !saved.has(postId)) || held.has(postId),
  wanted: (postId: string) => asked.get(postId),
  start(postId: string, watching: boolean) {
    asked.set(postId, watching);
    saved.delete(postId);
    clearTimeout(held.get(postId));
    held.set(
      postId,
      setTimeout(() => {
        held.delete(postId);
        notify();
      }, MIN_PENDING_MS),
    );
    notify();
  },
  /** The server has `watching`: shown until the page's data says so too (`agreed`). */
  saved(postId: string, watching: boolean) {
    asked.set(postId, watching);
    saved.add(postId);
    notify();
  },
  /** Refused: back to the page's data at once. */
  refused(postId: string) {
    asked.delete(postId);
    notify();
  },
  agreed(postId: string, watching: boolean) {
    if (!saved.has(postId) || asked.get(postId) !== watching) return;
    asked.delete(postId);
    saved.delete(postId);
    notify();
  },
  left(postId: string) {
    clearTimeout(held.get(postId));
    if (saved.delete(postId)) asked.delete(postId);
    held.delete(postId);
    notify();
  },
};

const Answer = type({ ok: 'true', watching: 'boolean' }).or({ error: 'string' });

/** The post's follow state for the bell: what is shown, whether a change is on its way, what was said, what a press asked for, and the change itself. */
export function useFollowThread(postId: string, watching: boolean) {
  const { t } = useTranslate();
  const router = useRouter();
  const toast = useToast();
  const wanted = useSyncExternalStore(
    subscribe,
    () => followPress.wanted(postId),
    () => undefined,
  );
  const pending = useSyncExternalStore(
    subscribe,
    () => followPress.pending(postId),
    () => false,
  );
  // The spinner's minimum belongs to this post: leaving it (unmounted, or the page reused for another) ends it.
  useEffect(() => () => followPress.left(postId), [postId]);
  // The router renders its reloaded data a moment after invalidate() resolves: the saved state shows until
  // then, so the old icon never flashes between the spinner and the ring. Every render, as it is a lookup.
  useEffect(() => followPress.agreed(postId, watching));
  // By post: the page is reused from one post to the next, and what was said about one is not the other's.
  const [said, setSaid] = useState<{ postId: string; text: string } | null>(null);
  // What the last press asked for, by post as `said` is, until its animation ends.
  const [pressed, setPressed] = useState<{ postId: string; on: boolean } | null>(null);
  async function change(next: boolean) {
    if (followPress.pending(postId)) return;
    followPress.start(postId, next);
    setPressed({ postId, on: next });
    setSaid(null);
    let answer: typeof Answer.infer | { error: string };
    try {
      const response = await fetch(watchAction(next ? 'watch' : 'unwatch', postId), {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
        body: '',
      });
      const read = Answer(await response.json());
      answer = read instanceof type.errors ? { error: 'generic' } : read;
    } catch {
      answer = { error: 'network' };
    }
    if ('ok' in answer) {
      await router.invalidate();
      setSaid({ postId, text: t('watches', answer.watching ? 'status.on' : 'status.off') });
      followPress.saved(postId, answer.watching);
    } else {
      // Back as it was, with nothing to ring; a slow refusal adds no time, as the minimum runs from the press.
      setPressed(null);
      toast.add(t('watches', 'error'), { variant: 'danger' });
      followPress.refused(postId);
    }
  }
  return {
    on: wanted ?? watching,
    pending,
    said: said?.postId === postId ? said.text : '',
    changed: pressed?.postId === postId ? pressed.on : undefined,
    settled: () => setPressed(null),
    change,
  };
}

/** What useFollowThread hands the bell. */
export type FollowThread = ReturnType<typeof useFollowThread>;

/**
 * The bell in the post's view header: a toggle (aria-pressed) whose name stays "Follow thread", with a
 * tooltip saying what following does, in a form that posts without scripts. `pending` marks it busy, and
 * Mux's spinner takes the icon's place (a press there does nothing); `said` is the polite status once a
 * change is saved; `changed` is what a press asked for, marked once the icon is back so post.css animates it
 * where it shows while it agrees with `on`, and `onSettled` clears it.
 */
export function FollowBellButton({
  postId,
  on,
  pending,
  said = '',
  changed,
  onSubmit,
  onSettled,
}: {
  postId: string;
  on: boolean;
  pending: boolean;
  said?: string;
  changed?: boolean | undefined;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  onSettled?: () => void;
}) {
  const { t } = useTranslate();
  // Only the bell's own animations (post.css): the tooltip's, from its portal, bubble here through React too.
  const settle = (event: AnimationEvent) => {
    if (event.animationName.startsWith('post-bell-')) onSettled?.();
  };
  return (
    <form
      method="post"
      action={watchAction(on ? 'unwatch' : 'watch', postId)}
      onSubmit={onSubmit}
      onAnimationEnd={settle}
      className="post-follow"
    >
      <Tooltip
        content={t('watches', 'follow.note')}
        trigger={
          <IconButton
            type="submit"
            variant="ghost"
            aria-label={t('watches', 'follow')}
            aria-pressed={on}
            pending={pending}
            aria-busy={pending || undefined}
            data-state={on ? 'on' : 'off'}
            data-changed={pending || changed === undefined ? undefined : changed ? 'on' : 'off'}
          >
            {on ? <BellRingIcon aria-hidden="true" /> : <BellIcon aria-hidden="true" />}
          </IconButton>
        }
      />
      <Text as="span" role="status" className="pb-sr">
        {said}
      </Text>
    </form>
  );
}

/** The bell, live: a press changes the follow at once, by fetch once hydrated, and rings or settles it. */
export function FollowBell({ postId, follow }: { postId: string; follow: FollowThread }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void follow.change(!follow.on);
  };
  return (
    <FollowBellButton
      postId={postId}
      on={follow.on}
      pending={follow.pending}
      said={follow.said}
      changed={follow.changed}
      onSubmit={submit}
      onSettled={follow.settled}
    />
  );
}
