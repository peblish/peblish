import type { ActorRef } from '@peblish/schema/views';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// The first paint, as a browser without scripts (or before hydration) gets it: no router, no
// loader data, so the hooks the panels use are stubbed.
vi.mock('../../../i18n/use-translate.ts', () => ({ useTranslate: () => ({ locale: 'en', t: (_area: string, key: string) => key }) }));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ invalidate: async () => {} }),
  useRouterState: ({ select }: { select: (state: { location: { searchStr: string } }) => string }) =>
    select({ location: { searchStr: '' } }),
}));
vi.mock('../-counts.ts', () => ({ loadBanCounts: async () => ({ posts: 0, comments: 0 }) }));

const { ProfileModerateTools } = await import('./content-moderate.tsx');

const actor = (name: string, kind: 'Person' | 'Group', n: number): ActorRef => ({
  id: `00000000-0000-7000-8000-00000000000${n}`,
  apId: `https://feddit.test/${name}`,
  kind,
  name,
  displayName: null,
  local: true,
  handle: name,
});

test('a profile ban with several moderated communities posts the community chosen in the native select', () => {
  const [technik, art] = [actor('technik', 'Group', 1), actor('art', 'Group', 2)];
  const html = renderToStaticMarkup(
    <ProfileModerateTools
      person={actor('tobi', 'Person', 3)}
      viewer={{ actorId: actor('mira', 'Person', 4).id, moderator: true, admin: false }}
      moderatedCommunities={[technik, art]}
      bannedFrom={[]}
      back="/u/tobi"
    />,
  );
  const form = html.match(/<form[^>]*>[\s\S]*?<\/form>/)?.[0] ?? '';
  // The select is the form's only `community` field, so whichever one is chosen is what is sent.
  expect(form.match(/name="community"/g)).toHaveLength(1);
  expect(form).toMatch(/<select[^>]*name="community"/);
  expect(form).not.toMatch(/<input[^>]*type="hidden"[^>]*name="community"/);
  // A ban has a length and needs a reason; Lift ban (below) has neither.
  expect(form).toMatch(/name="duration"/);
  expect(form).toMatch(/<textarea[^>]*required/);
});

test('a profile’s Lift ban among several communities posts the chosen one, with no ban length and an optional reason', () => {
  const [technik, art] = [actor('technik', 'Group', 1), actor('art', 'Group', 2)];
  const html = renderToStaticMarkup(
    <ProfileModerateTools
      person={actor('tobi', 'Person', 3)}
      viewer={{ actorId: actor('mira', 'Person', 4).id, moderator: true, admin: false }}
      moderatedCommunities={[technik, art]}
      bannedFrom={[technik, art]}
      back="/u/tobi"
      fallback
    />,
  );
  // Banned from both: Lift ban is the only form, and it stands in for the aside until the page hydrates.
  expect(html).toContain('mod-fallback');
  const forms = html.match(/<form[^>]*>[\s\S]*?<\/form>/g) ?? [];
  expect(forms).toHaveLength(1);
  const [form = ''] = forms;
  expect(form).toMatch(/<input[^>]*name="intent"[^>]*value="unban"|<input[^>]*value="unban"[^>]*name="intent"/);
  expect(form.match(/name="community"/g)).toHaveLength(1);
  expect(form).toMatch(/<select[^>]*name="community"/);
  expect(form).not.toMatch(/name="duration"/);
  expect(form).not.toMatch(/<textarea[^>]*required/);
});
