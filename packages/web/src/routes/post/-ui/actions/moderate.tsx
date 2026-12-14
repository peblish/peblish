import type { ContentActionProps } from '../../../-actions/props.ts';
import { ContentModerate } from '../../../modlog/-ui/content-moderate.tsx';

/**
 * Remove or restore, and ban the author from the community (lane MODF), as panels in the post: the forms
 * for a browser without scripts. With scripts the page's aside and the action row's Mod tools open them in
 * dialogs (modlog/-ui/mod-tools.tsx), so these are hidden while the page hydrates and gone once it has.
 */
export function PostModerate(props: ContentActionProps) {
  return <ContentModerate kind="post" fallback {...props} />;
}
