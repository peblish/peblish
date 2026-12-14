import type { SiteBrand } from '@peblish/schema/site-settings';
import { brandPack } from '../brand/packs.ts';
import { SiteBanner, type SiteBannerContent } from './site-banner.tsx';

// The admin form's previews of the site banner (Commons). Pictures only: nothing in them can be focused or
// pressed.

export interface BannerPreviewsProps {
  banner: SiteBannerContent;
  /** Each frame's caption and its banner's region name. */
  labels: Record<'light' | 'dark', { caption: string; region: string }>;
  dismissLabel: string;
  /** The site's brand pack (`site.brand`): each frame paints its theme, as <html> does (theme/root.tsx). */
  brand: SiteBrand;
}

/**
 * The banner as it will look, once in each scheme: each frame draws Mux's own scheme (its colour-scheme
 * scope) on the page's ground, so a custom colour shows what both themes will make of it, and changes at
 * once as the draft does (its reduced-motion scope). A frame carries the pack's theme too: Mux's scheme rules
 * would otherwise redeclare its surfaces as plain neutral steps beside the theme's tints around it.
 */
export function BannerPreviews({ banner, labels, dismissLabel, brand }: BannerPreviewsProps) {
  const theme = brandPack(brand)?.theme;
  return (
    <div className="pb-banner-previews">
      {(['light', 'dark'] as const).map((scheme) => (
        // Mux's motion scope too: a preview changes at once, never through a colour transition.
        <figure
          key={scheme}
          className="pb-banner-preview"
          data-muxui-color-scheme={scheme}
          data-muxui-theme={theme}
          data-muxui-motion="reduced"
        >
          <figcaption className="pb-banner-preview__caption">{labels[scheme].caption}</figcaption>
          <div inert>
            <SiteBanner banner={banner} label={labels[scheme].region} dismissLabel={dismissLabel} />
          </div>
        </figure>
      ))}
    </div>
  );
}
