import type { ContentActionProps } from '../../../../../-actions/props.ts';
import { ContentModerate } from '../../../../../modlog/-ui/content-moderate.tsx';

/**
 * Remove or restore, and ban the author from the community (lane MODF), as panels in the row: the forms for a
 * browser without scripts. With scripts the row's More actions menu opens them in dialogs (row-mod.tsx),
 * so these are hidden while the page hydrates and gone once it has.
 */
export function CommentModerate(props: ContentActionProps) {
  return <ContentModerate kind="comment" fallback {...props} />;
}
