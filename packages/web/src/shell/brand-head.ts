import type { Prefs } from '@peblish/core/prefs/cookie';
import type { SiteBrand } from '@peblish/schema/site-settings';
import type { BrandPack } from '@peblish/ui/brand/pack.ts';
import { brandPack } from '@peblish/ui/brand/packs.ts';
import fedditSheet from '@peblish/ui/brand/feddit/pack.css?url';
import fedditTheme from '@peblish/ui/brand/feddit/theme.css?url';
import fedditIcon32 from '@peblish/ui/brand/feddit/icon-32.png?url&no-inline';
import fedditIcon from '@peblish/ui/brand/feddit/icon.svg?url&no-inline';
import fedditMarkShadow from '@peblish/ui/brand/feddit/mark-shadow.svg?url&no-inline';
import fedditTouchIcon from '@peblish/ui/brand/feddit/touch-icon.png?url&no-inline';

// Each pack's files as the app serves them (packages/ui/src/brand/pack.ts describes a pack). The icons stay
// files: below Vite's inline limit they would otherwise ride in the root route's script as data URLs. The mark's
// shadow is a file too, cached once rather than repeated in every page's HTML: the opening's shape swept down and
// right, so the band meets the opening, with a short falloff, clipped to the mark, in black at partial opacity, so
// it works on any brand colour.
const files = {
  feddit: {
    theme: fedditTheme,
    sheet: fedditSheet,
    icon: fedditIcon,
    icon32: fedditIcon32,
    touchIcon: fedditTouchIcon,
    markShadow: fedditMarkShadow,
  },
} satisfies Record<Exclude<SiteBrand, ''>, Record<string, string>>;

/** The site's brand pack (`site.brand`) as the shell draws it: with its mark's shadow file served. None without one. */
export function servedBrandPack(brand: SiteBrand): BrandPack | null {
  if (brand === '') return null;
  const pack = brandPack(brand);
  return pack && { ...pack, mark: { ...pack.mark, shadow: files[brand].markShadow } };
}

/**
 * The browser's theme colour under the site's brand pack: the chosen scheme's, or both by media query when
 * the page follows the system's. None without a pack.
 */
export function brandMeta(brand: SiteBrand, scheme: Prefs['scheme']): { name: string; content: string; media?: string }[] {
  const pack = brandPack(brand);
  if (!pack) return [];
  const { light, dark } = pack.themeColour;
  if (scheme !== 'system') return [{ name: 'theme-color', content: scheme === 'light' ? light : dark }];
  return [
    { name: 'theme-color', content: light, media: '(prefers-color-scheme: light)' },
    { name: 'theme-color', content: dark, media: '(prefers-color-scheme: dark)' },
  ];
}

/**
 * The root head's links for the site's brand pack (`site.brand`): after the app's sheet, the pack's Mux-compiled
 * theme (which paints under the `data-muxui-theme` that `rootThemeAttributes` puts on <html>), then its own sheet;
 * and its icons. None without one.
 */
export function brandLinks(brand: SiteBrand) {
  if (brand === '') return [];
  const { theme, sheet, icon, icon32, touchIcon } = files[brand];
  return [
    { rel: 'stylesheet', href: theme, id: 'pb-brand-theme-css' },
    { rel: 'stylesheet', href: sheet, id: 'pb-brand-css' },
    { rel: 'icon', href: icon, type: 'image/svg+xml' },
    { rel: 'icon', href: icon32, type: 'image/png', sizes: '32x32' },
    { rel: 'apple-touch-icon', href: touchIcon },
  ];
}
