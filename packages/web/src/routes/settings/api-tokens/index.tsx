import { createFileRoute } from '@tanstack/react-router';
import { type } from 'arktype';
import { takesOnce } from '../../../shell/kept-pages.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { ownHeader } from '../../../shell/view-header.tsx';
import { SearchText } from '../../auth/-route.ts';
import { settingsHead } from '../-head.ts';
import { settingsPending } from '../account/-nav.tsx';
import { loadTokens } from './-load.ts';
import { handleTokensPost } from './-post.ts';
import { TokensPage } from './-ui/tokens-page.tsx';
import tokensCss from './-ui/api-tokens.css?url';

// /settings/api-tokens: the member's API tokens as cards, and the one just made, shown once. The POST is where
// New token's form and every card's Revoke post (-post.ts).

const Search = type({ 'error?': SearchText, 'revoked?': 'number | string' });

export const Route = createFileRoute('/settings/api-tokens/')({
  validateSearch: Search,
  // Never fetched ahead or kept: its loader takes the new token, shown once (shell/kept-pages.ts).
  ...takesOnce,
  loader: { handler: () => loadTokens(), staleReloadMode: 'blocking' },
  head: () => ({ links: [...settingsHead().links, { rel: 'stylesheet', href: tokensCss }] }),
  staticData: ownHeader,
  pendingComponent: settingsPending((t) => t('tokens', 'title')),
  component: Tokens,
  server: { handlers: { POST: ({ request }) => handleTokensPost(request) } },
});

function Tokens() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  useRouteHydrated();
  return <TokensPage data={data} search={search} />;
}
