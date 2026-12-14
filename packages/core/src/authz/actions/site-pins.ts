import type { Uuid } from '@peblish/schema/ids';
import { allow, deny, type PolicyRequest, type PolicyResult } from '../policy.ts';
import { communityDenial, liveDenial, postState } from '../state.ts';

// A site admin pins a post to Home and Local (posts.featured_local), or takes the pin off. Only a
// local two-factor admin acts: a site pin is this server's own front page, so it never federates
// and no peer may set one. The post's checks follow the community pin's (actions/moderation.ts):
// it exists, its community is open, it is neither removed nor deleted, then the pin's own state.

const sitePin =
  (pinning: boolean) =>
  async (request: PolicyRequest<{ postId: Uuid }>): Promise<PolicyResult> => {
    const { principal } = request;
    if (principal.kind !== 'local' || principal.siteRole !== 'admin') return deny('auth.admin_required');
    const post = await postState(request, request.subject.postId);
    if (!post) return deny('target.not_found');
    const refusal = communityDenial(post.community) ?? liveDenial(post);
    if (refusal) return refusal;
    if (post.pinnedHome === pinning) return deny(pinning ? 'target.pinned' : 'target.not_pinned');
    return allow({ kind: 'site-admin', actorId: principal.actorId });
  };

export const policies = {
  'mod.site_pin': sitePin(true),
  'mod.site_unpin': sitePin(false),
};
