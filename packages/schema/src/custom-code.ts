// Custom code (admin's Custom code tab): three pieces an admin pastes in, each stored as written in its own
// site_settings row outside the settings contract, so the settings page, the API and the settings modlog
// key list never carry them (core settings/custom-code.ts). Pure, so the admin form in the browser runs
// the same size check as the server.

/** The three fields: HTML at the end of <head>, HTML just before </body>, and CSS after the app's own styles. */
export const customCodeFields = ['header', 'footer', 'css'] as const;
export type CustomCodeField = (typeof customCodeFields)[number];

/** The site_settings row of a field. */
export const customCodeKey = <F extends CustomCodeField>(field: F): `custom.${F}` => `custom.${field}`;

/** At most this many bytes of UTF-8 per field. */
export const customCodeMaxBytes = 256 * 1024;

/** The length of `text` in UTF-8, counted without encoding it (the admin form counts on every keystroke). */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      // A surrogate pair is one code point of four bytes; a lone surrogate is written as U+FFFD, three bytes.
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** A field as a browser posts it: newlines as CRLF, stored and counted as LF. Nothing else is changed. */
export const customCodeText = (value: string): string => value.replaceAll('\r\n', '\n');

/** Whether a field's text fits the limit. */
export const customCodeFits = (text: string): boolean => utf8Bytes(text) <= customCodeMaxBytes;
