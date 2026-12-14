import { Link } from '@peblish/ui/components/link';
import { useHydrated } from '@peblish/ui/composer/use-hydrated.ts';
import { useTranslate } from '../../../../i18n/use-translate.ts';
import { editCommunityPath, moderatorsPath, modlogPath, reportQueuePath } from '../../../../shell/paths.ts';
import type { CommunityActionProps } from '../../../-actions/props.ts';
import type { ModLink } from '../../../modlog/-ui/mod-tools.tsx';
import { ModStyles } from '../../../modlog/-ui/panels.tsx';

type Translate = ReturnType<typeof useTranslate>['t'];

/**
 * A moderator's (or admin's) links for a community: its reports, its moderators and its settings (only a local
 * community's are changed here) and its modlog. Nothing for anyone else. The page draws them as the aside's Moderation panel and
 * the action row's Mod tools (modlog/-ui/mod-tools.tsx).
 */
export function communityModLinks(t: Translate, { community, viewer }: CommunityActionProps): ModLink[] {
  if (!viewer.moderator) return [];
  return [
    { id: 'mod-reports', label: t('communities', 'mod.reports'), href: reportQueuePath(community.handle) },
    ...(community.local
      ? [
          { id: 'mod-moderators', label: t('communities', 'mod.moderators'), href: moderatorsPath(community.handle) },
          { id: 'mod-edit', label: t('communities', 'mod.edit'), href: editCommunityPath(community.handle) },
        ]
      : []),
    { id: 'mod-modlog', label: t('modlog', 'panel.modlog'), href: modlogPath(community.handle) },
  ];
}

/**
 * The same links in place, for a browser without scripts where the rail gives way (and with it the aside's
 * panel, and the menu, which needs scripts): drawn only there (shell.css's `pb-without-rail`), hidden while
 * scripts run (mod.css's `mod-fallback`) and gone once the page has hydrated.
 */
export function CommunityModerate(props: CommunityActionProps) {
  const { t } = useTranslate();
  const hydrated = useHydrated();
  const links = communityModLinks(t, props);
  if (links.length === 0 || hydrated) return null;
  return (
    <div className="pb-without-rail">
      <ModStyles />
      <ul className="mod-fallback cm-mod-links" data-testid="community-moderate">
        {links.map((link) => (
          <li key={link.id}>
            <Link href={link.href}>{link.label}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
