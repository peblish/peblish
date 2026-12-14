import { updatePostAs } from '@peblish/core/posts/actions';
import { normalizeTitle, PostEdit as CoreEdit } from '@peblish/core/posts/input';
import { PostEdit } from '@peblish/schema/api/post-writes';
import { PostDetail } from '@peblish/schema/api/posts';
import { Id } from '@peblish/schema/api/wire';
import { type } from 'arktype';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { checkedBy, lineFeeds } from './_write-input.ts';
import { precheck, previewOf, savedLink, writtenPost } from './_write-posts.ts';

/** Whether the edit sends an address: only then may it fetch (a link post's new address gets its preview). */
const sendsLink = (body: PostEdit) => body.url !== undefined;

export const operation = defineOperation({
  method: 'PATCH',
  path: '/posts/{id}',
  scope: 'posts:write',
  outbound: ({ body }) => sendsLink(body),
  summary:
    "Edit one's own post: only the fields sent change, and the post keeps its kind. A link post's new address gets that page's preview (this spends the link-preview budget).",
  params: type({ '+': 'reject', id: Id }),
  body: PostEdit,
  response: PostDetail,
  handle: async ({ caller, params, body }) => {
    const fields = checkedBy(
      CoreEdit,
      {
        ...(body.title !== undefined && { title: normalizeTitle(body.title) }),
        ...(body.body !== undefined && { bodyMd: lineFeeds(body.body) }),
        ...(body.url !== undefined && { url: body.url }),
        ...(body.sensitive !== undefined && { sensitive: body.sensitive }),
      },
      { bodyMd: 'body' },
    );
    await precheck(caller, { postId: params.id });
    // Only a link post that now points somewhere else is fetched. A text post sent a link, or a
    // link post sent a body, is core's post.kind_fixed, so neither costs a fetch.
    const saved = await savedLink(caller, params.id);
    const moved = sendsLink(body) && saved !== null && !fields.bodyMd && fields.url !== undefined && fields.url !== saved;
    const preview = moved && fields.url ? await previewOf(caller, fields.url) : null;
    const edit = checkedBy(
      CoreEdit,
      {
        ...fields,
        // The old picture and media type belong to the old page.
        ...(moved && { thumbnailUrl: preview?.thumbnailUrl ?? null, urlContentType: preview?.urlContentType ?? null }),
      },
      { bodyMd: 'body' },
    );
    unwrap(await updatePostAs(caller.principal, params.id, edit));
    return writtenPost(caller, params.id);
  },
});
