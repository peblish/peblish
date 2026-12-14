/**
 * A brand pack: an instance's look, checked in as one folder under packages/ui/src/brand/ and chosen by
 * the site setting `site.brand`. The folder holds:
 *
 * - `theme.json`, the pack's Mux UI theme document (its colours, radii and weights, authored in Scale), and
 *   `theme.css`, the stylesheet Mux UI compiles from it, never edited (packages/ui/MUX.md says how to
 *   regenerate it; the guard's css-theme-sheet rule checks its header against the installed Mux UI);
 * - `pack.css`, the wordmark's `--pb-brand-wordmark-font` and `--pb-brand-wordmark-weight` on `:root` in
 *   `@layer app`, the wordmark's `@font-face`, and no Mux token but an exception listed in
 *   scripts/mux-guard.exceptions.json (the guard's css-brand-pack rule);
 * - `pack.ts`, this shape: the wordmark's text, the mark, the theme's name and the browser's theme colour;
 * - `mark-shadow.svg`, if the mark has one: shading drawn over the mark, which the app serves as a file and
 *   hands to the mark as `mark.shadow` (packages/web/src/shell/brand-head.ts);
 * - the wordmark's font file, if the pack has one: a slice holding the wordmark's letters, renamed when
 *   its licence reserves the font's name, with that licence;
 * - `icon.svg`, `icon-32.png` and `touch-icon.png`, drawn from the mark, which the root route links
 *   (packages/web/src/shell/brand-head.ts).
 *
 * With no pack, the shell shows the site's name as text and Mux UI's own default theme, as before packs.
 */
export type BrandPack = {
  /** The name beside the mark in the desktop header, in the pack's wordmark face. Hidden from assistive technology: the link is named by the site name. */
  wordmark: string;
  /**
   * One path, filled with the text colour around it, no tile; and `shadow`, the served URL of the pack's
   * mark-shadow.svg drawn over it in the same box, which the app sets (a URL needs the bundler).
   */
  mark: { viewBox: string; d: string; transform?: string; shadow?: string };
  /** The `data-muxui-theme` value its theme.css paints under: the name after `muxui:theme:` in theme.json's id. */
  theme: string;
  /** The browser's theme colour (its bar on phones) in each scheme: the phone bar's background under the pack. */
  themeColour: { light: string; dark: string };
};
