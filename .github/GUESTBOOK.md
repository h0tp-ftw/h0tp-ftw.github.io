# Guestbook — how to run it

Visitors sign the guestbook on the site by opening a GitHub issue in this repository (the "Sign the guestbook" button opens a small form). **Nothing appears on the site until you say so.**

## Approve a note

1. Open the issue. New notes carry the label `guestbook`.
2. Read it. If you like it, add the label **`guestbook-approved`**.
3. That's it. You can close the issue or leave it open, it makes no difference.

The note shows up on the site a couple of minutes later: adding the label starts the "Snapshot GitHub data" job, which commits the note and waits for GitHub Pages to publish it. If that run is missed for any reason, the daily run picks it up.

What gets shown: the person's GitHub username and avatar, the date they wrote it, and their text exactly as typed, on one line, cut at 280 characters. Nothing in a note is clickable; a typed-out address is just text. The newest 50 approved notes are shown.

**Plain notes only.** You approve what GitHub shows you, but the job reads the issue's source, and markdown or HTML can carry words in the source that GitHub never displays (comments, image descriptions, link titles and more). So a note that contains a `[bracket](link)`, an image, anything written like an HTML tag (`<like this>`), a table, a code block, maths or hidden text-direction characters, or that is far too long, is **not shown at all**, even with the label on. `meta.json` then lists it as "not shown". What to do: nothing, or ask the person to edit the note down to plain text and then remove and re-add the label. Its raw text is under **⋯ → Edit** on the issue, if you want to see what tripped it.

## Take a note down

Remove the `guestbook-approved` label (or delete the issue). It disappears from the site a couple of minutes later. Closing the issue does **not** take it down.

## Ignore a note

Do nothing, or close the issue without the label. It never appears.

## Fix a typo, or publish an edited note

A note is frozen the first time the job sees it approved: if its author (or you) edits the issue afterwards, the site keeps showing the text you approved. That is on purpose, so nobody can get a nice note approved and then swap the text.

What is frozen: the text and the username as they were. What is not: the avatar, which follows the account. If the person later renames or deletes their account, the note keeps the old username and simply loses its profile link.

This also holds for notes that are not on the page: one that was left out (empty, or not plain text), and ones older than the newest 50. The job remembers every approved note in `assets/data/guestbook-record.json`; leave that file alone.

To publish the edited text: **remove the `guestbook-approved` label and add it again.** Adding it again counts as a fresh approval of whatever the issue says now, so read it first.

One gap to know about: the text is read when the job runs, a minute or two after you add the label. An edit made in that short window is what gets published. If a note matters to you, look at the site afterwards.

## What this needs on GitHub

- **Issues enabled** for this repository (Settings → General → Features → Issues).
- The two labels, `guestbook` and `guestbook-approved`. The job creates them on its first run after this is merged. If you would rather not wait, create them by hand with exactly these names.
- All of this only works from the default branch (`main`): GitHub starts the job for label changes only when the workflow file is there.

## If a note does not show up

1. Actions tab → "Snapshot GitHub data": is there a run from when you added the label, and did it finish? Its summary page shows what it did. (A run that says "skipped" belongs to some other label change, and a "cancelled" one was waiting in line and got replaced by a newer run that does the same work. Both are normal.)
2. Open `assets/data/meta.json` on the site and look at `datasets.guestbook`: `count` is the number of published notes, and a `note` explains anything unusual, for example that the guestbook could not be read this time (the published notes are kept as they were) or that a note is "not shown" because it is not plain text (see above) or has no text. Such a note stays out even if its author fixes it later; to show it then, remove the label and add it again.
3. Check the label's spelling: only `guestbook-approved` publishes.
4. If the run failed at committing, or `meta.json` says a label could not be created: the workflow asks for the permissions it needs itself, but a repository or organisation setting can still refuse them. Check Settings → Actions → General → Workflow permissions ("Read and write permissions"), and that no branch protection blocks the Actions bot on `main`.
5. Still nothing after the next daily run: Actions tab → "Snapshot GitHub data" → "Run workflow".

## Good to know

- Every new note starts a run that shows as "skipped" in the Actions list, because the form puts the `guestbook` label on it. It does no work and costs nothing.
- Each approval or take-down is one small commit to `main` by the job ("chore(data): refresh GitHub data snapshot"). Approve several in one go and they end up in one or two commits.
- You get GitHub's usual notification for each new issue. That is the price of using issues; mute or filter them as you like.
- Deleting the `guestbook-approved` label itself (on the repository's Labels page) takes everything down at the next daily run, and the job then creates the label again, empty.

## See it filled before anyone signs

Open the site with `?guestbook=demo` at the end of the address (for example `https://h0tp-ftw.github.io/?guestbook=demo#guestbook`). It shows eight made-up notes and touches no data.

## Turn it off

See "guestbook → Turning it off" in `AGENTS.md`.
