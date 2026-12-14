import type { BrowserContext } from '@playwright/test';

/**
 * A browser context's cookies as one Cookie header, the session's among them. An API request over
 * http (page.request, the request fixture) leaves out a Secure cookie, which the session's is, so a
 * spec that means to send the session sends this header; Playwright then adds no cookies of its own.
 */
export async function cookieHeader(context: BrowserContext): Promise<string> {
  return (await context.cookies()).map(({ name, value }) => `${name}=${value}`).join('; ');
}
