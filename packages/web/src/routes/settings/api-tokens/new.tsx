import { createFileRoute } from '@tanstack/react-router';
import { type } from 'arktype';
import { alwaysFresh } from '../../../shell/kept-pages.ts';
import { useRouteHydrated } from '../../../shell/hydration.ts';
import { ownHeader } from '../../../shell/view-header.tsx';
import { SearchText } from '../../auth/-route.ts';
import { settingsHead } from '../-head.ts';
import { settingsPending } from '../account/-nav.tsx';
import { loadNewToken } from './-load.ts';
import { NewTokenPage } from './-ui/new-token.tsx';
import tokensCss from './-ui/api-tokens.css?url';

// /settings/api-tokens/new: New token's form, which posts to /settings/api-tokens. ?exact=1 renders "Choose
// exactly" open, for a browser without script (LinkedDisclosure); ?preset= and ?expires= bring a refused
// form's choices back.

const Search = type({ 'error?': SearchText, 'exact?': 'number | string', 'preset?': SearchText, 'expires?': 'number | string' });

export const Route = createFileRoute('/settings/api-tokens/new')({
  validateSearch: Search,
  ...alwaysFresh,
  loader: () => loadNewToken(),
  head: () => ({ links: [...settingsHead().links, { rel: 'stylesheet', href: tokensCss }] }),
  staticData: ownHeader,
  pendingComponent: settingsPending((t) => t('tokens', 'new.title')),
  component: NewToken,
});

function NewToken() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  useRouteHydrated();
  return <NewTokenPage data={data} search={search} />;
}
