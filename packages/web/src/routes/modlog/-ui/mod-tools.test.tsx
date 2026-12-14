import type { ActorRef } from '@peblish/schema/views';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import type { ContentActionProps, ProfileActionProps } from '../../-actions/props.ts';

// The builders (which forms a viewer gets and how the address names them), and the rail panel's first paint.
vi.mock('../../../i18n/use-translate.ts', () => ({ useTranslate: () => ({ locale: 'en', t: (_area: string, key: string) => key }) }));
vi.mock('../-counts.ts', () => ({ loadBanCounts: async () => ({ posts: 0, comments: 0 }) }));

const { contentModForms, ModRailPanel, profileModForms } = await import('./mod-tools.tsx');

const t = ((_area: string, key: string) => key) as Parameters<typeof contentModForms>[0];
const actor = (id: string, kind: ActorRef['kind'] = 'Person') => ({ id, kind, handle: id, displayName: null }) as ActorRef;
const content = (change: Partial<ContentActionProps> = {}, viewer: Partial<ContentActionProps['viewer']> = {}): ContentActionProps => ({
  target: { kind: 'post', id: 'p1' },
  author: actor('author'),
  community: actor('room', 'Group'),
  removed: false,
  deleted: false,
  viewer: { actorId: 'mod', moderator: true, admin: false, ...viewer },
  back: '/post/p1',
  ...change,
});
const intents = (props: ContentActionProps) => contentModForms(t, 'post', props).map((form) => form.intent);

test('a post’s or comment’s forms follow the moderator’s rules', () => {
  expect(intents(content({}, { moderator: false }))).toEqual([]);
  expect(intents(content({}, { moderator: false, admin: true }))).toEqual(['remove', 'ban']);
  expect(intents(content({ removed: true }))).toEqual(['restore', 'ban']);
  // A deleted post keeps only the ban; one's own post, or a group's, only the removal.
  expect(intents(content({ deleted: true }))).toEqual(['ban']);
  expect(intents(content({ author: actor('mod') }))).toEqual(['remove']);
  expect(intents(content({ author: actor('bot', 'Group') }))).toEqual(['remove']);
  expect(intents(content({ deleted: true, author: actor('mod') }))).toEqual([]);
});

test('a post’s pins: in its community where this server hosts it, to Home for an admin, the one set offered to take off', () => {
  const hosted = { ...actor('room', 'Group'), local: true };
  const pins = { community: false, home: false };
  expect(intents(content({ community: hosted, pins }))).toEqual(['remove', 'pin', 'ban']);
  expect(intents(content({ community: hosted, pins }, { moderator: false, admin: true }))).toEqual(['remove', 'pin', 'site_pin', 'ban']);
  expect(intents(content({ community: hosted, pins: { community: true, home: true } }, { admin: true }))).toEqual([
    'remove',
    'unpin',
    'site_unpin',
    'ban',
  ]);
  // A peer's community is pinned on its own server; an admin still pins its post to Home.
  expect(intents(content({ pins }, { admin: true }))).toEqual(['remove', 'site_pin', 'ban']);
  // A removed or deleted post takes no pin; a comment never has one; a member sees none of it.
  expect(intents(content({ community: hosted, pins, removed: true }, { admin: true }))).toEqual(['restore', 'ban']);
  expect(intents(content({ community: hosted, pins, deleted: true }, { admin: true }))).toEqual(['ban']);
  expect(contentModForms(t, 'comment', content({ community: hosted, pins })).map((form) => form.intent)).toEqual(['remove', 'ban']);
  expect(intents(content({ community: hosted, pins }, { moderator: false }))).toEqual([]);
  const [, pin, home] = contentModForms(t, 'post', content({ community: hosted, pins: { community: true, home: false } }, { admin: true }));
  expect(pin).toMatchObject({ panel: 'pin:p1', id: 'mod-pin-p1', label: 'panel.unpin.label', fields: { id: 'p1' } });
  expect(home).toMatchObject({ panel: 'site_pin:p1', id: 'mod-site_pin-p1', label: 'panel.site_pin.label', fields: { id: 'p1' } });
});

test('a post’s lock: beside the pins, where this server hosts its community, for a moderator or an admin, public and without a reason', () => {
  const hosted = { ...actor('room', 'Group'), local: true };
  const pins = { community: false, home: false };
  expect(intents(content({ community: hosted, pins, locked: false }))).toEqual(['remove', 'lock', 'pin', 'ban']);
  expect(intents(content({ community: hosted, pins, locked: true }, { moderator: false, admin: true }))).toEqual([
    'remove',
    'unlock',
    'pin',
    'site_pin',
    'ban',
  ]);
  // A member sees none of it; a peer's community is locked on its own server; a removed or deleted post takes no lock; a comment never has one.
  expect(intents(content({ community: hosted, locked: false }, { moderator: false }))).toEqual([]);
  expect(intents(content({ locked: false }, { admin: true }))).toEqual(['remove', 'ban']);
  expect(intents(content({ community: hosted, locked: true, removed: true }))).toEqual(['restore', 'ban']);
  expect(intents(content({ community: hosted, locked: true, deleted: true }))).toEqual(['ban']);
  expect(contentModForms(t, 'comment', content({ community: hosted, locked: false })).map((form) => form.intent)).toEqual([
    'remove',
    'ban',
  ]);
  const [, lock] = contentModForms(t, 'post', content({ community: hosted, locked: false }));
  expect(lock).toMatchObject({
    panel: 'lock:p1',
    id: 'mod-lock-p1',
    label: 'panel.lock.label',
    title: 'panel.lock.label',
    submit: 'panel.submit.lock',
    fields: { id: 'p1', public: 'on' },
  });
  expect(renderToStaticMarkup(lock!.body)).toContain('panel.lock.note');
});

test('the address names a content form by its target and a ban by its person, each with the fragment of its target', () => {
  const [remove, ban] = contentModForms(t, 'comment', content({ target: { kind: 'comment', id: 'c1' } }));
  expect(remove).toMatchObject({
    panel: 'content:c1',
    id: 'mod-content-c1',
    label: 'panel.remove.comment',
    fields: { kind: 'comment', id: 'c1' },
  });
  expect(ban).toMatchObject({
    panel: 'ban:author',
    id: 'mod-ban-c1',
    label: 'panel.ban.author',
    fields: { community: 'room', person: 'author' },
  });
});

test('a profile’s forms: a community ban for a moderator, the instance ban for an admin, never on oneself', () => {
  const props = (change: Partial<ProfileActionProps> = {}): ProfileActionProps => ({
    person: actor('tobi'),
    viewer: { actorId: 'mod', moderator: true, admin: false },
    moderatedCommunities: [actor('rust', 'Group')],
    bannedFrom: [],
    back: '/u/tobi',
    ...change,
  });
  expect(profileModForms(t, props()).map((form) => [form.panel, form.id, form.fields])).toEqual([
    ['ban:tobi', 'mod-ban-tobi', { community: 'rust', person: 'tobi' }],
  ]);
  // With several the picker is the community field.
  expect(profileModForms(t, props({ moderatedCommunities: [actor('rust', 'Group'), actor('art', 'Group')] }))[0]?.fields).toEqual({
    person: 'tobi',
  });
  const admin = props({ moderatedCommunities: [], viewer: { actorId: 'mod', moderator: false, admin: true } });
  expect(profileModForms(t, admin).map((form) => [form.panel, form.id])).toEqual([['site_ban:tobi', 'mod-site_ban-tobi']]);
  expect(profileModForms(t, props({ person: actor('mod') }))).toEqual([]);
  expect(profileModForms(t, props({ moderatedCommunities: [] }))).toEqual([]);
});

test('a profile’s Lift ban: named for one community, picked among several, and no Ban where the person is banned already', () => {
  const props = (change: Partial<ProfileActionProps> = {}): ProfileActionProps => ({
    person: actor('tobi'),
    viewer: { actorId: 'mod', moderator: true, admin: false },
    moderatedCommunities: [actor('rust', 'Group'), actor('art', 'Group')],
    bannedFrom: [actor('rust', 'Group')],
    back: '/u/tobi',
    ...change,
  });
  // Banned from rust: Ban offers art alone, Lift ban rust alone.
  expect(profileModForms(t, props()).map((form) => [form.intent, form.panel, form.id, form.label, form.fields])).toEqual([
    ['ban', 'ban:tobi', 'mod-ban-tobi', 'panel.ban.community', { community: 'art', person: 'tobi' }],
    ['unban', 'unban:tobi', 'mod-unban-tobi', 'panel.unban.community', { community: 'rust', person: 'tobi' }],
  ]);
  // Banned from both: no Ban, and the picker is Lift ban's community field.
  const both = profileModForms(t, props({ bannedFrom: [actor('rust', 'Group'), actor('art', 'Group')] }));
  expect(both.map((form) => [form.intent, form.label, form.fields])).toEqual([['unban', 'panel.unban.aCommunity', { person: 'tobi' }]]);
  // An admin may lift where they moderate nothing; the instance ban stays theirs.
  const admin = props({ moderatedCommunities: [], viewer: { actorId: 'boss', moderator: false, admin: true } });
  expect(profileModForms(t, admin).map((form) => form.intent)).toEqual(['unban', 'site_ban']);
  expect(profileModForms(t, props({ person: actor('mod') }))).toEqual([]);
});

test('the rail panel draws a form as a button and a link as a link, each with the class mod.css hides or keeps without scripts', () => {
  const [remove] = contentModForms(t, 'post', content());
  const html = renderToStaticMarkup(
    <ModRailPanel items={[remove!, { id: 'modlog', label: 'Modlog', href: '/modlog/room' }]} onOpen={() => {}} />,
  );
  expect(html).toMatch(/<button[^>]*class="[^"]*mod-rail__open[^"]*"[^>]*>/);
  expect(html).toMatch(
    /<a[^>]*class="[^"]*mod-rail__link[^"]*"[^>]*href="\/modlog\/room"|<a[^>]*href="\/modlog\/room"[^>]*class="[^"]*mod-rail__link/,
  );
});
