# Adding an API operation

Rules for `/api/v1` operations. The shared files (`dispatch.ts`, `operation.ts`, `problem.ts`, `budget.ts`, `list.ts`, `openapi.ts`) already give an operation everything it needs; an operation never edits them.

## Files

- One operation per file directly in `operations/` (no subfolders), exporting `operation = defineOperation({...})`. `pnpm gen` registers it; there is no list to edit.
- A path with a literal segment wins over a parameter (`/posts/search` before `/posts/{id}`).
- Name the file after the method and resource: `get-post.ts`, `create-comment.ts`, `list-community-posts.ts`. Files starting with `_` and `*.test.ts` are not registered, so helpers and tests may sit beside it.
- Shapes go in `@peblish/schema/api/<area>.ts`, built from `wire.ts` and `refs.ts` (`Id`, `Timestamp`, `Handle`, `PersonRef`, `CommunityRef`).

## Scope and caller

- `scope` is required: the one scope the token must carry, `'any'` for any valid token, `'none'` for no token.
- A token can be given only the scopes in `offeredScopes` (`@peblish/schema/api/scopes`): exactly those some operation requires. Core's `createToken` refuses any other, and the token form shows only these. An operation that requires a scope not yet offered fails `operations.test.ts`; add the scope to `offeredScopes` in the same change as its first operation, never before.
- An `admin:*` operation runs only for a caller who is an admin at that moment (an admin with two-factor, on an elevated token); anyone else is refused 403 `auth.admin_required` before the operation's input checks and handler.
- Call core with `caller.principal`. Its `siteRole` is `'admin'` on an `admin:*` operation; on every other scope the caller is a plain user, even with an elevated admin's token. `caller.grantedRole` is the token's own role, for reporting only.
- Never re-check authority in the handler: core decides roles, bans and visibility.
- A read operation builds its viewer only with `viewerOf` (`operations/_read-site.ts`), which always asks core for the member view. `moderatorViewerOf`, the moderator view, is only for `mod:read` operations.

## Before the handler

- The dispatcher (`dispatch.ts`) authenticates, spends the request budget, routes, checks the scope and the admin rule, takes one of the caller's places, and reads the whole body (5 s at most, else 408 `api.body_timeout`) before the handler gets a slot. Refusals never hold one.
- A bearer value not seen valid in the last 10 minutes is counted against its address (60 per 5 minutes) before it is looked up, and refused 429 without a lookup once that is spent; the count is given back when the token proves valid. Such lookups run 4 at once, at most 2 for one address, else 503 `api.busy`. A token seen valid skips both, and its authority is still read on every request.
- One account (all its tokens together), or one address without a valid token, has at most 2 requests between the start of the body read and the end of the handler. At most 16 bodies are read at once, site-wide. Handlers share 4 slots (16 more wait up to 2 s). Past any of these the answer is 503 `api.busy` with Retry-After. The request budget (300 per 5 minutes, 429 once spent) is per account too, and so is the write budget: every request with any method but `GET` and `HEAD` also spends 120 per 5 minutes, refused 429 `rate.limited` with Retry-After. `RateLimit-Policy` lists both; `RateLimit` reports the one nearer its limit. Keep handlers short: a slot is held for exactly as long as the handler runs.
- A request that may fetch from other servers (a link preview, a resolve) takes its handler slot from a pool of its own instead: 2 slots, 4 more wait up to 2 s, and at most one running or waiting per account, else 503 `api.busy`. So a slow remote host only delays these requests, never the others' 4 slots. An operation that always may fetch declares `outbound: true` (`resolve-address.ts`); one that fetches for some requests declares `outbound: ({ params, query, body }) => boolean`, decided from the checked input alone and true whenever it cannot tell: `create-post.ts` for a link post, `update-post.ts` for an edit that sends an address. A request that fetches must never run in the main pool. Every other operation leaves it out.
- The numbers are named at the top of `limits.ts` and `dispatch.ts`.

## Validators

- Plain data only: no morphs, pipes or narrowing predicates (`string.url` included). Every validator must export with `toJsonSchema`.
- Inputs reject unknown keys: `type({ '+': 'reject', ... })`.
- A request without a body is checked as `{}`, so an operation whose body fields are all optional needs nothing sent; one that declares no body refuses any body but `{}`.
- Path parameters are strings; query values arrive as strings and are converted only where the schema declares a number, integer or boolean.
- Timestamps out are `Timestamp` (`toISOString()`); ids, in and out (path parameters included), are `Id`, never core's `Uuid`, which exports as an `anyOf`; people and communities are refs.

## Refusals

- Pass a core result through `unwrap(result)`, which returns the value or answers the refusal. Use `refuse(reason)` for a refusal of the handler's own.
- The status comes from the table in `problem.ts`. Pass `{ status }` only when that table cannot know what the code means here.
- Pass core's reason on unchanged. Something the caller may not see is core's `target.not_found` (404), never a 403 of the handler's own.
- Anything else a handler throws is a 500 that says nothing; never throw to refuse.

## Statuses

- 200 by default. Declare `status: 201` for a create (answer the created resource) and `status: 204` for an answer with no body (no `response` then; the handler returns nothing).

## Action budgets

- Before a write the website counts, call `await spendActionBudget(caller, scope)` (`budget.ts`) with the scope the form spends: `comment`, `report`, `link-preview` or `resolve`. It shares the form's per-account budget and refuses 429 with Retry-After.
- Never spend `community-create`: core spends it. Never add a throttle scope.
- Creating a post counts against the site's post limit after the precheck, `countSitePost(caller)` (`budget.ts`; core `posts/limit.ts`, the one the composer counts): refused 429 `rate.limited` with Retry-After, and the count is given back when the post is not made.
- What the website spends before each member write (`attempt()` under `routes/`), and what the operation does:

| Action                                                                 | The website spends                                                                                                          | The operation                                                                                                                                        |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Post: create a text post                                               | the post limit (`post`, `post-wait`), after the precheck (`submit/-submit.ts` `limit`)                                      | `countSitePost(caller)` after the precheck                                                                                                           |
| Post: edit one; delete, restore                                        | none                                                                                                                        | nothing                                                                                                                                              |
| Post: create a link post; edit its link to a new address               | a create, the post limit after the precheck; `link-preview`, before the preview is fetched (`submit/-submit.ts` `throttle`) | a create, `countSitePost(caller)` after the precheck; `spendActionBudget(caller, 'link-preview')` right before `fetchLinkPreview` (Write operations) |
| Comment: reply, edit, delete                                           | `comment`, on every intent (`post/$id/comments/-form.ts`)                                                                   | `spendActionBudget(caller, 'comment')` before core's create, update or delete                                                                        |
| Vote                                                                   | none                                                                                                                        | nothing                                                                                                                                              |
| Report                                                                 | `report` (`report/index.tsx`)                                                                                               | `spendActionBudget(caller, 'report')`                                                                                                                |
| Follow, unfollow a community                                           | none                                                                                                                        | nothing                                                                                                                                              |
| Save, unsave                                                           | none                                                                                                                        | nothing                                                                                                                                              |
| Block, unblock (`resolveBlockTarget` reads only what the server holds) | none                                                                                                                        | nothing                                                                                                                                              |
| Resolve a remote address                                               | `resolve`, only when a lookup goes out (`resolve/-resolve.ts` `count`)                                                      | `spendActionBudget(caller, 'resolve')` right before `resolveLookup` (Write operations)                                                               |
| Profile edit                                                           | none                                                                                                                        | nothing                                                                                                                                              |
| Community edit                                                         | none                                                                                                                        | nothing                                                                                                                                              |
| Notifications: mark read, undo                                         | none                                                                                                                        | nothing                                                                                                                                              |

- The write budget (Before the handler) bounds every row, `none` included.

## Write operations

- A post created through the API is text or link only: no image posts until uploads have a path of their own.
- The request body never carries the preview fields core stores as given (`thumbnailUrl`, `urlContentType`, or a `url` that is an uploaded image's): the server derives them from its own preview fetch, or leaves them empty.
- Text is held to core's own validator (`checkedBy` in `operations/_write-input.ts`) before any budget is spent, so what core would refuse (a NUL, which the database cannot store, included) is a 422 that costs nothing.
- An outbound fetch happens only after the same prechecks and budget the website applies before it, in the website's order. The web modules answer a form (a composer error, a page to go to), so an operation follows their steps rather than calling them:
  - A link preview (`-submit.ts` `create` and `edit`): `authorize('post.create', ...)` or `'post.update'`, then for a create the site's post limit (`countSitePost(caller)`) and for an edit the saved post (a link stays a link, and only a new address is fetched), then `spendActionBudget(caller, 'link-preview')`, then `fetchLinkPreview`. A `site.disabled` preview means the post goes ahead without one; any other refusal is passed on.
  - Resolving an address (`-resolve.ts` `resolveForm`): a verified email, `parseLookup`, the host blocks, what the server already holds (answered without a count), an address of this server's own, the `inbox.enabled` switch, then `spendActionBudget(caller, 'resolve')`, then `resolveLookup`, then the age gate and the found host's blocks.

## Lists

- Query: `type({ '+': 'reject', ...listQuery, ...ownFields })`, or `ListQuery` alone. Answer: `Page(Item)`.
- Read the page size with `pageLimit(query)` (default 25), fetch `limit + 1` rows, and answer `pageOf(rows, limit, cursorOf)`.
- Cursors are `encodeCursor(value)` of a small JSON value (the last row's sort key and id). Read one back with `decodeCursor(Shape, query.cursor)`; a bad one is a 422 on `query.cursor`.
- Every string a cursor carries to a query has a checked form (a UUID, a time with `positionOf` in `operations/_mod.ts`, a domain), never any string.

## Tests

- Test each operation with `callOperation(operation, { caller: tokenCaller([...]), params, query, body })` from `testing.ts`. It runs the dispatcher's path after authentication and fails when a success answer does not match the declared response shape exactly, extra keys included.
- `operations.test.ts` already checks that every operation exports its validators; keep it passing.
