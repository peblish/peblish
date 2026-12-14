// A smaller copy of a remote picture, asked for by address. Two image servers in the fediverse
// answer a size request on the picture's own address: Lemmy's picture front at
// `/pictrs/image/<file>` takes `thumbnail` (the longest side in pixels) and `format`, and the
// Lemmy 1.0 address `/api/v4/image/<file>` takes `max_size`. The parameters are the ones Lemmy's
// own web client asks for. A server that does not know them answers with the original, so the
// proxy's size cap is what bounds the answer either way.

/** The longest side, in pixels, of the copy asked for: the size Lemmy's own web client asks for, and several times a feed row's avatar on any screen. */
export const SMALL_RENDITION_PX = 96;

const forms = [
  { path: /^\/pictrs\/image\/[^/]+$/, query: `format=webp&thumbnail=${SMALL_RENDITION_PX}` },
  { path: /^\/api\/v4\/image\/[^/]+$/, query: `max_size=${SMALL_RENDITION_PX}` },
];

/**
 * The address of a small copy of the picture at `url`: the same address with a size request
 * added, when its path is one of the two forms above and it has no query, fragment, space or
 * control character of its own.
 * Null for anything else. Nothing is looked up: host and path are never changed, only a query is
 * appended to the original string.
 */
export function smallRendition(url: string): string | null {
  // A space or control character is tidied away by the URL parser, so the string would not name the path checked.
  if (/[?#\s\p{Cc}]/u.test(url)) return null;
  const parsed = URL.parse(url);
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return null;
  const form = forms.find(({ path }) => path.test(parsed.pathname));
  return form ? `${url}?${form.query}` : null;
}
