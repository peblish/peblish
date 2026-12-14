import { renderToString } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';

// The bell's server markup, as a browser without scripts (or before hydration) gets it: a form that posts,
// Mux's spinner in the icon's place while a change is on its way, and no press mark until the icon is back,
// so a followed thread does not ring as it loads. Then the pending state's minimum, on fake timers.
vi.mock('../../../i18n/use-translate.ts', () => ({ useTranslate: () => ({ locale: 'en', t: (_area: string, key: string) => key }) }));

const { FollowBellButton, MIN_PENDING_MS, followPress } = await import('./follow-thread.tsx');
const postId = '00000000-0000-7000-8000-000000000100';
const button = (html: string) => /<button[^>]*>/.exec(html)?.[0] ?? '';

afterEach(() => {
  followPress.refused(postId);
  followPress.left(postId);
  vi.useRealTimers();
});

test('a followed bell loads pressed and still: no press mark to ring it', () => {
  const html = renderToString(<FollowBellButton postId={postId} on pending={false} />);
  expect(html).toContain(`action="/notifications?intent=unwatch&amp;post=${postId}"`);
  expect(button(html)).toContain('aria-pressed="true"');
  expect(button(html)).toContain('data-state="on"');
  expect(button(html)).not.toContain('data-changed');
});

test('a press marks the bell with what it asked for once the spinner gives way', () => {
  expect(button(renderToString(<FollowBellButton postId={postId} on pending={false} changed />))).toContain('data-changed="on"');
  expect(button(renderToString(<FollowBellButton postId={postId} on={false} pending={false} changed={false} />))).toContain(
    'data-changed="off"',
  );
  expect(button(renderToString(<FollowBellButton postId={postId} on pending changed />))).not.toContain('data-changed');
});

test('on its way the bell is busy and shows Mux’s spinner in its icon’s place', () => {
  const html = renderToString(<FollowBellButton postId={postId} on pending />);
  expect(button(html)).toContain('aria-busy="true"');
  expect(html).toContain('muxui-button__spinner');
  expect(html).toContain('visibility:hidden');
});

test('a quick save keeps the bell pending for the minimum from the press', () => {
  vi.useFakeTimers();
  followPress.start(postId, true);
  expect(followPress.wanted(postId)).toBe(true);
  vi.advanceTimersByTime(100);
  followPress.saved(postId, true);
  vi.advanceTimersByTime(MIN_PENDING_MS - 101);
  expect(followPress.pending(postId)).toBe(true);
  vi.advanceTimersByTime(1);
  expect(followPress.pending(postId)).toBe(false);
  // The saved state shows until the page's data agrees, then the page's data is what shows.
  expect(followPress.wanted(postId)).toBe(true);
  followPress.agreed(postId, false);
  expect(followPress.wanted(postId)).toBe(true);
  followPress.agreed(postId, true);
  expect(followPress.wanted(postId)).toBeUndefined();
});

test('a slow save, or a slow refusal, ends the pending state as it answers, with no time added', () => {
  vi.useFakeTimers();
  followPress.start(postId, false);
  vi.advanceTimersByTime(MIN_PENDING_MS + 500);
  expect(followPress.pending(postId)).toBe(true);
  followPress.saved(postId, false);
  expect(followPress.pending(postId)).toBe(false);
  followPress.start(postId, true);
  vi.advanceTimersByTime(MIN_PENDING_MS + 500);
  followPress.refused(postId);
  expect(followPress.pending(postId)).toBe(false);
  expect(followPress.wanted(postId)).toBeUndefined();
});

test('leaving the post ends its minimum, so no pending state reaches another post or a return to it', () => {
  vi.useFakeTimers();
  followPress.start(postId, true);
  followPress.saved(postId, true);
  expect(followPress.pending(postId)).toBe(true);
  followPress.left(postId);
  expect(followPress.pending(postId)).toBe(false);
  expect(followPress.wanted(postId)).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});
