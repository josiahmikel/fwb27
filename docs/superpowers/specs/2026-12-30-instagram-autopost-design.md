# Instagram auto-posting: design

Status: waiting for your approval. Nothing has been built or changed.

## Why
When a release goes live on friendswithbears.com, its cover should reach the label's Instagram without anyone posting it by hand, with the post time under your control from the admin page.

## Goals
- Post each new release's cover once, with a caption.
- Show a queue on the admin page where you set or change each post time before it posts.
- Skip a release, or post a live one now.

## Not included
- Back catalog, stories, reels, carousels.
- Editing a caption per release. There is one caption template.
- Automatic collaborator invites (Meta's docs conflict on whether this setup supports them).

## Must never happen
- The same release posted twice.
- A flood of old releases.
- A post before the release is live on the site.
- Unreleased titles or covers, or an Instagram key in readable form, in the public repository.

## Approaches considered
| Approach | Trade-off |
|---|---|
| **Built into the site, run by GitHub (chosen)** | Controlled from the admin page, no new service. More to build and maintain. |
| Posting service watching the site's feed | Less to build, but managed outside the admin page, possibly paid. |
| Extra timer service for exact post times | Accurate to a minute or two, but one more account. You chose GitHub timing. |

## Admin page: Instagram tab
- Auto-post switch (off until a test post has worked).
- Default post time: 10:00 AM Pacific on the release date.
- Caption template, starting as: `{title} by {artist}, out now. Link in bio.` `{artist}` becomes the saved Instagram handle when there is one.
- **Queue:** cover, title, date and time, Skip, Post now. Delivered releases appear here before release day.
- **Posted:** cover and when it posted.
- **Needs attention:** failed or unconfirmed posts, with the reason.
- Changing the queue requires the GitHub connection the admin page already offers.

## How posting works
- A separate GitHub job runs every 15 minutes, and also when the admin page saves. GitHub can run it late.
- A release is posted when all of these are true: auto-post is on, its time has passed, it is on the site and not hidden, it has not been posted or skipped, and its cover can be downloaded publicly.
- The job uses the release as the site shows it, including your admin edits.
- A release that goes live after its set time posts as soon as it is live. If that is more than 7 days late, it waits in "Needs attention" for you.
- A release is queued automatically only if its date is today or later, or within the last 3 days. Older discoveries are ignored.
- When first switched on, everything already on the site is marked as done.

## Where things are saved
| What | Where |
|---|---|
| Switch, default time, caption, per-release time or skip | `data/overrides.json`, keyed by barcode. No titles or covers. |
| What was posted and any errors | `data/instagram-state.json`, written only by the job; the admin page reads it through GitHub |
| Instagram key | Encrypted in the repository; the password for it is a GitHub secret |

Times you set are visible in the public repository next to the barcode.

## Failures
- Before publishing, the job records that it is about to post. If it stops midway, the release is marked "check Instagram" and is never retried automatically.
- A failure that clearly happened before publishing is retried up to 3 times, then shown with the reason.
- The Instagram key lasts 60 days. The job renews it weekly and fails visibly if it cannot.

## Images
Instagram needs a JPEG, 8 MB or less, between 4:5 and 1.91:1. Store covers are JPEG, and covers uploaded on the admin page are already converted to JPEG. A pasted link to any other format or shape shows in "Needs attention".

## Your part during setup
1. Make the Instagram account a public Business or Creator account.
2. Create a free Meta developer app and connect the account.
3. Put the key and its password into GitHub secrets yourself. Don't paste them into chat.
4. Approve one test post, and check it is visible from an account unconnected to the app. That test post is real and public.

## Changes made while planning
- "Post now" works even with auto-post off, so the test post can happen first.
- A release with no barcode is never auto-posted, because its ID can change between stores and cause a double post. It offers "Post now".
- You enter the Instagram key into a setup script on your Mac, which saves it encrypted. Only its password goes into GitHub secrets. This replaces step 3 above.

## Testing before it goes live
- Automated tests for the posting rules: timing, Pacific daylight saving, skip, hidden, late releases, no double posts.
- A practice mode that reports what it would post without posting.

## Left to the builder
File and function layout, the exact look of the tab (matching the current admin page), and error wording.

## References
- [Meta: content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing)
- [Meta: platform overview and access levels](https://developers.facebook.com/docs/instagram-platform/overview)

## Change, 2026-12-30: Unified Login

Meta does not offer Instagram Login to newer apps, so the scripts use the Instagram API with Unified Login: host graph.facebook.com, account found with GET me/assigned_instagram_accounts, and a system-user key set to never expire (no weekly renewal). This replaces the Instagram Login and 60-day key details above.
