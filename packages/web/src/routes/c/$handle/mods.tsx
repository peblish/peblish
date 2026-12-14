import { createFileRoute, notFound, redirect } from '@tanstack/react-router';
import { type } from 'arktype';
import { DEFAULT_LOCALE } from '../../../i18n/negotiate.ts';
import { translate } from '../../../i18n/translate.ts';
import { privateResponses } from '../../../server/auth.ts';
import { moderatorsPath } from '../../../shell/paths.ts';
import { ownTitle } from '../../../shell/title.ts';
import { ownHeader } from '../../../shell/view-header.tsx';
import { alwaysFresh } from '../../../shell/kept-pages.ts';
import { loadModerators } from '../-moderators-load.ts';
import { postModerators } from '../-moderators-post.ts';
import { ModeratorsPage } from '../-ui/moderators-page.tsx';
import communityCss from '../-ui/community.css?url';

// /c/<handle>/mods: the community's moderators for its owners, moderators and site admins, with Add and
// Remove for the owners and admins (c/-moderators-load.ts, c/-moderators-post.ts). Local communities only. Personal, so never cached. Not /moderators, which federation answers for an imported
// community's moderators collection (federation/src/http.ts).

const Search = type({
  /** A refusal of the last post, with the handle it was about (`person`, as typed). */
  'error?': 'string',
  'person?': 'string',
  /** The last post's success: the id of the person added or removed. */
  'added?': 'string',
  'removed?': 'string',
  /** Without scripts: the moderator whose Remove is being confirmed, by id. */
  'remove?': 'string',
});

export const Route = createFileRoute('/c/$handle/mods')({
  validateSearch: Search,
  loaderDeps: ({ search }) => ({ added: search.added, removed: search.removed }),
  // Always fresh (shell/kept-pages.ts): every arrival shows the moderators as they are now.
  ...alwaysFresh,
  loader: async ({ params, deps, parentMatchPromise }) => {
    const [data, root] = await Promise.all([
      loadModerators({
        data: {
          handle: params.handle,
          ...(deps.added !== undefined && { added: deps.added }),
          ...(deps.removed !== undefined && { removed: deps.removed }),
        },
      }),
      parentMatchPromise,
    ]);
    if (data.status === 'missing') throw notFound();
    if (data.status === 'signed-out') throw redirect({ to: '/auth/sign-in', search: { redirect: moderatorsPath(params.handle) } });
    const locale = root.loaderData?.locale ?? DEFAULT_LOCALE;
    return { data, title: `${translate(locale, 'communities', 'mods.title')} · ${root.loaderData?.shell.siteName ?? ''}` };
  },
  staticData: ownHeader,
  head: (context) => ({
    meta: [...ownTitle(context, context.loaderData?.title), { name: 'robots', content: 'noindex' }],
    links: [{ rel: 'stylesheet', href: communityCss }],
  }),
  component: Moderators,
  server: {
    middleware: [privateResponses],
    handlers: { POST: ({ request, params }) => postModerators(request, params.handle) },
  },
});

function Moderators() {
  const { data } = Route.useLoaderData();
  const search = Route.useSearch();
  const { handle } = Route.useParams();
  return <ModeratorsPage data={data} search={search} back={handle} />;
}
