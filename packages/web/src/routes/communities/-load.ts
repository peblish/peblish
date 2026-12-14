import { DirectorySort, NsfwMode, Scope, effectiveNsfw, maxPage } from '@peblish/core/directory/input';
import { listCommunities, listedPins } from '@peblish/core/directory/read';
import { membersCanCreateCommunities } from '@peblish/core/communities/member-create';
import { pinsAmong } from '@peblish/core/pins/pins';
import { parseLookup } from '@peblish/core/resolve/parse';
import { avatarInitial } from '@peblish/ui/components/avatar-initial.ts';
import { createServerFn } from '@tanstack/react-start';
import { getRequestHeader } from '@tanstack/react-start/server';
import { type } from 'arktype';
import { pageSession } from '../../server/auth.ts';
import { input } from '../../server/input.ts';
import { parseViewCookie } from './-view.ts';

/**
 * The directory page's data for the route loader (a server function: it runs on the server for
 * a document request and over fetch for a client-side navigation). It depends on who asks (the
 * NSFW setting, the person's own joins), so it is private: pageSession says so. The List or Cards
 * choice comes from the browser's own cookie (-view.ts), so the server draws the view chosen.
 */
export const loadDirectory = createServerFn({ method: 'GET' })
  .validator(
    input(
      type({
        scope: Scope,
        sort: DirectorySort,
        nsfw: NsfwMode,
        q: 'string <= 100',
        page: type('number.integer').atLeast(1).atMost(maxPage),
      }),
    ),
  )
  .handler(async ({ data }) => {
    const session = await pageSession();
    const viewer = session
      ? { actorId: session.view.actorId, siteRole: session.view.siteRole, declared: session.view.ageDeclaredAt !== null }
      : null;
    const [directory, listed] = await Promise.all([listCommunities(data, viewer), listedPins(data, viewer)]);
    // Pin is offered only on rows the viewer follows or asked to join, so only those are looked up.
    const followed = directory.rows.filter((row) => row.follow !== 'none').map((row) => row.actor.id);
    const pins = await pinsAmong(viewer?.actorId ?? null, followed);
    return {
      ...directory,
      // Each card's initial is made here, never in the browser (avatar-initial.ts).
      rows: directory.rows.map((row) => ({ ...row, initial: avatarInitial(row.actor.displayName ?? row.actor.name, '?') })),
      /** The query as it was applied: a viewer who has not declared 16+ always gets Hide. */
      query: { ...data, nsfw: effectiveNsfw(data, viewer) },
      signedIn: viewer !== null,
      /** "New community": for a site admin, and for any member while members may create (/c/new then says what they still need). */
      offerCreate: session?.view.siteRole === 'admin' || (session !== null && (await membersCanCreateCommunities())),
      /** The NSFW links are for someone who declared 16+. */
      nsfwControls: viewer?.declared === true,
      /** The search is a handle or a link: the page offers to find it instead of filtering. */
      lookup: data.q !== '' && parseLookup(data.q) !== null,
      /** The clock "refreshed 2h ago" is read against, so the browser prints what the server did. */
      now: new Date().toISOString(),
      /** Which of the rows the viewer pinned (pins.ts), for each row's Pin. */
      pinned: [...pins.keys()],
      /** Which of the viewer's pins the Pinned group may draw: the directory's own rules, not its opt-out (listedPins). */
      listedPins: listed,
      /** List or Cards, as this browser last chose. */
      view: parseViewCookie(getRequestHeader('cookie')),
    };
  });

export type DirectoryData = Awaited<ReturnType<typeof loadDirectory>>;
