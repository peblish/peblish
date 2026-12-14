import type { ActorRef } from '@peblish/schema/views';
import { DEFAULT_LOCALE } from '../../../i18n/negotiate.ts';
import { translate } from '../../../i18n/translate.ts';
import { rootTitleData } from '../../../shell/title.ts';

/** The locale and site name for a profile page's `head`, from the root route's loader data among the matches. */
export function titleContext(matches: readonly { routeId: string; loaderData?: unknown }[]) {
  return rootTitleData(matches.find((match) => match.routeId === '__root__')?.loaderData, DEFAULT_LOCALE);
}

/** A profile's title, "<name> (@<handle>) · <site>": its tab's, its head link's and its Atom feed's. */
export const profileTitle = (locale: string, site: string, person: Pick<ActorRef, 'displayName' | 'name' | 'handle'>) =>
  `${translate(locale, 'profiles', 'title', { name: person.displayName || person.name, handle: `@${person.handle}` })} · ${site}`;
