import { readCommunityForCard } from '@peblish/core/communities/card';
import type { Viewer } from '@peblish/core/posts/read';
import { readPersonForCard } from '@peblish/core/profiles/card';
import type { CommunityCard, PersonCard } from '@peblish/schema/cards';
import { Uuid } from '@peblish/schema/ids';
import { createServerFn } from '@tanstack/react-start';
import { type } from 'arktype';
import { pageSession } from '../../server/auth.ts';
import { input } from '../../server/input.ts';
import { createMarkdownRenderer, siteMarkdown } from '../../server/markdown.ts';
import { requestNsfw } from '../c/-gate.ts';
import { communityCard, personCard } from './cards.ts';

// The hover cards' server functions, called when a card opens (never with the page). Each reads with
// the session and the Hide NSFW choice of the request, as the community and profile pages do, and
// answers null where those pages would show nothing (the card then says it is not available).
// pageSession marks the answer private and no-store.

async function viewer(): Promise<Viewer> {
  const session = await pageSession();
  return session ? { actorId: session.view.actorId, siteRole: session.view.siteRole } : null;
}

export const loadCommunityCard = createServerFn({ method: 'GET' })
  .validator(input(type({ handle: 'string <= 300' })))
  .handler(async ({ data }): Promise<CommunityCard | null> => {
    const who = await viewer();
    const page = await readCommunityForCard(data.handle, who, requestNsfw());
    if (!page) return null;
    return communityCard(page, await createMarkdownRenderer(await siteMarkdown()), who !== null);
  });

export const loadPersonCard = createServerFn({ method: 'GET' })
  .validator(input(type({ handle: 'string <= 300', 'post?': Uuid, 'comment?': Uuid })))
  .handler(async ({ data }): Promise<PersonCard | null> => {
    const at = data.post ? { post: data.post, comment: data.comment } : null;
    const found = await readPersonForCard(data.handle, await viewer(), requestNsfw(), at);
    if (!found) return null;
    return personCard(found, await createMarkdownRenderer(await siteMarkdown()));
  });
