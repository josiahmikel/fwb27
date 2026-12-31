# Instagram Content Planner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace the admin Instagram grid with a calendar that plans release posts and the owner's own posts.

**Architecture:** Own posts and replacements live in one encrypted file the admin page writes and the job reads. Pure modules hold the crypto, the rules and the calendar layout so Node tests cover them; `instagram.mjs` only draws and saves.

**Tech Stack:** Plain ES modules, WebCrypto, node:test, GitHub Actions.

**Spec:** docs/superpowers/specs/2026-12-30-instagram-planner-design.md

## Global Constraints
- No dependencies, no build step. Pacific time. Monday-first weeks.
- Public repo: no captions, titles, artists or readable pictures in state, file names or commit messages.
- AES-256-GCM, PBKDF2-SHA256, 600000 rounds, `{v,iter,salt,iv,data}` (as `site/admin/upcoming.json`).
- Pictures 1080x1080 JPEG, centre-cropped, no border, at most 8 MB.
- Every change test-first; `node --test tests/*.test.mjs` stays green.
- Do not push to main until the owner approves the finished calendar.

## Review Focus
- Wrong or changed admin password: the calendar says so and does not overwrite the planner file.
- Two devices saving at once: neither loses the other's post.
- An own post deleted or moved while the job is running: it does not publish.
- A replacement that cannot be decrypted: the release post is held, not posted with the original.
- Daylight saving days and month edges: a post shows on its Pacific date.

---

### Task 1: Encrypted planner store
**Files:** Create `site/admin/ig-crypto.mjs`, `tests/ig-crypto.test.mjs`; Modify `site/admin/instagram.mjs`.

**Produces:**
- `lock(value, password) -> Promise<{v,iter,salt,iv,data}>`, `unlock(file, password) -> Promise<value>` (bytes: `lockBytes` / `unlockBytes`).
- Planner shape: `{ posts: { [id]: {date,time,caption,image,skip?,now?,resolve?} }, replaced: { [releaseKey]: {caption?,image?} } }`; `id` is `own:<random hex>`; `image` is `data/planner/<random hex>.json`.
- `savePlanner(mutate, {conn,password,fetch}) -> Promise<planner>`: sha-checked retry like `saveOverrides`; throws without writing if the existing file will not unlock.

- [ ] Failing tests: round trip; wrong password rejects; Node's `scripts/admin.mjs` format unlocks; `savePlanner` re-applies on 409; wrong password makes no PUT.
- [ ] Implement, run, commit.

### Task 2: Posting own content
**Files:** Modify `site/admin/ig-rules.mjs`, `scripts/instagram-post.mjs`, `.github/workflows/instagram.yml`; Test `tests/ig-post.test.mjs`, `tests/ig-rules.test.mjs`.

**Consumes:** Task 1.

**Produces:** `decideOwn({post, entry, now}) -> {action:'post'|'wait'|'hold'|'ignore', reason?}`; `runJob` also takes `password` and `deploy()`.

- [ ] Failing tests: due own post publishes with auto-post off; future one waits; over 7 days holds; skip ignored; publishes once; delete during processing cancels; no password leaves own posts and says so; due picture not yet public writes `site/ig-square/<random>.jpg`, calls `deploy()` once, posts on a later run; replacement caption and picture used; unreadable replacement holds; state holds no caption; failed publish becomes `check`.
- [ ] Implement. Workflow: `ADMIN_PASSWORD` secret, `actions: write`, `deploy()` runs `gh workflow run update.yml`; also trigger on pushes to `data/planner.enc.json`. Posted own pictures are removed from `site/ig-square/`.
- [ ] Run, commit.

### Task 3: Calendar layout
**Files:** Create `site/admin/ig-calendar.mjs`, `tests/ig-calendar.test.mjs`; Modify `site/admin/ig-rows.mjs`.

**Produces:**
- `monthGrid('2027-01') -> [[{date,inMonth}×7]…]`, `shiftMonth(ym, n)`.
- `entries({releaseRows, planner, state, now}) -> [{id,kind:'auto'|'yours',status,date,time,caption,image,cover,title,draggable}]`.

- [ ] Failing tests: January 2027 starts Monday 28 December; year rollover; DST weekends; replaced release is `yours`; posted is not draggable; undated releases listed separately.
- [ ] Implement, run, commit.

### Task 4: Calendar screen
**Files:** Modify `site/admin/instagram.mjs`, `site/admin/index.html`; Test `tests/ig-admin.test.mjs`.

**Consumes:** Tasks 1 and 3.

- [ ] Failing tests for `moveEntry(entry, date) -> {target:'autopost'|'planner', patch}`: release writes autopost date/time; own post writes planner; posted returns null; a past date is flagged for confirmation.
- [ ] Draw: month header with arrows, Today, New post, Settings; day cells with picture, time, Auto/Yours marker, status; drag and drop; side panel (preview, date, time, picture, caption, usernames, Skip, Post now, Use release cover, Delete); dated list under 800px. Pass the login password into `panel(ctx)`.
- [ ] Picture upload squares in a canvas, then `lockBytes`.
- [ ] Check in the browser with a throwaway password and a stubbed GitHub API at desktop and phone widths: add, edit, drag, replace, restore, delete. No real posts.
- [ ] Run all tests, commit.

## Before going live
Owner adds the `ADMIN_PASSWORD` secret, approves the push to main, then one real own-post test.
