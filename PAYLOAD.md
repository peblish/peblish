# Payload

The budget check is `e2e/payload/budget.spec.ts` (with `e2e/composer/payload.spec.ts` for `/submit` signed in): each page's first visit with a cold cache, gzip -9 for text and woff2 as sent, kB of 1000 bytes.

## The budgets

- **Script, per page, enforced.** React, React DOM and Mux UI (the `vendor-react` and `vendor-mux` chunks; the app's own chunks are not counted). Each page has its own budget, stored as `js: { budget, measured, on }` on its entry in `e2e/payload/routes.ts`; `/submit` signed in has `signedInJs` on the `/submit` entry. A page over its budget fails its test.
- **Fonts, enforced:** 270 kB, no full font file, and no Latin-extended or other slice in German either.
- **Mux UI CSS, report-only:** 65 kB, printed and noted on the test (`payload-over`) when over, never a failure.
- **Editor:** the sheet's lazy script, when it opens, stays inside 200 kB (enforced); the editor chunk on the signed-out `/submit` is report-only against the same figure; no other page loads it.
- Also enforced: no vendor package outside its named chunk, no `themes.css` rules, and every page budgeted or excused in `routes.ts`.
- **Under a brand pack** (`site.brand`, `packages/ui/src/brand`): `e2e/payload/brand.serial.spec.ts` sets the feddit pack and runs the same checks on `/kit` (the most fonts) and `/`, which also need the pack's sheet to hold only token overrides on `:root` and its faces, and its wordmark face to load. The pack adds the same files to every page: its sheet, its icons and, in the desktop header only, the wordmark face (Quicksand Bold cut to the letters of "feddit", 7.2 kB as a woff file): `/kit`'s 259.2 kB of fonts and the face make 266.4 kB, inside 270. The figures print as `payload <page> (brand pack): ..., pack css ...`.

Until 2026-11-12 the script budget was one figure for every page, 170 kB (the `/kit` gallery 180 kB), set before the Mux UI shell; the shell and Mux UI took every page to 181 to 230 kB, so the check could only report, and each page now has its own budget instead.

## How the script budgets were set

On 2026-11-12, `main` at ccfc0db (Mux UI rc.7): a fresh `pnpm build`, then the payload specs three times, each on a freshly created lane database. The three runs printed the same figures to 0.1 kB on every page, and the same size for every chunk, so nothing varied. Each budget is the measured figure plus 5%, rounded up to 0.1 kB, and stored as that number: nothing is computed when the check runs.

On 2026-11-23 the site banner, the width setting and the community finder raised 39 budgets (38 pages and `/submit` signed in). The figures come from two production builds of the same commit, CI's and a local one, which printed the same figures to 0.1 kB on every page; each budget is again the figure plus 5%, rounded up to 0.1 kB. `/u/<handle>/edit`, `/you`, `/notifications` and `/admin/registration` are from the local build alone: in both first runs their fixture got no reset mail, since every failed page restarts a worker that seeds again and asks for one, and the server takes at most 10 reset requests an hour from one client address until a seed clears the counts. What grew:

- Every page, 8.4 to 9.8 kB: Mux UI's Banner and its icons, since the server draws the site banner on every page whenever one is published, with or without scripts; and Mux UI's Skeleton in the finder's loading placeholder, which comes with the page so that a press on Find shows it at once.
- `/admin/settings`, 75.4 kB: the banner and width form, with the colour field (Mux UI's ColorField and React Aria's colour code, about 30 kB) and the switch that no other product page uses, and its radio groups and select.
- `/submit` signed in, 23.0 kB: Create post's community field (Mux UI's ComboBox), which takes the radio list's place as the page hydrates.

About 3 to 4 kB of each page's growth is the vendor split making more Mux files (`/` loads 31, up from 22), each compressed on its own. That, and loading the colour field only once Custom is chosen, are left for a follow-up.

On 2026-11-23 the account features measured `/saved` and `/instances` for the first time and raised `/post/<id>` by 33.0 kB, from one production build: the post page's rail draws the Follow thread switch, and Mux UI's Switch lives in its fields module with every form field (number, date, time and search fields and their React Aria code), a 29.7 kB chunk the page did not load before. Mux UI's SwitchField is a module of its own; using it, or splitting Switch out of the fields module, is left for a follow-up.

On 2026-12-12 the gallery (`/kit`) gained a small form of choice controls (a checkbox, a radio group, a switch and a select) for an end-to-end spec, and with it Mux UI chunks the gallery did not load before: 29.6 kB, from 214.4 to 244.0 kB. The figure is from CI's production build of that pull request, where the plain check and the brand-pack check printed the same number. No other page changed, and the gallery is served only when `PEBLISH_UI_KIT=1`.

On 2026-12-14 the batch, with `main`'s move from the vendored Mux UI build to 0.0.5 from npm merged in (which grew every page on `main` by 20.0 to 24.9 kB), was measured on one fresh production build, three times, each run on a freshly created lane database. The runs printed the same figures to 0.1 kB on every page; 13 pages have two figures, not three: the six new ones, which the first run did not budget yet, and seven signed-in pages the first run did not reach, for the reason given for 2026-11-23 above. React's three chunks are 60.1 kB, as on `main`, and the build puts no app code in a vendor chunk, so every difference from `main` is in `vendor-mux`. Most pages measure 1.8 to 3.1 kB less than on `main`. The pages with the batch's name cards (Mux UI's PreviewTrigger, loaded once per page) measure more: the feeds, `/saved`, `/communities` and `/c/<handle>` 6.9 kB, `/u/<handle>` 3.5 kB and `/post/<id>/comments/<commentId>` 12.0 kB, which also loads the card's own 4.8 kB chunk; under the brand pack `/` loads that chunk too and measures 232.7 kB. `/post/<id>` measures 20.0 kB less, as the rail's Follow thread switch, and with it the 29.8 kB Mux chunk of form fields, is gone; `/admin/bans` and `/admin/peers` measure 14.7 kB less, and `/admin/media`, `/admin/registration` and `/admin/reports` 19.8 to 20.2 kB less. New in the table: `/subscribed`, `/c/<handle>/mods`, `/settings/api-tokens`, `/settings/api-tokens/new` (282.1 kB, with its radio groups, select and checkboxes), `/admin/custom-code` (288.5 kB, close to `/admin/settings`) and `/admin/admins`. Mux UI CSS is 71.7 kB on every page, as on `main` (report-only).

## When a page fails

The failure names the page, its size, its budget and when the budget was measured, and the log lists the page's React and Mux chunks (each named after the routes that share it). Find what grew: compare with the same lines on `main`. If the growth is intended, re-measure and raise that page's `budget` (with its `measured` and `on`) in `routes.ts` in the same pull request, saying why in its description.

## Re-measuring

On your lane (`<lane>` as in `scripts/lane.sh`), three times, keeping the largest figure of each page:

```sh
pnpm build
docker compose -f compose.yaml exec -T postgres dropdb -U peblish --force --if-exists peblish_<lane>
lane_env=$(sh scripts/lane.sh <lane>) && eval "$lane_env"
pnpm e2e e2e/payload e2e/composer/payload.spec.ts 2>&1 | grep '^payload '
```

Each page prints `payload <page>: js <measured> of <budget>, css ..., fonts ...`; `/submit` signed in prints `payload /submit (signed in): js ...`. The new budget is the largest measured figure times 1.05, rounded up to 0.1 kB. A page added to `routes.ts` is measured the same way; `js` is required, so it cannot be added without one.

## Script, measured and budget (kB)

Signed in means the admin session the check carries (two-factor on). Each row is dated by its `on` in `routes.ts`. On 2026-11-23 fonts were 105.6 kB, 143.3 kB on `/settings/account`, `/you` and both `/u/<handle>` pages, 259.2 kB on `/kit`, and 112.7 kB on `/` under the feddit pack. On 2026-12-14 opening the composer sheet adds 68.1 kB of script in 20 files and 1.2 kB of CSS (of 200 kB); on 2026-11-12 it added 53.6 kB in 14 files and 1.1 kB.

Mux UI CSS was 62.6 kB on every page on 2026-11-12 and 65.7 kB on `main` before 2026-11-23, already over its report-only 65 kB; the banner, finder and community field styles take it to 66.0 kB.

| Page                                       | Signed in | Measured | Budget | On         |
| ------------------------------------------ | --------- | -------- | ------ | ---------- |
| `/`                                        | no        | 227.9    | 239.3  | 2026-12-14 |
| `/local`                                   | no        | 227.9    | 239.3  | 2026-12-14 |
| `/subscribed`                              | no        | 227.9    | 239.3  | 2026-12-14 |
| `/moderating`                              | no        | 227.9    | 239.3  | 2026-12-14 |
| `/communities`                             | no        | 258.3    | 271.3  | 2026-12-14 |
| `/resolve`                                 | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/sign-in`                            | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/sign-up`                            | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/sign-up?invite=<code>`              | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/reset`                              | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/reset?token=<mailed>`               | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/two-factor`                         | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/password`                           | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/check`                              | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/email?token=<any>`                  | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/finish`                             | no        | 218.5    | 229.5  | 2026-12-14 |
| `/auth/signed-in`                          | no        | 227.9    | 239.3  | 2026-12-14 |
| `/auth/google?error=google.failed`         | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/verify?token=<mailed>`              | no        | 217.7    | 228.6  | 2026-12-14 |
| `/auth/verify`                             | yes       | 217.7    | 228.6  | 2026-12-14 |
| `/invite/<code>`                           | no        | 217.7    | 228.6  | 2026-12-14 |
| `/settings/account`                        | yes       | 217.7    | 228.6  | 2026-12-14 |
| `/settings/security`                       | yes       | 218.5    | 229.5  | 2026-12-14 |
| `/settings/api-tokens`                     | yes       | 223.2    | 234.4  | 2026-12-14 |
| `/settings/api-tokens/new`                 | yes       | 282.1    | 296.3  | 2026-12-14 |
| `/settings/blocks`                         | yes       | 235.8    | 247.6  | 2026-12-14 |
| `/u/<handle>`                              | no        | 225.7    | 237.0  | 2026-12-14 |
| `/u/<handle>/edit`                         | yes       | 218.9    | 229.9  | 2026-12-14 |
| `/you`                                     | yes       | 217.7    | 228.6  | 2026-12-14 |
| `/notifications`                           | yes       | 218.2    | 229.2  | 2026-12-14 |
| `/saved`                                   | yes       | 227.9    | 239.3  | 2026-12-14 |
| `/admin/registration`                      | yes       | 217.7    | 228.6  | 2026-12-14 |
| `/admin/sign-in`                           | yes       | 218.2    | 229.2  | 2026-12-14 |
| `/admin/sign-in/google`                    | yes       | 249.9    | 262.4  | 2026-12-14 |
| `/c/<handle>`                              | no        | 229.3    | 240.8  | 2026-12-14 |
| `/c/new`                                   | yes       | 219.8    | 230.8  | 2026-12-14 |
| `/c/<handle>/edit`                         | yes       | 219.8    | 230.8  | 2026-12-14 |
| `/c/<handle>/mods`                         | yes       | 224.6    | 235.9  | 2026-12-14 |
| `/admin/bans`                              | yes       | 224.6    | 235.9  | 2026-12-14 |
| `/admin/peers`                             | yes       | 224.6    | 235.9  | 2026-12-14 |
| `/modlog`                                  | no        | 217.7    | 228.6  | 2026-12-14 |
| `/admin/reports`                           | yes       | 218.2    | 229.2  | 2026-12-14 |
| `/admin/settings`                          | yes       | 289.3    | 303.8  | 2026-12-14 |
| `/admin/custom-code`                       | yes       | 288.5    | 303.0  | 2026-12-14 |
| `/admin/admins`                            | yes       | 218.2    | 229.2  | 2026-12-14 |
| `/admin/pages`                             | yes       | 236.3    | 248.2  | 2026-12-14 |
| `/admin/pages/<slug>/<language>`           | yes       | 226.8    | 238.2  | 2026-12-14 |
| `/about`                                   | no        | 217.7    | 228.6  | 2026-12-14 |
| `/instances`                               | no        | 217.7    | 228.6  | 2026-12-14 |
| `/admin/media`                             | yes       | 227.1    | 238.5  | 2026-12-14 |
| `/post/<id>`                               | no        | 234.6    | 246.4  | 2026-12-14 |
| `/post/<id>/comments/<commentId>`          | no        | 233.6    | 245.3  | 2026-12-14 |
| `/submit` (signed out, lands on sign-in)   | no        | 217.7    | 228.6  | 2026-12-14 |
| `/submit` (`e2e/composer/payload.spec.ts`) | yes       | 272.1    | 285.8  | 2026-12-14 |
| `/report?kind=post&id=<id>`                | yes       | 251.8    | 264.4  | 2026-12-14 |
| `/report/sent?n=<number>`                  | yes       | 217.7    | 228.6  | 2026-12-14 |
| `/kit`                                     | no        | 267.1    | 280.5  | 2026-12-14 |
