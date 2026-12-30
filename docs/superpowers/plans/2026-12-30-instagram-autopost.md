# Instagram Auto-posting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Post each new release's cover to Instagram once, at a time editable from a queue on the admin page.

**Architecture:** Pure posting rules in one module shared by the admin page and a Node job. A separate GitHub Actions workflow runs the job, which reads the site's data, publishes through Meta's API and records results in the repository.

**Tech Stack:** Node 22 (no npm packages), `node:test`, GitHub Actions, Instagram API with Instagram Login (`https://graph.instagram.com`), plain browser JavaScript.

**Spec:** `instagram-autopost-design.md`. Repository: `josiahmikel/fwb27` (written against commit `e964d6a`). Start from a fresh clone on a branch; the Mac copy in `Documents/Fridae Studios` is behind.

## Global Constraints

- No npm packages and no `package.json`.
- Times are `America/Los_Angeles`. Default post time `10:00`.
- Default caption, exactly: `{title} by {artist}, out now. Link in bio.`
- Job schedule `*/15 * * * *`.
- Auto-window: release date no more than 3 days before today. Late hold: more than 7 days past the set time. Failures before publishing: 3 attempts.
- The repository is public: no titles, artists, covers or readable keys in `data/instagram-state.json`, in `autopost` settings, or in commit messages.
- A release is keyed by `upc:<barcode without leading zeros>`, else `id:<id>` (`releaseKey` in `scripts/overrides.mjs`).
- Auto-post is off until the test post has worked.
- Do not merge or push to `main` without the owner's approval: a push deploys the live site.

## Review Focus

1. Saving the results is rejected because another job pushed first: nothing publishes unless the "posting" marker is saved (Task 3).
2. Post times around the daylight saving change: the clock time shown is the clock time posted (Task 1).
3. A release with no barcode, whose id can change between stores: never auto-posted, only "Post now" (Task 1).
4. A newly uploaded cover that is not deployed yet: waits, without using up an attempt (Task 3).
5. A caption template that makes a caption over 2,200 characters: held with a reason (Task 1).

## Shared data shapes

```js
// data/overrides.json -> autopost (written by the admin page)
{ enabled: false, defaultTime: '10:00', caption: '...',
  releases: { 'upc:123': { date: '2027-01-08', time: '18:30', skip: true, now: '<ISO>', resolve: { action: 'posted' | 'retry', at: '<ISO>' } } } }

// data/instagram-state.json (written only by the job)
{ seededAt: null, tokenRefreshedAt: null,
  posts: { 'upc:123': { status: 'queued'|'backlog'|'posting'|'posted'|'failed'|'check', at: '<ISO>', attempts: 0, error: '', mediaId: '' } } }
```

---

### Task 1: Posting rules

**Files:** Create `site/admin/ig-rules.mjs`, `tests/ig-rules.test.mjs`. Modify `scripts/serve.mjs` (serve `.mjs` as `text/javascript`).

**Interfaces (Produces):** no imports, so it runs in Node and the browser.
- `DEFAULTS = { enabled:false, defaultTime:'10:00', caption:'{title} by {artist}, out now. Link in bio.' }`
- `laToUtc(date: 'YYYY-MM-DD', time: 'HH:MM'): number` (ms)
- `laDate(ms): 'YYYY-MM-DD'`
- `dueAt(release, autopost, key): number`: `now` override first, then per-release date/time, then release date and default time
- `buildCaption(template, release, handles): string`: `{artist}` becomes `@handle` when known (handle keys are lower case)
- `decide({ release, key, autopost, entry, now }): { action: 'post'|'wait'|'ignore'|'hold', reason?: string }`
- `seed(releases, keys, state, now): state`: marks releases dated today or earlier as `backlog` once

- [ ] **Step 1: Write the failing tests**

```js
const R = { title:'Song', artist:'creaturethief', date:'2027-01-08', upc:'123' };
const on = { ...DEFAULTS, enabled:true, releases:{} };
const at = (d,t) => laToUtc(d,t);
const run = (o={}) => decide({ release:R, key:'upc:123', autopost:on, entry:undefined, now:at('2027-01-08','10:00'), ...o });

test('LA time, winter and summer', () => {
  assert.equal(new Date(at('2027-01-08','10:00')).toISOString(), '2027-01-08T18:00:00.000Z');
  assert.equal(new Date(at('2027-07-09','10:00')).toISOString(), '2027-07-09T17:00:00.000Z');
});
test('daylight saving days keep the clock time', () => {
  assert.equal(new Date(at('2027-03-14','10:00')).toISOString(), '2027-03-14T17:00:00.000Z');
  assert.equal(new Date(at('2027-11-07','10:00')).toISOString(), '2027-11-07T18:00:00.000Z');
});
test('waits, then posts', () => {
  assert.equal(run({ now:at('2027-01-08','09:59') }).action, 'wait');
  assert.equal(run().action, 'post');
});
test('off waits, but Post now still posts', () => {
  const off = { ...on, enabled:false };
  assert.equal(run({ autopost:off }).action, 'wait');
  assert.equal(run({ autopost:{ ...off, releases:{ 'upc:123':{ now:new Date(at('2027-01-08','09:00')).toISOString() } } } }).action, 'post');
});
test('skip, posted, backlog, posting and check never post', () => {
  assert.equal(run({ autopost:{ ...on, releases:{ 'upc:123':{ skip:true } } } }).action, 'ignore');
  for (const status of ['posted','backlog']) assert.equal(run({ entry:{ status } }).action, 'ignore');
  for (const status of ['posting','check']) assert.equal(run({ entry:{ status, at:'2027-01-08T00:00:00Z' } }).action, 'hold');
});
test('old discovery is ignored, tracked late release is held', () => {
  const now = at('2027-01-20','12:00');
  assert.equal(run({ now }).action, 'ignore');
  assert.equal(run({ now, entry:{ status:'queued' } }).action, 'hold');
});
test('three failed attempts hold', () => assert.equal(run({ entry:{ status:'failed', attempts:3 } }).action, 'hold'));
test('no barcode is held', () => assert.equal(run({ release:{ ...R, upc:'' }, key:'id:x' }).action, 'hold'));
test('caption uses the handle', () => assert.equal(buildCaption(DEFAULTS.caption, R, { creaturethief:'creaturethief' }), 'Song by @creaturethief, out now. Link in bio.'));
test('over-long caption is held', () => assert.equal(run({ autopost:{ ...on, caption:'x'.repeat(2201) } }).action, 'hold'));
```

A `now` override also lifts the late hold, the no-barcode hold and the 3-attempt hold. A `resolve` newer than `entry.at` applies `posted` (ignore) or `retry` (post).

- [ ] **Step 2:** Run `node --test tests/`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement the interfaces. `laToUtc` reads the zone offset with `Intl.DateTimeFormat(..., { timeZoneName:'shortOffset' })`, as `scripts/due.mjs` does, but at the target instant rather than at midnight.
- [ ] **Step 4:** Run `node --test tests/`. Expected: PASS.
- [ ] **Step 5:** Commit `add instagram posting rules`.

### Task 2: Instagram client, stored key and setup

**Files:** Create `scripts/instagram/api.mjs`, `scripts/instagram/token.mjs`, `scripts/instagram-setup.mjs`, `tests/ig-api.test.mjs`.

**Interfaces (Produces):**
- `makeApi({ token, fetch }) => { userId(), createContainer(imageUrl, caption), waitReady(containerId), publish(containerId), refresh() }`; `publish` returns the media id, `refresh` the new token
- `seal(token: string, key: base64 32 bytes): object`, `open(sealed, key): string` (AES-256-GCM, `node:crypto`)

Calls: `GET /me?fields=user_id`; `POST /{id}/media` (`image_url`, `caption`); `GET /{container}?fields=status_code` until `FINISHED`, failing on `ERROR` or `EXPIRED`; `POST /{id}/media_publish` (`creation_id`); `GET /refresh_access_token?grant_type=ig_refresh_token`. Check each against Meta's current docs before coding.

- [ ] **Step 1: Write the failing tests**: `open(seal('abc',k),k) === 'abc'`; `open` with another key throws; the sealed JSON does not contain `abc`; with a fake `fetch`, `createContainer` sends `image_url` and `caption`; `waitReady` rejects on `ERROR`; an API error message never contains the token.
- [ ] **Step 2:** Run `node --test tests/`. Expected: FAIL.
- [ ] **Step 3:** Implement. The setup script reads the Instagram token from a hidden terminal prompt, generates the 32-byte key, writes `data/instagram-token.enc.json`, and prints the key once for the owner to save as the GitHub secret `IG_TOKEN_KEY`.
- [ ] **Step 4:** Run `node --test tests/`. Expected: PASS.
- [ ] **Step 5:** Commit `add instagram client and key storage`.

### Task 3: The posting job

**Files:** Create `scripts/instagram-post.mjs`, `tests/ig-post.test.mjs`.

**Interfaces:**
- Consumes: Tasks 1 and 2; `loadOverrides`, `applyOverrides`, `releaseKey` from `scripts/overrides.mjs`; `DEFAULT_INSTAGRAM` from `scripts/render.mjs`.
- Produces: `runJob({ root, now, api, save, reachable, dryRun }): Promise<{ posted: string[], held: string[] }>`. `save(state, message)` commits and pushes, and throws if it cannot. `reachable(url): Promise<boolean>`.

Releases come from `site/data/releases.json` with hand edits applied. A relative cover is prefixed with `siteUrl`. Every UPC in `data/pending-upcs.txt` with no entry gets `queued`. Seed on the first run with `enabled: true`.

Order per release: check cover, create container, wait, `save` with `posting`, publish, `save` with `posted`.

- [ ] **Step 1: Write the failing tests** (temporary folder, fake `api` and `save`):
  - `posts once`: two runs, one `publish` call.
  - `marker is saved before publish`: the call order is `save(posting)`, `publish`, `save(posted)`.
  - `no publish when the marker cannot be saved`: `save` throws; `publish` not called.
  - `publish error becomes check`: status `check`, not retried next run.
  - `container error counts an attempt`: status `failed`, `attempts === 1`.
  - `unreachable cover waits`: no API call, `attempts` unchanged.
  - `hidden release is not posted`; `first enabled run posts nothing from the back catalog`.
  - `dry run calls neither api nor save`.
  - `state has no titles`: the saved JSON does not contain the release title or artist.
- [ ] **Step 2:** Run `node --test tests/`. Expected: FAIL.
- [ ] **Step 3:** Implement. Run as a script: `save` does `git commit`, `git pull --rebase`, `git push`, retrying 3 times; refresh the token when `tokenRefreshedAt` is over 7 days old and save it; exit non-zero if anything failed or became `check`.
- [ ] **Step 4:** Run `node --test tests/`. Expected: PASS.
- [ ] **Step 5:** Commit `add instagram posting job`.

### Task 4: Schedule it on GitHub

**Files:** Create `.github/workflows/instagram.yml`. Modify `.github/workflows/update.yml`.

- [ ] **Step 1:** Add the workflow: triggers `schedule` (`*/15 * * * *`), `workflow_dispatch` (input `dry_run`, default `true`) and `push` to `main` on `data/overrides.json`; `permissions: contents: write`; `concurrency: { group: instagram, cancel-in-progress: false }`; Node 22; env `IG_TOKEN_KEY` from secrets; run `node --test tests/`, then `node scripts/instagram-post.mjs`. With no `data/instagram-token.enc.json` the script prints `not set up` and exits 0.
- [ ] **Step 2:** In `update.yml`, run `git pull --rebase` before `git push`, so a results commit cannot make the site update fail.
- [ ] **Step 3:** Run `node scripts/instagram-post.mjs --dry-run`. Expected: a list of what it would do, and `git status` unchanged.
- [ ] **Step 4:** Commit `run instagram job every 15 minutes`.

### Task 5: Admin page Instagram tab

**Files:** Create `site/admin/instagram.js`, `tests/ig-admin.test.mjs`, and `site/admin/ig-rows.mjs`. Modify `site/admin/index.html` (an `Instagram` button in `#seg-act`, its branch in `wireBar`, the script tag).

**Interfaces:**
- `queueRows({ live, upcoming, autopost, state, now }): { queue: Row[], posted: Row[], attention: Row[] }`, `Row = { key, title, cover, at: number|null, live: boolean, status, reason }`
- `saveAutopost(mutate)`: reads `data/overrides.json` from GitHub, changes only `autopost`, writes it with `ghPut`, updates `ov.autopost`. Commit message `Admin: Instagram queue`.
- State is read through the GitHub contents API, since result commits do not redeploy the site. `loadSite` also takes `autopost` from GitHub when connected, so a later release edit does not undo a queue change.

The tab matches the existing drawer style (`drawer(html)`): switch, default time, caption, then Queue (date and time inputs, Skip, Post now), Posted, Needs attention (`It posted`, `Post again`). Post now is disabled until live and asks for confirmation. Without a GitHub connection the tab is read-only and says why.

- [ ] **Step 1: Write the failing tests** for `queueRows`: a delivered release not yet live appears in `queue` with `live:false` and time 10:00 on its date; a skipped one stays in `queue` with status `skip` (so it can be undone); `posted` entries are in `posted`; `check` and `failed` with 3 attempts are in `attention`; the queue is sorted by `at`.
- [ ] **Step 2:** Run `node --test tests/`. Expected: FAIL.
- [ ] **Step 3:** Implement the rows module, then the tab.
- [ ] **Step 4:** Run `node --test tests/`, then `node scripts/serve.mjs` and open `/admin/`. The owner types the password. Check the tab renders at desktop and phone width.
- [ ] **Step 5:** Commit `add instagram queue to admin page`.

### Task 6: Go live (with the owner)

- [ ] Owner: switch Instagram to a public Business or Creator account; create the Meta app; connect the account.
- [ ] Owner: run `node scripts/instagram-setup.mjs` and add the `IG_TOKEN_KEY` secret.
- [ ] With approval, merge to `main`. Run the workflow with `dry_run` true and read the log.
- [ ] With approval, press "Post now" on one release the owner picks. This is a real public post. Check it from an account not connected to the app.
- [ ] Only then, the owner turns Auto-post on. Confirm that the next run marks the back catalog and posts nothing.
