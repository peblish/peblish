import { parseSort } from '@peblish/core/comments/sort';
import { threadFacts } from '@peblish/core/posts/facts';
import { readPost, type Viewer } from '@peblish/core/posts/read';
import type { PostView } from '@peblish/schema/views';
import { avatarInitial } from '@peblish/ui/components/avatar-initial.ts';
import { neutraliseBidi } from '@peblish/ui/components/handle';
import { createServerFn } from '@tanstack/react-start';
import { getRequestHeader } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { negotiateLocale } from '../../i18n/negotiate.ts';
import { pageSession } from '../../server/auth.ts';
import { createMarkdownRenderer } from '../../server/markdown.ts';
import { postPath } from '../../shell/paths.ts';
import { gateData, requestNsfw } from '../c/-gate.ts';
import { loadThread } from './$id/comments/-thread.ts';
import { hasSpoiler, postMedia, postTime, threadVisible } from './-page-data.ts';
import { isWithheld, postForViewer } from './-withheld.ts';
import { input } from '../../server/input.ts';

/**
 * The post page's data, for the route loader (a server function: it runs on the server for a
 * document request and over fetch for a client-side navigation). Lane D adds its one loader
 * call for the thread here, beside readPost. Everything that depends on who looks (the gate,
 * a tombstone, a removed post) is decided in core's readPost; this renders what it hands over,
 * and leaves out who wrote a removed or deleted post for anyone it does not tell (-withheld.ts).
 */
export const loadPost = createServerFn({ method: 'GET' })
  .validator(input(type({ id: 'string', 'sort?': 'string', 'after?': 'string' })))
  .handler(async ({ data }) => {
    const session = await pageSession();
    const viewer: Viewer = session ? { actorId: session.view.actorId, siteRole: session.view.siteRole } : null;
    const page = await readPost(data.id, viewer, undefined, requestNsfw());
    if (!page) return null;
    // A flagged post that is not shown to this viewer sends the gate and nothing about the post (not even its community's name);
    // only someone who followed it before it was gated gets its id back, for their Unfollow there.
    if (page.gate !== 'none')
      return {
        ...gateData({ subject: 'post', gate: page.gate, handle: page.view.community.handle, back: postPath(page.view.id) }),
        unfollow: session && page.view.watching ? page.view.id : null,
      };
    const renderer = await createMarkdownRenderer();
    const { body } = page;
    const contentHtml =
      body?.kind === 'markdown'
        ? renderer.render(body.source, { idPrefix: page.view.id, content: { kind: 'post', id: page.view.id, apId: page.view.apId } }).html
        : body
          ? renderer.sanitize(body.html, { baseUrl: body.baseUrl, content: { kind: 'post', id: page.view.id, apId: page.view.apId } }).html
          : null;
    const { view } = page;
    const { thumbnail, image } = postMedia(view, renderer);
    const locale = negotiateLocale(getRequestHeader('accept-language'));
    // The page draws `thumbnail` and the byline's avatars (through the proxy rule, the avatars with the avatar mark, as a
    // feed row's: index/-feed/items.ts); the picture's, the author's avatar's and the community icon's own addresses stay
    // out of the page data. A tombstone's author stays out too, picture and all, but for staff and the author
    // (-withheld.ts: postForViewer).
    const shown = postForViewer(page, session?.view.actorId ?? null);
    const { author, community } = shown;
    const post: PostView = { ...shown, thumbnailUrl: null, authorIconUrl: null, communityIconUrl: null, contentHtml };
    const initialOf = (actor: typeof author) => avatarInitial(neutraliseBidi(actor.displayName || actor.name, ''), '?');
    return {
      kind: 'post' as const,
      post,
      moderator: page.moderator,
      /** False while a moderator removed the post: the thread must not be sent either (the gate sends no post at all). */
      threadVisible: threadVisible(page),
      // The thread in the sort and page the route asked for (its address), the same on a document request and a reload.
      thread: await loadThread({ page, session, renderer, sort: parseSort(data.sort), after: data.after ?? null }),
      /** The signed-in person, or null: who may see the author's actions and the action slots. */
      viewerId: session?.view.actorId ?? null,
      /** A site admin with two-factor on, for the action slots. */
      viewerAdmin: session?.view.siteRole === 'admin',
      thumbnail,
      image,
      /** The byline's avatars: a picture's resolved address or null, and the initial shown without one. None for a withheld author. */
      avatars: {
        community: {
          src: renderer.image(view.communityIconUrl, { kind: 'actor', id: community.id, apId: community.apId }, { avatar: true }),
          initial: initialOf(community),
        },
        author: isWithheld(author)
          ? null
          : {
              src: renderer.image(view.authorIconUrl, { kind: 'actor', id: author.id, apId: author.apId }, { avatar: true }),
              initial: initialOf(author),
            },
      },
      /** The edit time as text in the request's locale, so hydration formats nothing (postTime). */
      edited: view.editedAt && postTime(locale, view.editedAt),
      domain: view.url ? (URL.parse(view.url)?.hostname.replace(/^www\./, '') ?? null) : null,
      /** The body holds a spoiler: the post's Spoiler badge, derived from the text it already has. */
      spoiler: hasSpoiler(contentHtml),
      /** The rail's thread facts (people, last activity, language); none for a deleted post or one withheld from this reader. */
      facts: view.deleted || (view.removed && !page.moderator) ? null : await threadFacts(view.id, viewer),
    };
  });

/** What the loader hands the page; null from loadPost means there is no such post (404). `kind: 'gate'` is the NSFW gate in place of the post. */
export type PostPageData = NonNullable<Awaited<ReturnType<typeof loadPost>>>;
