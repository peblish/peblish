import { type } from 'arktype';
import { asTokenError, type TokenError } from '../-shared.ts';

const Answer = type({ 'redirect?': 'string', 'error?': 'string' });

/** How long a press's spinner shows at least: a quicker answer would only flicker it. */
export const MIN_PENDING_MS = 1000;

/**
 * Posts a token form by fetch (Accept: application/json), as the page's forms do once hydrated: the address
 * the server names to go to next, or its refusal. Answers no sooner than MIN_PENDING_MS after the press.
 */
export async function sendTokenForm(action: string, body: URLSearchParams): Promise<{ redirect: string } | { error: TokenError }> {
  const held = new Promise((resolve) => setTimeout(resolve, MIN_PENDING_MS));
  try {
    const answer = Answer(await (await fetch(action, { method: 'POST', body, headers: { accept: 'application/json' } })).json());
    await held;
    if (answer instanceof type.errors) return { error: 'generic' };
    return answer.redirect ? { redirect: answer.redirect } : { error: asTokenError(answer.error) ?? 'generic' };
  } catch {
    await held;
    return { error: 'network' };
  }
}
