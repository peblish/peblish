import { useTranslate } from '../../../i18n/use-translate.ts';
import type { ContentActionProps, ProfileActionProps } from '../../-actions/props.ts';
import { contentModForms, ModPanels, profileModForms } from './mod-tools.tsx';

// What the post, comment and profile `moderate` slots draw (decisions, "Shared slots"), as forms in place (mod-tools.tsx's ModPanels).
// Each decides for itself whether it shows anything: only a moderator of the community or an admin sees a panel.

/**
 * Remove (or restore) a post or comment, and ban its author from the community. `fallback`: the page draws them
 * in its aside and menu with scripts, so these are for a browser without them.
 */
export function ContentModerate({
  kind,
  fallback,
  ...props
}: ContentActionProps & { kind: 'post' | 'comment'; fallback?: boolean | undefined }) {
  const { t } = useTranslate();
  return <ModPanels forms={contentModForms(t, kind, props)} testId={`${kind}-moderate`} fallback={fallback} />;
}

/**
 * A profile: ban the person from a community the viewer moderates, lift a ban (they pick one when there are
 * several), and, for an admin, ban from the whole instance. `fallback`: as ContentModerate's.
 */
export function ProfileModerateTools({ fallback, ...props }: ProfileActionProps & { fallback?: boolean | undefined }) {
  const { t } = useTranslate();
  return <ModPanels forms={profileModForms(t, props)} testId="profile-moderate" fallback={fallback} />;
}
