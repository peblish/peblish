import type { Page } from '@playwright/test';
import { mailCount, mailedCode } from './support.ts';

// Reaching Finish your account (/auth/finish), which needs a proven address: the sign-up page, the address, then
// the emailed code on Check your email. By field names, not labels, so it works in any page language, and by plain
// form posts when `scripts` is false. Mailpit is shared, so `email` is one only this run uses.

/** The check page's own submit: the resend button in it posts another form (its `form` attribute). */
export const checkSubmit = (page: Page) => page.locator('form[action="/auth/check"] button[type="submit"]:not([form])');

/** Proves `email` by code for a sign-up (with `invite` carried, when given) and lands on Finish your account. */
export async function toFinish(
  page: Page,
  email: string,
  { invite, scripts = true }: { invite?: string; scripts?: boolean } = {},
): Promise<void> {
  const mails = await mailCount(email);
  await page.goto(invite ? `/auth/sign-up?${new URLSearchParams({ invite })}` : '/auth/sign-up', { waitUntil: 'commit' });
  if (scripts) await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await page.locator('form[action="/auth/sign-up"] input[name="email"]').fill(email);
  await page.locator('form[action="/auth/sign-up"] button[type="submit"]').click();
  await page.waitForURL(/\/auth\/check/);
  if (scripts) await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
  await page.locator('input[name="code"]').fill(await mailedCode(email, mails));
  await checkSubmit(page).click();
  await page.waitForURL(/\/auth\/finish/);
  if (scripts) await page.locator('html[data-hydrated="1"]').waitFor({ state: 'attached' });
}
