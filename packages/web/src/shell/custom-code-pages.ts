import type { FileRoutesById } from '../routeTree.gen';

// Where an admin's custom code (header, footer and CSS: core settings/custom-code.ts) runs: every page but these.
// The one list: the server sends the code by it (server/custom-code.ts) and the client reloads the document when a
// navigation crosses it (shell/custom-code-boundary.ts), so code is present exactly on the pages it applies to.
//
// Left out, each by its route id and everything under it:
// - /admin: every admin page;
// - /auth: sign-in, sign-up, Finish your account, password reset and set, the email code and link pages,
//   two-factor, email verification, Google sign-in and its return, signed in;
// - /invite: invite redemption (the code is in the address);
// - /settings/security (password, two-factor, sessions, Google link), /settings/account (the password or emailed
//   code that deletes the account) and /settings/api-tokens (a new token is shown once).
//
// Answers that are not pages (the API, feeds, media, federation, health, server functions, form posts) are never
// rendered by the router's page handler, so they never carry it whatever this list says.
const excluded = [
  '/admin',
  '/auth',
  '/invite',
  '/settings/security/',
  '/settings/account/',
  '/settings/api-tokens/',
  '/settings/api-tokens/new',
] as const satisfies readonly (keyof FileRoutesById)[];

/** Whether custom code applies to the page these route ids (a match's chain, root first) render. */
export function customCodeApplies(routeIds: readonly string[]): boolean {
  return !routeIds.some((id) => excluded.some((route) => id === route || id.startsWith(`${route}/`)));
}
