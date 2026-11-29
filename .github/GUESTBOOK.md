# Guestbook — how to run it

Visitors sign the guestbook on the site by opening a GitHub issue in this repository (the "Sign the guestbook" button opens a small form). **Nothing appears on the site until you say so.**

## Approve a note

1. Open the issue. New notes carry the label `guestbook`, and GitHub notifies you about them the same way it does for any new issue in this repository.
2. Read it. If you like it, add the label **`guestbook-approved`**.
3. That's it. You can close the issue or leave it open, it makes no difference.

The note shows up on the site a couple of minutes later: adding the label starts the "Snapshot GitHub data" job, which commits the note and waits for GitHub Pages to publish it. If that run is missed for any reason, the daily run picks it up.

What gets shown: the person's GitHub username and avatar, the date they wrote it, and their text as plain text, on one line, cut at 280 characters. Links, images, HTML and formatting are stripped. The newest 50 approved notes are kept.

## Take a note down

Remove the `guestbook-approved` label (or delete the issue). It disappears from the site a couple of minutes later. Closing the issue does **not** take it down.

## Ignore a note

Do nothing, or close the issue without the label. It never appears.

## Fix a typo, or publish an edited note

A note is frozen the moment it is published: if its author (or you) edits the issue afterwards, the site keeps showing the text you approved. That is on purpose, so nobody can get a nice note approved and then swap the text.

To publish the edited text: **remove the `guestbook-approved` label and add it again.** Adding it again counts as a fresh approval of whatever the issue says now, so read it first.

One gap to know about: the text is read when the job runs, a minute or two after you add the label. An edit made in that short window is what gets published. If a note matters to you, look at the site afterwards.

## What this needs on GitHub

- **Issues enabled** for this repository (Settings → General → Features → Issues).
- **Settings → Actions → General → Workflow permissions: "Read and write permissions"** — the data job already needs this to commit its files.
- The two labels, `guestbook` and `guestbook-approved`. The job creates them on its first run after this is merged. If you would rather not wait, create them by hand with exactly these names.
- All of this only works from the default branch (`main`): GitHub starts the job for label changes only when the workflow file is there.

## If a note does not show up

1. Actions tab → "Snapshot GitHub data": is there a run from when you added the label, and did it finish? Its summary page shows what it did. (A run that says "skipped" belongs to some other label change; that is normal.)
2. Open `assets/data/meta.json` on the site and look at `datasets.guestbook`: `count` is the number of published notes, and a `note` explains anything unusual, for example that the guestbook could not be read this time (the published notes are kept as they were) or that an issue was left out because no text remained after cleaning.
3. Check the label's spelling: only `guestbook-approved` publishes.
4. Still nothing after the next daily run: Actions tab → "Snapshot GitHub data" → "Run workflow".

## See it filled before anyone signs

Open the site with `?guestbook=demo` at the end of the address (for example `https://h0tp-ftw.github.io/?guestbook=demo#guestbook`). It shows eight made-up notes and touches no data.

## Turn it off

See "guestbook → Turning it off" in `AGENTS.md`.
