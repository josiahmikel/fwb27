# Instagram content planner

## Intent
The admin page's Instagram section becomes a calendar for planning everything the label posts: release posts the site queues by itself, and posts the owner writes. Everything is editable from the calendar.

## Goals
- Month calendar (Monday first, Pacific time). Each post shows its picture, time and status: scheduled, posted, skipped, needs attention.
- A marker on every post: **Auto** (queued from a release) or **Yours** (written by the owner, or a release post whose picture or caption was replaced).
- Add own posts on any day: picture, caption, date, time.
- Replace a release post's picture and/or caption with own content, and put the original back.
- Move a post by dragging it to another day, or by changing its date in the side panel.
- Side panel: preview, date, time, picture, caption, artist usernames (release posts), Skip, Post now, Delete (own posts).
- Auto-post, default time and default caption sit behind a Settings button.
- On a narrow screen the month becomes a dated list.

## Non-goals
Video, stories, carousels, hashtag tools, analytics, approval steps, editing or deleting posts already on Instagram.

## Rules
- Pictures are always square with no border; other shapes are centre-cropped.
- The Auto-post switch governs release posts only. A post the owner schedules goes out at its time whether the switch is on or off.
- An own post more than 7 days past its time waits for the owner, like a release post.
- A posted entry is read only.
- Nothing is posted twice: the existing marker-before-publish, `check` status and 3-attempt limit apply to own posts too.

## Approaches
1. **Month calendar (chosen).** Shows gaps and clusters at a glance, which is what was asked for.
2. Week view. Finer detail, but mostly empty at this release pace.
3. Agenda list. Easy on phones, but hides gaps. Used only as the narrow-screen layout.

## Privacy (builder's call, needs the owner's OK)
The repository is public. Own posts (picture and caption) and replacement content are stored encrypted with the admin password until they go out. The posting job needs the same password as a GitHub secret, `ADMIN_PASSWORD`, which the owner adds once.
- Alternative: store them unencrypted. No setup step, but anyone browsing the repository could see posts early.

## How it works
- `data/planner.enc.json`: own posts and replacements, AES-256-GCM with a PBKDF2-SHA256 (600k) key, the format `site/admin/upcoming.json` already uses. Written by the admin page.
- Pictures are squared in the browser (1080x1080 JPEG) and encrypted before upload to `data/planner/`.
- `data/instagram-state.json` records results by opaque post id, with no titles or captions.
- When an own picture is due, the job decrypts it into `site/ig-square/` under a random name, starts a site deploy, and posts on a later run once it is reachable. A post can land up to about 30 minutes after its time.
- Without the secret, the job leaves own posts alone and the calendar says why.
- A release post with a replacement that cannot be read is held, never posted with the original.
