import type { Principal } from '@peblish/schema/authz';
import type { ContentRef, Uuid } from '@peblish/schema/ids';
import type { BanInput, ModInput } from '@peblish/schema/modlog';
import { authorize } from '../authz/authorize.ts';
import { postState } from '../authz/state.ts';
import { db } from '../db/read.ts';
import { refusedAsResult, type Result } from '../identity/result.ts';
import { banFromCommunity, unbanFromCommunity } from '../moderation/ban.ts';
import { lockPost, unlockPost } from '../moderation/lock.ts';
import { pinPost, pinToHome, unpinFromHome, unpinPost } from '../moderation/pin.ts';
import { removeContent, restoreContent } from '../moderation/remove.ts';
import { banFromSite, unbanFromSite } from './site.ts';

// The moderator's actions as the website (POST /modlog/act) and the API call them: authorize,
// run the mutation, and answer with a result, a refusal from the precheck or from the recheck
// inside the transaction alike. Callers validate the input first. Inbound federation calls the
// mutations itself, so the rules here are the ones for people acting on this instance.

type Done = Result<{ modlogId: Uuid }>;

/**
 * A removal, a community ban and a site ban state their reasons. Checked after the authority, so
 * someone who may not act hears that first; a peer's action may come without one.
 */
const unexplained = (input: ModInput) => !input.reason?.trim();
const reasonRequired = { ok: false, reason: 'reason.required' } as const;

export async function removeAs(principal: Principal, target: ContentRef, input: ModInput): Promise<Done> {
  const decision = await authorize('mod.remove', principal, { target });
  if (!decision.ok) return decision;
  if (unexplained(input)) return reasonRequired;
  return refusedAsResult(() => removeContent(decision.grant, input));
}

export async function restoreAs(principal: Principal, target: ContentRef, input: ModInput): Promise<Done> {
  const decision = await authorize('mod.restore', principal, { target });
  if (!decision.ok) return decision;
  return refusedAsResult(() => restoreContent(decision.grant, input));
}

export async function banAs(principal: Principal, subject: { communityId: Uuid; targetActorId: Uuid }, input: BanInput): Promise<Done> {
  const decision = await authorize('mod.ban', principal, subject);
  if (!decision.ok) return decision;
  if (unexplained(input)) return reasonRequired;
  return refusedAsResult(() => banFromCommunity(decision.grant, input));
}

export async function unbanAs(principal: Principal, subject: { communityId: Uuid; targetActorId: Uuid }, input: ModInput): Promise<Done> {
  const decision = await authorize('mod.unban', principal, subject);
  if (!decision.ok) return decision;
  return refusedAsResult(() => unbanFromCommunity(decision.grant, input));
}

export async function siteBanAs(principal: Principal, targetActorId: Uuid, input: BanInput): Promise<Done> {
  const decision = await authorize('mod.site_ban', principal, { targetActorId });
  if (!decision.ok) return decision;
  if (unexplained(input)) return reasonRequired;
  return refusedAsResult(() => banFromSite(decision.grant, input));
}

export async function siteUnbanAs(principal: Principal, targetActorId: Uuid, input: ModInput): Promise<Done> {
  const decision = await authorize('mod.site_unban', principal, { targetActorId });
  if (!decision.ok) return decision;
  return refusedAsResult(() => unbanFromSite(decision.grant, input));
}

/**
 * A lock and a feature change the community's own state, which its hosting server holds and
 * sends out; done here to a community hosted elsewhere, the change would stay on this server
 * alone. So these entry points act only where this server hosts the community, refused after the
 * authority as a moderator change is (community.not_local). Inbound federation's Lock and featured
 * collection updates, from the community's own server, take the mutations directly and are not
 * affected.
 */
async function notHostedHere(postId: Uuid): Promise<Done | null> {
  const post = await postState({ db: db(), lock: false }, postId);
  return post && !post.community.local ? { ok: false, reason: 'community.not_local' } : null;
}

/** Locks a post (it takes no new comments); the modlog row and the federated Lock come from the mutation. */
export async function lockAs(principal: Principal, postId: Uuid, input: ModInput = {}): Promise<Done> {
  const decision = await authorize('mod.lock', principal, { postId });
  if (!decision.ok) return decision;
  return (await notHostedHere(postId)) ?? refusedAsResult(() => lockPost(decision.grant, input));
}

export async function unlockAs(principal: Principal, postId: Uuid, input: ModInput = {}): Promise<Done> {
  const decision = await authorize('mod.unlock', principal, { postId });
  if (!decision.ok) return decision;
  return (await notHostedHere(postId)) ?? refusedAsResult(() => unlockPost(decision.grant, input));
}

/** Pins (features) a post in its community; the site's pin to Home is sitePinAs. */
export async function pinAs(principal: Principal, postId: Uuid, input: ModInput = {}): Promise<Done> {
  const decision = await authorize('mod.pin', principal, { postId });
  if (!decision.ok) return decision;
  return (await notHostedHere(postId)) ?? refusedAsResult(() => pinPost(decision.grant, input));
}

export async function unpinAs(principal: Principal, postId: Uuid, input: ModInput = {}): Promise<Done> {
  const decision = await authorize('mod.unpin', principal, { postId });
  if (!decision.ok) return decision;
  return (await notHostedHere(postId)) ?? refusedAsResult(() => unpinPost(decision.grant, input));
}

/**
 * Pins a post to the top of Home and Local, or takes the pin off: a site admin's, on any post this
 * server shows, its own or a peer's. It stays on this server, so it needs no hosting check.
 */
export async function sitePinAs(principal: Principal, postId: Uuid, input: ModInput = {}): Promise<Done> {
  const decision = await authorize('mod.site_pin', principal, { postId });
  if (!decision.ok) return decision;
  return refusedAsResult(() => pinToHome(decision.grant, input));
}

export async function siteUnpinAs(principal: Principal, postId: Uuid, input: ModInput = {}): Promise<Done> {
  const decision = await authorize('mod.site_unpin', principal, { postId });
  if (!decision.ok) return decision;
  return refusedAsResult(() => unpinFromHome(decision.grant, input));
}
