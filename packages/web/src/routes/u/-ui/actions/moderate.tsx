import type { ProfileActionProps } from '../../../-actions/props.ts';
import { ProfileModerateTools } from '../../../modlog/-ui/content-moderate.tsx';

/**
 * Ban from a community the viewer moderates, lift a community ban, and (admins) ban from the instance (lane MODF),
 * as panels in the profile's header: the forms for a browser without scripts. With scripts the page's aside and
 * the header's Mod tools open them in dialogs (modlog/-ui/mod-tools.tsx), so these are hidden while the page
 * hydrates and gone once it has.
 */
export function ProfileModerate(props: ProfileActionProps) {
  return <ProfileModerateTools fallback {...props} />;
}
