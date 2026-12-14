import { createPostAs } from '@peblish/core/posts/actions';
import { NewPost as CorePost, normalizeTitle, PostEdit as CoreFields } from '@peblish/core/posts/input';
import { NewPost } from '@peblish/schema/api/post-writes';
import { PostDetail } from '@peblish/schema/api/posts';
import { countSitePost } from '../budget.ts';
import { defineOperation } from '../operation.ts';
import { refuse, unwrap } from '../problem.ts';
import { checkedBy, lineFeeds } from './_write-input.ts';
import { precheck, previewOf, writtenPost } from './_write-posts.ts';

const names = { bodyMd: 'body' };

/** A link post's address, null for a text post: only a link post fetches (its preview). */
const linkOf = (body: NewPost) => ('url' in body ? body.url : null);

export const operation = defineOperation({
  method: 'POST',
  path: '/posts',
  scope: 'posts:write',
  outbound: ({ body }) => linkOf(body) !== null,
  summary:
    "Create a text post or a link post in a community, within the site's post limit, which the website's composer shares. A link post gets the linked page's preview, and its title when none is sent (this spends the link-preview budget the website's composer spends).",
  body: NewPost,
  status: 201,
  response: PostDetail,
  handle: async ({ caller, body }) => {
    const link = linkOf(body);
    const title = normalizeTitle(body.title ?? '');
    // The fields as core takes them, checked before anything is asked or fetched; a link post's empty title waits for the preview.
    const fields = checkedBy(
      CoreFields,
      {
        ...(title !== '' && { title }),
        sensitive: body.sensitive ?? false,
        ...(link === null ? { bodyMd: lineFeeds('body' in body ? (body.body ?? '') : '') } : { url: link }),
      },
      names,
    );
    await precheck(caller, { communityId: body.communityId });
    // The site's post limit after the precheck, as the composer counts it; a post not made gives its count back.
    const refund = await countSitePost(caller);
    const make = async () => {
      const preview = link === null ? null : await previewOf(caller, link);
      const named = title || normalizeTitle(preview?.title ?? '');
      if (named === '')
        refuse('form.invalid', { errors: [{ path: 'body.title', message: 'must be given: the linked page has no title' }] });
      const input = checkedBy(
        CorePost,
        { ...fields, title: named, ...(preview && { thumbnailUrl: preview.thumbnailUrl, urlContentType: preview.urlContentType }) },
        names,
      );
      return unwrap(await createPostAs(caller.principal, body.communityId, input));
    };
    const created = await make().catch(async (error: unknown) => {
      await refund();
      throw error;
    });
    return writtenPost(caller, created.id);
  },
});
