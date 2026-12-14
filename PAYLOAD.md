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

On 2026-12-14 moving Mux UI from the vendored rc.8-c4 build to the npm release raised every budget. `main` before the move and the branch were each measured on a fresh production build and a freshly created lane database, the branch three times with the same figures to 0.1 kB on every page. Every page grew by 20.0 to 24.9 kB (8.6 to 10.2%), all of it in the `vendor-mux` chunks (Mux UI and React Aria); the React chunk stayed at 55.7 kB and no app code grew. For example `/` went from 200.9 to 221.0 kB, `/post/<id>` from 234.4 to 254.6 kB and `/submit` signed in from 251.2 to 274.5 kB. Each budget is again the figure plus 5%, rounded up to 0.1 kB. Mux UI CSS went from 66.0 to 71.7 kB on every page (report-only). `/u/<handle>/edit`, `/you`, `/notifications`, `/saved` and `/admin/registration` come from a later run on a fresh database: their fixture got no reset mail in the first runs, for the reason given for 2026-11-23 above.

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

Signed in means the admin session the check carries (two-factor on). Each row is dated by its `on` in `routes.ts`. On 2026-11-23 fonts were 105.6 kB, 143.3 kB on `/settings/account`, `/you` and both `/u/<handle>` pages, 259.2 kB on `/kit`, and 112.7 kB on `/` under the feddit pack. Opening the composer sheet adds 67.7 kB of script in 22 files and 1.2 kB of CSS (of 200 kB); on 2026-11-12 it added 53.6 kB in 14 files and 1.1 kB.

Mux UI CSS was 62.6 kB on every page on 2026-11-12 and 65.7 kB on `main` before 2026-11-23, already over its report-only 65 kB; the banner, finder and community field styles take it to 66.0 kB.

| Page                                       | Signed in | Measured | Budget | On         |
| ------------------------------------------ | --------- | -------- | ------ | ---------- |
| `/`                                        | no        | 221.0    | 232.1  | 2026-12-14 |
| `/all`                                     | no        | 221.0    | 232.1  | 2026-12-14 |
| `/local`                                   | no        | 221.0    | 232.1  | 2026-12-14 |
| `/popular`                                 | no        | 221.0    | 232.1  | 2026-12-14 |
| `/moderating`                              | no        | 221.0    | 232.1  | 2026-12-14 |
| `/communities`                             | no        | 251.4    | 264.0  | 2026-12-14 |
| `/resolve`                                 | no        | 219.7    | 230.7  | 2026-12-14 |
| `/auth/sign-in`                            | no        | 219.7    | 230.7  | 2026-12-14 |
| `/auth/sign-up`                            | no        | 220.6    | 231.7  | 2026-12-14 |
| `/auth/sign-up?invite=<code>`              | no        | 220.6    | 231.7  | 2026-12-14 |
| `/auth/reset`                              | no        | 219.7    | 230.7  | 2026-12-14 |
| `/auth/reset?token=<mailed>`               | no        | 219.7    | 230.7  | 2026-12-14 |
| `/auth/two-factor`                         | no        | 219.7    | 230.7  | 2026-12-14 |
| `/auth/verify?token=<mailed>`              | no        | 219.7    | 230.7  | 2026-12-14 |
| `/auth/verify`                             | yes       | 219.7    | 230.7  | 2026-12-14 |
| `/invite/<code>`                           | no        | 219.7    | 230.7  | 2026-12-14 |
| `/settings/account`                        | yes       | 219.7    | 230.7  | 2026-12-14 |
| `/settings/security`                       | yes       | 220.6    | 231.7  | 2026-12-14 |
| `/settings/blocks`                         | yes       | 237.9    | 249.8  | 2026-12-14 |
| `/u/<handle>`                              | no        | 222.2    | 233.4  | 2026-12-14 |
| `/u/<handle>/edit`                         | yes       | 220.9    | 232.0  | 2026-12-14 |
| `/you`                                     | yes       | 219.7    | 230.7  | 2026-12-14 |
| `/notifications`                           | yes       | 220.3    | 231.4  | 2026-12-14 |
| `/saved`                                   | yes       | 221.0    | 232.1  | 2026-12-14 |
| `/admin/registration`                      | yes       | 237.9    | 249.8  | 2026-12-14 |
| `/c/<handle>`                              | no        | 222.4    | 233.6  | 2026-12-14 |
| `/c/new`                                   | yes       | 222.9    | 234.1  | 2026-12-14 |
| `/c/<handle>/edit`                         | yes       | 222.9    | 234.1  | 2026-12-14 |
| `/admin/bans`                              | yes       | 239.3    | 251.3  | 2026-12-14 |
| `/admin/peers`                             | yes       | 239.3    | 251.3  | 2026-12-14 |
| `/modlog`                                  | no        | 219.7    | 230.7  | 2026-12-14 |
| `/admin/reports`                           | yes       | 238.4    | 250.4  | 2026-12-14 |
| `/admin/settings`                          | yes       | 291.4    | 306.0  | 2026-12-14 |
| `/admin/pages`                             | yes       | 238.4    | 250.4  | 2026-12-14 |
| `/admin/pages/<slug>/<language>`           | yes       | 228.8    | 240.3  | 2026-12-14 |
| `/about`                                   | no        | 219.7    | 230.7  | 2026-12-14 |
| `/instances`                               | no        | 219.7    | 230.7  | 2026-12-14 |
| `/admin/media`                             | yes       | 246.9    | 259.3  | 2026-12-14 |
| `/post/<id>`                               | no        | 254.6    | 267.4  | 2026-12-14 |
| `/post/<id>/comments/<commentId>`          | no        | 221.6    | 232.7  | 2026-12-14 |
| `/submit` (signed out, lands on sign-in)   | no        | 219.7    | 230.7  | 2026-12-14 |
| `/submit` (`e2e/composer/payload.spec.ts`) | yes       | 274.5    | 288.3  | 2026-12-14 |
| `/report?kind=post&id=<id>`                | yes       | 253.9    | 266.6  | 2026-12-14 |
| `/report/sent?n=<number>`                  | yes       | 219.7    | 230.7  | 2026-12-14 |
| `/kit`                                     | no        | 268.9    | 282.4  | 2026-12-14 |
