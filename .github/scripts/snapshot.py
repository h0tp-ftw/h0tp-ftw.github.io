#!/usr/bin/env python3
"""Snapshot public GitHub data for the site into assets/data/*.json.

Why: visitors' browsers would otherwise call GitHub's unauthenticated API
directly (60 requests per hour per IP), so the Projects / Stars / People
sections stop loading after a handful of page views. Instead this script
pre-fetches the data and the site reads the static JSON; the live API is only
a last resort in the front-end.

Run daily by .github/workflows/snapshot-github-data.yml with the Actions
GITHUB_TOKEN. Also runnable by hand with no token (unauthenticated, 60 req/hr):
    python3 .github/scripts/snapshot.py

What it guarantees (each of these was a way the old version could leave the
site without data):
  * Every request is retried: network errors, timeouts, 5xx and rate limits
    (it waits for the limit to reset, within a time budget).
  * The files are independent. If one fetch fails for good, the others are
    still written and the failed one keeps its previous contents.
  * A file that has data is never replaced by an empty one. (The site treats
    an empty file as "no snapshot" and would send every visitor to the live
    API.) If a list really became empty, delete its JSON file by hand once.
  * A person's name and bio are looked up best-effort; when a lookup fails the
    values from the previous snapshot are kept.
  * meta.json records when each file was last refreshed and what went wrong,
    so "is the snapshot working?" can be answered by opening one file.
  * snapshot.js carries the same data as a script, for the one place a page
    cannot fetch JSON: index.html opened straight from disk.
  * The model names (models.json) never fail the run: a listing that is down or
    looks wrong keeps the previous names and leaves a note in meta.json.
  * The guestbook (guestbook.json) never fails the run either: on an error the
    published notes stay as they were, with a note in meta.json. Unlike the
    other lists it may become empty: "no approved notes" is a real answer.

Exit status: 0 when every dataset is fine, 1 when at least one could not be
refreshed or was kept because GitHub answered with an empty list (the workflow
still commits what did succeed, then fails the run so the problem is visible).

Env:
  GH_USER            GitHub username (default: h0tp-ftw)
  GH_REPO            owner/name of the site's repository, whose issues hold the
                     guestbook (default: GITHUB_REPOSITORY, else <user>/<user>.github.io)
  GH_TOKEN           optional token (GITHUB_TOKEN also honoured)
  GITHUB_API_URL     API base (default https://api.github.com; set by Actions)
  SNAPSHOT_DIR       output folder (default assets/data)
  MODELS_URL         public model listing for the model names (default OpenRouter's)
"""
import datetime
import email.utils
import http.client
import json
import math
import os
import re
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request

USER = os.environ.get("GH_USER") or "h0tp-ftw"
TOKEN = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
REPO = os.environ.get("GH_REPO") or os.environ.get("GITHUB_REPOSITORY") or f"{USER}/{USER}.github.io"
API = (os.environ.get("GITHUB_API_URL") or "https://api.github.com").rstrip("/")
MODELS_URL = os.environ.get("MODELS_URL") or "https://openrouter.ai/api/v1/models"
OUT_DIR = os.environ.get("SNAPSHOT_DIR") or os.path.join("assets", "data")

TIMEOUT = 30            # seconds per request
MAX_ATTEMPTS = 5        # tries per request
MAX_SINGLE_WAIT = 300   # longest single pause for a rate limit, seconds
WAIT_BUDGET = 900       # total seconds one run may spend waiting
DETAIL_BUDGET = 500     # per-person name/bio lookups per run
DETAIL_SECONDS = 600    # ...and the time they may take in total; the rest keep old values
MAX_PAGES = 100         # 100 items per page -> 10,000 items per list

sleep = time.sleep      # replaced in tests
_waited = 0.0


class GiveUp(Exception):
    """A request that failed for good (after retries, or not worth retrying)."""

    code = None     # the HTTP status, when that is what ended it


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def _pause(seconds, why):
    """Wait, but never beyond the run's total waiting budget."""
    global _waited
    seconds = max(1.0, float(seconds))
    if _waited + seconds > WAIT_BUDGET:
        raise GiveUp(f"would wait {seconds:.0f}s ({why}) but the waiting budget is used up")
    _waited += seconds
    log(f"  waiting {seconds:.0f}s: {why}")
    sleep(seconds)


def _rate_limit_wait(err, body):
    """Seconds to wait if this HTTP error is a rate limit, else None."""
    headers = err.headers or {}
    retry_after = headers.get("Retry-After")
    if retry_after:
        try:
            return float(retry_after)
        except ValueError:
            return 60.0
    text = (body or "").lower()
    limited = headers.get("X-RateLimit-Remaining") == "0" or "rate limit" in text or "abuse" in text
    if err.code == 429 or (err.code == 403 and limited):
        reset = headers.get("X-RateLimit-Reset")
        if reset and headers.get("X-RateLimit-Remaining") == "0":
            try:
                return max(1.0, float(reset) - time.time() + 2)
            except ValueError:
                pass
        return 60.0   # secondary limit without a hint: GitHub asks for at least a minute
    return None


def request_json(url, payload=None, auth=True, with_headers=False):
    """GET (or POST a JSON payload to) url and return parsed JSON, with retries.

    with_headers=True returns (JSON, response headers) instead.
    """
    headers = {"User-Agent": f"{USER}-site-snapshot"}
    if auth:
        headers["Accept"] = "application/vnd.github+json"
        headers["X-GitHub-Api-Version"] = "2022-11-28"
        if TOKEN:
            headers["Authorization"] = f"Bearer {TOKEN}"
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"

    last = "no attempt made"
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            req = urllib.request.Request(url, data=data, headers=headers)
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                parsed = json.loads(r.read().decode("utf-8"))
                return (parsed, r.headers) if with_headers else parsed
        except urllib.error.HTTPError as e:
            try:
                body = e.read().decode("utf-8", "replace")[:500]
            except Exception:  # noqa: BLE001
                body = ""
            last = f"HTTP {e.code} {body[:120]!r}"
            wait = _rate_limit_wait(e, body)
            if wait is not None:
                if attempt == MAX_ATTEMPTS:
                    break
                if wait > MAX_SINGLE_WAIT:
                    raise GiveUp(f"{url}: rate limited for another {wait:.0f}s") from e
                _pause(wait, f"rate limited on {url}")
                continue
            if e.code >= 500 and attempt < MAX_ATTEMPTS:
                _pause(2 ** attempt, f"HTTP {e.code} on {url}")
                continue
            gave_up = GiveUp(f"{url}: {last}")
            gave_up.code = e.code
            raise gave_up from e
        except (OSError, http.client.HTTPException, ValueError) as e:
            # OSError covers URLError, timeouts, resets and TLS errors;
            # ValueError covers a body that is not valid UTF-8 JSON.
            last = f"{type(e).__name__}: {e}"
            if attempt < MAX_ATTEMPTS:
                _pause(2 ** attempt, f"{last} on {url}")
                continue
    raise GiveUp(f"{url}: gave up after {MAX_ATTEMPTS} attempts ({last})")


def api(path):
    return request_json(path if path.startswith("http") else API + path)


def paginate(path, max_pages=MAX_PAGES, first_headers=None):
    """Collect every page of a REST list endpoint (100 per page).

    first_headers: a dict that receives the response headers of the first page.
    """
    items, previous = [], None
    for page in range(1, max_pages + 1):
        sep = "&" if "?" in path else "?"
        if page == 1 and first_headers is not None:
            data, headers = request_json(f"{API}{path}{sep}per_page=100&page=1", with_headers=True)
            first_headers.update({k.lower(): v for k, v in headers.items()})
        else:
            data = api(f"{path}{sep}per_page=100&page={page}")
        if not isinstance(data, list):
            raise GiveUp(f"{path}: expected a list, got {type(data).__name__}")
        # Only an empty page ends the list (a short page may not be the last one).
        # A page identical to the one before means the server ignored ?page=.
        if not data or data == previous:
            break
        items.extend(data)
        previous = data
    return items


def trim_repo(r):
    """Keep only the repo fields the site renders.

    topics / homepage / pushed_at / created_at are optional extras (topic chips
    and search, "updated ..." labels, recency ordering); the front-end works
    without them.
    """
    topics = r.get("topics")
    return {
        "name": r.get("name"),
        "full_name": r.get("full_name"),
        "description": r.get("description"),
        "html_url": r.get("html_url"),
        "language": r.get("language"),
        "stargazers_count": r.get("stargazers_count", 0),
        "forks_count": r.get("forks_count", 0),
        "fork": bool(r.get("fork", False)),
        "owner": {"login": (r.get("owner") or {}).get("login")},
        "topics": [t for t in topics if isinstance(t, str)][:12] if isinstance(topics, list) else [],
        "homepage": r.get("homepage") or None,
        "pushed_at": r.get("pushed_at"),
        "created_at": r.get("created_at"),
    }


def fetch_repos():
    # Every repo owned by USER. Forks keep their fork flag; the site decides
    # which to show (SHOWCASE_FORKS / HIDE_REPOS in assets/site-config.js).
    return [trim_repo(r) for r in paginate(f"/users/{USER}/repos?sort=updated") if isinstance(r, dict)]


def fetch_starred():
    # The full list, so "Show all stars" never needs a live call.
    return [trim_repo(r) for r in paginate(f"/users/{USER}/starred") if isinstance(r, dict)]


def fetch_following(previous=None):
    """Everyone USER follows, each with name and bio.

    The list itself is what counts. Names and bios are looked up one person at
    a time, best-effort and within a budget; whoever is not looked up (or whose
    lookup fails) keeps the name and bio from the previous snapshot.
    """
    known = {p.get("login"): p for p in previous or [] if isinstance(p, dict)}
    people, lookups, started = [], 0, time.monotonic()
    for u in paginate(f"/users/{USER}/following"):
        if not isinstance(u, dict) or not u.get("login"):
            continue
        login = u["login"]
        old = known.get(login) or {}
        name, bio = old.get("name"), old.get("bio")
        if lookups < DETAIL_BUDGET and time.monotonic() - started < DETAIL_SECONDS:
            lookups += 1
            try:
                detail = api(f"/users/{login}")
                if isinstance(detail, dict):
                    name, bio = detail.get("name") or None, detail.get("bio") or None
            except Exception as e:  # noqa: BLE001 - a bio is never worth failing for
                log(f"  no details for {login} (keeping what we had): {e}")
        people.append({
            "login": login,
            "html_url": u.get("html_url") or f"https://github.com/{login}",
            "avatar_url": u.get("avatar_url") or f"https://github.com/{login}.png",
            "name": name,
            "bio": bio,
        })
    return people


# ---- model names -----------------------------------------------------------
#
# The setup section shows a few model names ("Claude Opus 4.6", "Gemini 3.7 Flash").
# Each family below is resolved from OpenRouter's public model list (no key needed),
# which carries every big provider's models with ids like "anthropic/claude-opus-4.6".
#
# An id only counts when its name part (after "provider/") matches the family's
# pattern *completely*: anything extra — "-preview", "-exp", "-mini", "-lite",
# "-image", "-chat", a date, a ":free" / ":thinking" variant — simply does not match,
# so new kinds of side models are left out without having to be listed first.
# Versions are compared as numbers (4.10 > 4.9), ties go to the newest "created".
# The display name comes from the family's template, not from the listing, so the
# wording stays consistent. To add a family: one line here, then a chip with
# data-model="<key>" in index.html (see AGENTS.md).

# A version: 4, 4.6, 2.5.1 — or with one hyphen, as some ids write it (4-5, 3-5). The
# first number is one or two digits without a leading zero; a hyphen part is a single
# digit with nothing numeric after it. So dates (gpt-2025, -20250514, -0709, -1212),
# revisions (-001), sizes (gpt-4-32k, -32) and chains (4-11-20, 5-8-7) are never read
# as a version. (A two-digit minor must use a dot: 4.10, not 4-10.)
V = r"((?:0|[1-9]\d?)(?!\d)(?:(?:\.\d+){1,2}|-\d(?!\d|-\d))?)"

MODEL_FAMILIES = {
    # key:            (provider,    id patterns (name part, full match),                  display template)
    "claude-opus":    ("anthropic", (rf"claude-opus-{V}", rf"claude-{V}-opus"),               "Claude Opus {v}"),
    "claude-sonnet":  ("anthropic", (rf"claude-sonnet-{V}", rf"claude-{V}-sonnet"),           "Claude Sonnet {v}"),
    "claude-haiku":   ("anthropic", (rf"claude-haiku-{V}", rf"claude-{V}-haiku"),             "Claude Haiku {v}"),
    # Google's stable releases may carry a "-001" style revision number.
    "gemini-pro":     ("google",    (rf"gemini-{V}-pro(?:-\d{{3}})?",),                     "Gemini {v} Pro"),
    "gemini-flash":   ("google",    (rf"gemini-{V}-flash(?:-\d{{3}})?",),                   "Gemini {v} Flash"),
    "gpt":            ("openai",    (rf"gpt-{V}",),                                           "GPT-{v}"),
    "gpt-codex":      ("openai",    (rf"gpt-{V}-codex",),                                     "GPT-{v}-Codex"),
    "grok":           ("x-ai",      (rf"grok-{V}",),                                          "Grok {v}"),
}

MIN_LISTING = 40        # a real listing has hundreds of models; fewer means something broke
_notes = {}             # dataset -> a problem worth recording in meta.json without failing the run


def _version(text):
    """The first version number in text as a tuple ("Claude Opus 4.6" -> (4, 6)), else None."""
    m = re.search(r"\d+(?:\.\d+)*", str(text or ""))
    return tuple(int(p) for p in m.group(0).split(".")) if m else None


def _cmp(a, b):
    """Compare two version tuples: 1 if a is higher, -1 if lower, 0 if equal (4 == 4.0)."""
    n = max(len(a), len(b))
    a, b = a + (0,) * (n - len(a)), b + (0,) * (n - len(b))
    return (a > b) - (a < b)


def resolve_families(listing):
    """{family: {name, version, id, created}} for every family the listing has a match for."""
    best = {}
    for m in listing:
        if not isinstance(m, dict) or not isinstance(m.get("id"), str):
            continue
        mid = m["id"].strip().lower()
        provider, _, slug = mid.partition("/")
        if not slug or ":" in slug:                    # ":free", ":thinking", ":beta", ... variants
            continue
        created = m.get("created")
        ok = isinstance(created, (int, float)) and not isinstance(created, bool) and math.isfinite(created)
        created = created if ok else 0                  # missing, text, NaN, Infinity -> 0
        for key, (prov, patterns, template) in MODEL_FAMILIES.items():
            if provider != prov:
                continue
            for pattern in patterns:
                hit = re.fullmatch(pattern, slug)
                if not hit:
                    continue
                text = hit.group(1).replace("-", ".")      # "4-5" -> "4.5"
                version = _version(text)
                cur = best.get(key)
                order = 1 if cur is None else _cmp(version, cur[0])
                if order > 0 or (order == 0 and created > cur[1]["created"]):
                    best[key] = (version, {"name": template.format(v=text), "version": text,
                                           "id": m["id"].strip(), "created": int(created)})
                break
    return {key: best[key][1] for key in MODEL_FAMILIES if key in best}


def fetch_models(previous=None):
    """Latest stable model names per family, from a public model listing.

    Never fatal (the run is not failed for it; problems go to meta.json as a note),
    never goes backwards (a family whose new answer is an older version keeps the
    newer one it had), and when the listing looks broken everything stays as it was.
    A family the listing has nothing for keeps its previous entry; with none, the
    page keeps the name written in its HTML.
    """
    previous = previous if isinstance(previous, dict) else {}
    has_families = isinstance(previous.get("families"), dict)
    old = previous["families"] if has_families else {}
    old = {k: v for k, v in old.items() if isinstance(v, dict) and isinstance(v.get("name"), str) and v["name"].strip()}
    legacy = previous.get("gemini_flash") if isinstance(previous.get("gemini_flash"), str) else None
    if not has_families and legacy and _version(legacy):
        # A models.json from before families existed: its one name still counts. Once
        # the file has a "families" object this is never used again, so deleting a
        # family's entry really does let the listing decide afresh.
        old["gemini-flash"] = {"name": legacy, "version": ".".join(map(str, _version(legacy)))}

    families, updated, problems = dict(old), previous.get("updated"), []
    try:
        data = request_json(MODELS_URL, auth=False)
        listing = data.get("data") if isinstance(data, dict) else None
        if not isinstance(listing, list) or len(listing) < MIN_LISTING:
            raise GiveUp(f"the model listing looks broken ({len(listing) if isinstance(listing, list) else 'no'} entries)")
        found = resolve_families(listing)
        if not found:
            raise GiveUp("the model listing had none of the model families")
        for key, entry in found.items():
            before = old.get(key)
            was = _version(before.get("version") or before.get("name")) if before else None
            if was and _cmp(was, _version(entry["version"])) > 0:
                problems.append(f"{key}: the listing's newest is {entry['name']}, older than the saved "
                                f"{before['name']}; kept {before['name']}")
                log(f"  models: {problems[-1]}")
                continue
            families[key] = entry
        missing = [k for k in MODEL_FAMILIES if k not in found]
        if missing:
            problems.append("no current model found for " + ", ".join(missing) + "; kept what was there")
            log(f"  models: {problems[-1]}")
        updated = now_iso()
    except Exception as e:  # noqa: BLE001 - a model name is never worth failing the run for
        problems.append(f"model listing unavailable, kept the previous names: {str(e)[:200]}")
        log(f"  models: {problems[-1]}")
    if problems:
        _notes["models"] = "; ".join(problems)[:600]

    out = {"gemini_flash": (families.get("gemini-flash") or {}).get("name") or legacy or "Gemini Flash"}
    if updated:
        out["updated"] = updated
    out["source"] = MODELS_URL
    # Families in the table's order; an entry the table does not know (a family that was
    # removed, or one added by hand) is left alone and kept at the end.
    order = [k for k in MODEL_FAMILIES if k in families] + sorted(k for k in families if k not in MODEL_FAMILIES)
    out["families"] = {k: families[k] for k in order}
    return out


# ---- guestbook -------------------------------------------------------------
#
# Visitors sign by opening an issue in the site's repository (the "guestbook" issue
# form). Nothing is shown until the owner adds the label GUESTBOOK_APPROVED to that
# issue; taking the label off again (or deleting the issue) unpublishes it on the
# next run. Closed issues count like open ones.
#
# This is other people's text on his page, so:
#   * only the approved label publishes - nothing else about an issue does;
#   * plain notes only. The owner approves what GitHub SHOWED him, and this job
#     reads the source, where markdown and HTML can carry words that are never
#     shown (comments, tags, image descriptions, link titles and addresses, link
#     and footnote definitions, the first line of a code fence, collapsed
#     <details>, invisible maths). Telling those apart reliably would mean
#     rebuilding GitHub's renderer, so this does not try: a note whose source
#     COULD hide text (see NOT_PLAIN) is left out whole, with a line in meta.json.
#     Everything else is published as typed: "a < b", "I <3 this", typed-out
#     addresses, emoji, *stars*;
#   * what is published is the visitor's own characters on one line, minus control
#     / invisible / direction-changing ones, cut at GUESTBOOK_MAX_CHARS. It may
#     contain "<" or "&": the page inserts notes with textContent only, and
#     snapshot.js carries "<" as \u003c;
#   * an approved note is frozen - text and login - from the first run that sees
#     it, whether or not it is shown (a note that was left out, or one beyond
#     the newest GUESTBOOK_MAX_ENTRIES, is remembered too). Editing the issue
#     afterwards changes nothing. It is read again only when the approved label
#     was put on again after the run that read it ("read_at"). The memory is
#     guestbook-record.json, next to guestbook.json;
#   * no display names: only the login, as it was when the note was read (a
#     display name is free text that can be changed to anything afterwards).

GUESTBOOK_LABEL = "guestbook"                 # put on new notes by the issue form
GUESTBOOK_APPROVED = "guestbook-approved"     # the only thing that publishes a note
GUESTBOOK_HEADING = "your note"               # the form field's label ("### Your note")
GUESTBOOK_MAX_CHARS = 280
GUESTBOOK_MAX_RAW = 2000                      # a note field longer than this is left out, not cut
GUESTBOOK_MAX_ENTRIES = 50                    # newest notes kept in the file
GUESTBOOK_EVENT_PAGES = 10                    # newest pages (100 each) of an issue's event log that are searched
GUESTBOOK_RECORD = "guestbook-record"         # every approved note as first read (not used by the page)
GUESTBOOK_LABELS = (
    (GUESTBOOK_LABEL, "8caaee", "A note for the guestbook, waiting for a look"),
    (GUESTBOOK_APPROVED, "a6d189", "Shown in the guestbook on the site. Remove it to unpublish."),
)

_LOGIN = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?")
_HEADING = re.compile(r"^#{1,6}[ \t]+(.*?)[ \t#]*$")
_BLANKS = "\u3164\u115f\u1160\uffa0\u2800"             # "letters" and braille that draw nothing

# What makes a note "not plain": every way GitHub's markdown can keep source words off
# the rendered page starts with one of these. Nothing else can hide a word, so a note
# without them reads on the site exactly as it read to the owner.
NOT_PLAIN = (
    (re.compile(r"<[A-Za-z/!?]"), "HTML"),             # tags (real or made up), comments, <details>, <!…>, <?…>, <https://…>
    (re.compile(r"!\["), "an image"),                   # alt text is not shown
    (re.compile(r"\]\s*[(\[:]"), "a link"),             # [text](address "title"), [text][ref], "[ref]: address" / "[^1]: …" lines
    (re.compile("`{3}|~{3}"), "a code block"),       # a fence's first line is not shown
    # |---| (also inside a "> " quote): cells beyond the header's column count are dropped
    (re.compile(r"^(?=[^\n]*-)[ \t>]*[ \t|:-]*\|[ \t|:-]*$", re.M), "a table"),
    # maths can draw nothing ($\phantom{…}$, "%" starts a comment): any $$, any $…$ pair that
    # hugs its content and is not followed by a letter or digit ("costs $5 or $10" and
    # "US$ and CA$" are fine), and the \( \[ openers
    (re.compile(r"\$\$|\$(?!\s)[^$]*(?<!\s)\$(?![0-9A-Za-z])|\\[(\[]"), "maths"),
    # direction marks and overrides: the owner read the note in another order than it
    # would be published in once they are gone
    (re.compile("[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]"), "text direction marks"),
)


def guestbook_note(body):
    """The visitor's text from an issue body.

    An issue form's body is "### <field label>", a blank line, then the value
    ("_No response_" when left empty). Without that heading (a hand-written issue
    the owner approved anyway) the whole body is the note.
    """
    if not isinstance(body, str):
        return ""
    lines = body.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    # The heading only counts as the form's when nothing stands above it: whatever is
    # above could change how GitHub shows the rest (an unclosed comment hides it all),
    # so a body that starts any other way is judged and published as a whole.
    i = next((n for n, line in enumerate(lines) if line.strip()), None)
    if i is not None and len(lines[i]) - len(lines[i].lstrip(" ")) <= 3:
        m = _HEADING.match(lines[i].strip())
        if m and m.group(1).strip().lower() == GUESTBOOK_HEADING:
            rest = lines[i + 1:]
            first = next((ln.strip() for ln in rest if ln.strip()), "")
            # The form's own "left empty" mark, whatever another field may add below it.
            return "" if first == "_No response_" else "\n".join(rest)
    return "" if body.strip() == "_No response_" else body


def _keep_char(text, i):
    ch = text[i]
    cat = unicodedata.category(ch)
    if ch in "\t\n\r\x0b\x0c\x85" or cat in ("Zl", "Zp") or ch in _BLANKS:
        return " "                      # tabs, every kind of line break, blank fillers: just a gap
    if cat == "Cc":
        return ""                       # other control characters
    if ch == "\u200d":
        return ch                       # decided in _visible, once its neighbours are settled
    if cat in ("Cf", "Co", "Cs", "Cn"):
        return ""                       # zero-width, direction overrides, tags, private use, broken
    return ch


def _visible(text):
    """text without control / invisible / direction characters, blank fillers and accent towers."""
    text = unicodedata.normalize("NFC", text)
    text = "".join(_keep_char(text, i) for i in range(len(text)))
    # The joiner inside emoji such as a family stays; anywhere else it is invisible filler.
    text = "".join(ch for i, ch in enumerate(text) if ch != "\u200d" or (
        0 < i < len(text) - 1 and ord(text[i - 1]) >= 0x2190 and ord(text[i + 1]) >= 0x2190 and text[i + 1] != "\u200d"))
    out, marks = [], 0
    for ch in text:                     # at most two stacked accents per letter (no "zalgo" towers)
        marks = marks + 1 if unicodedata.category(ch) in ("Mn", "Me") and ch != "\ufe0f" else 0
        if marks <= 2:
            out.append(ch)
    return "".join(out)


def note_problem(text):
    """Why a note cannot be shown as it is ("formatting: …", "too long"), or None for a plain one."""
    if not isinstance(text, str):
        return None
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if len(text.strip()) > GUESTBOOK_MAX_RAW:
        return "too long"
    # Looked for in the text as written and again once invisible characters are gone, so
    # the published line can never contain one of these either.
    for candidate in (text, _visible(text)):
        for pattern, what in NOT_PLAIN:
            if pattern.search(candidate):
                return f"formatting ({what})"
    return None


def clean_note(text, limit=GUESTBOOK_MAX_CHARS):
    """A plain note as one line, at most limit characters; "" for anything else."""
    if not isinstance(text, str) or note_problem(text):
        return ""
    text = " ".join(_visible(text).split())
    if len(text) > limit:
        cut = text[:limit - 1]
        space = cut.rfind(" ")
        if space >= limit - 60 and text[limit - 1] != " ":
            cut = cut[:space]           # end on a whole word when one ends nearby
        text = cut.rstrip(" \u200d.,;:!?-–—([{'\"") + "…"
    return text


def _label_names(issue):
    names = []
    for label in issue.get("labels") or []:
        name = label.get("name") if isinstance(label, dict) else label
        if isinstance(name, str):
            names.append(name.lower())
    return names


def ensure_guestbook_labels():
    """Create the two labels when they are missing, so there is nothing to set up.

    Best effort: needs a token that may write issues ("issues: write" in the
    workflow). Without one this only leaves a hint; the labels can be made by hand.
    """
    problems = []
    if not TOKEN:
        return problems
    for name, color, description in GUESTBOOK_LABELS:
        try:
            try:
                api(f"/repos/{REPO}/labels/{name}")
                continue                                    # already there
            except GiveUp as e:
                if e.code != 404:
                    raise
            request_json(f"{API}/repos/{REPO}/labels", {"name": name, "color": color, "description": description})
            log(f"  guestbook: created the label '{name}'")
        except GiveUp as e:
            if e.code == 422:                               # someone made it in the meantime
                continue
            problems.append(f"could not make sure the label '{name}' exists ({str(e)[-120:]})")
    return problems


def _when(value):
    """An ISO time ("…Z", with an offset, with fractions) as seconds, or None."""
    if not isinstance(value, str):
        return None
    try:
        t = datetime.datetime.fromisoformat(value.strip().replace("Z", "+00:00").replace("z", "+00:00"))
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=datetime.timezone.utc)
    return t.timestamp()


def _newest_approval(events):
    best = None
    for ev in events if isinstance(events, list) else []:
        if not isinstance(ev, dict) or ev.get("event") != "labeled":
            continue
        label = ev.get("label") if isinstance(ev.get("label"), dict) else {}
        when = ev.get("created_at")
        if str(label.get("name", "")).lower() == GUESTBOOK_APPROVED and _when(when) is not None:
            if best is None or _when(when) > _when(best):
                best = when
    return best


def _approved_at(number):
    """When the approved label was last put on this issue (ISO time), or None.

    The event log is oldest first and can be made long by anyone who can rename or
    reopen the issue, so it is read from its end: page 1 tells where the last page
    is, and the newest pages are searched backwards. One request for most issues.
    """
    base = f"{API}/repos/{REPO}/issues/{number}/events?per_page=100"
    first, headers = request_json(f"{base}&page=1", with_headers=True)
    if not isinstance(first, list):
        raise GiveUp(f"event log of #{number}: expected a list, got {type(first).__name__}")
    m = re.search(r"<[^<>]*[?&]page=(\d+)[^<>]*>\s*;\s*rel=\"last\"", headers.get("Link") or "")
    last = int(m.group(1)) if m else 1
    if last <= 1:
        if len(first) < 100:
            return _newest_approval(first)
        # A full page and no pointer to the last one (not GitHub): walk forwards instead.
        events = paginate(f"/repos/{REPO}/issues/{number}/events", max_pages=GUESTBOOK_EVENT_PAGES)
        if len(events) >= GUESTBOOK_EVENT_PAGES * 100:
            raise GiveUp(f"event log of #{number} is longer than {GUESTBOOK_EVENT_PAGES * 100} entries")
        return _newest_approval(events)
    for page in range(last, 0, -1):
        if last - page >= GUESTBOOK_EVENT_PAGES:
            raise GiveUp(f"event log of #{number}: no approval in its newest {GUESTBOOK_EVENT_PAGES * 100} entries")
        found = _newest_approval(first if page == 1 else api(f"{base}&page={page}"))
        if found:
            return found
    return None


def fetch_guestbook(previous=None):
    """The approved guestbook notes, newest first.

    Raises when the list of approved issues cannot be read (the caller then keeps
    the published notes as they are). An empty list is a real answer here.
    """
    problems = ensure_guestbook_labels()
    stamp = now_iso()               # taken before the list is read; replaced by GitHub's own clock below

    # What is already on record (the record file wins; the published file alone still freezes).
    known = {}
    for source in (previous, read_json(GUESTBOOK_RECORD)):
        for e in source if isinstance(source, list) else []:
            if (isinstance(e, dict) and isinstance(e.get("number"), int) and not isinstance(e.get("number"), bool)
                    and isinstance(e.get("text"), str)):
                known[e["number"]] = e

    issues, headers = [], {}
    listed = paginate(f"/repos/{REPO}/issues?labels={GUESTBOOK_APPROVED}&state=all&sort=created&direction=desc",
                      first_headers=headers)
    # "Read at": the time GitHub answered, by GitHub's clock (the Date header), because it is
    # compared with label times from that same clock. The runner's clock is only the fallback.
    try:
        answered = email.utils.parsedate_to_datetime(headers.get("date") or "")
        if answered.tzinfo is None:
            answered = answered.replace(tzinfo=datetime.timezone.utc)
        if abs(answered.timestamp() - _when(stamp)) <= 86400:       # a Date far from our own clock is not believed
            stamp = answered.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (TypeError, ValueError, OverflowError):
        pass
    for it in listed:
        if not isinstance(it, dict) or "pull_request" in it:
            continue                                        # the issues API lists pull requests too
        if not isinstance(it.get("number"), int) or isinstance(it.get("number"), bool):
            continue
        if GUESTBOOK_APPROVED not in _label_names(it):
            continue                                        # never trust the filter alone
        issues.append(it)
    issues.sort(key=lambda it: (str(it.get("created_at") or ""), it["number"]), reverse=True)

    entries, record, skipped, unread = [], [], {}, []
    for it in issues:
        number, old = it["number"], known.get(it["number"])
        in_window = len(entries) < GUESTBOOK_MAX_ENTRIES
        approved = None
        if in_window:                                       # beyond it a note simply stays as recorded
            try:
                approved = _approved_at(number)
            except Exception as e:  # noqa: BLE001 - then the note simply stays as it is
                unread.append(f"#{number}")
                log(f"  guestbook: no event log for #{number}: {e}")
        user = it.get("user") if isinstance(it.get("user"), dict) else {}
        now_login = user.get("login") if isinstance(user.get("login"), str) and _LOGIN.fullmatch(user["login"]) else None
        # Approved again = a label time later than the read AND later than the approval that
        # read was based on (so one approval never counts twice, however the clocks fall).
        again = bool(old) and approved is not None and _when(old.get("read_at")) is not None \
            and _when(approved) > _when(old["read_at"]) \
            and (_when(old.get("approved_at")) is None or _when(approved) > _when(old["approved_at"]))
        if old and not again:
            # On record and not approved again since it was read: text and login are frozen.
            login = old["login"] if isinstance(old.get("login"), str) and _LOGIN.fullmatch(old["login"]) else (now_login or "ghost")
            text, approved = old["text"], old.get("approved_at") or approved
            read_at = old["read_at"] if _when(old.get("read_at")) is not None else stamp
        else:
            note = guestbook_note(it.get("body"))
            login, text, read_at = now_login or "ghost", clean_note(note), stamp
            why = None if text else (note_problem(note) or "empty")
            whole = note_problem(it.get("body"))                # belt and braces: nothing anywhere in the
            if text and whole:                                  # body may be able to hide a word
                text, why = "", whole
        if old and not again:
            why = None if text else (old.get("left_out") if isinstance(old.get("left_out"), str) else "empty")
        date = it.get("created_at") if isinstance(it.get("created_at"), str) else None
        record.append({"number": number, "login": login, "date": date, "approved_at": approved, "read_at": read_at, "text": text})
        if why:
            record[-1]["left_out"] = why
        if not in_window:
            continue
        if not text:
            skipped.setdefault(why.split(" ")[0], []).append(f"#{number}")
            continue
        same_account = (now_login or "ghost").lower() == login.lower()
        avatar = user.get("avatar_url")
        if not (isinstance(avatar, str) and avatar.startswith("https://")) or now_login is None:
            avatar = f"https://github.com/{login if same_account else 'ghost'}.png"
        entries.append({
            "number": number,
            "login": login,
            "avatar_url": avatar,
            "html_url": f"https://github.com/{REPO}/issues/{number}",
            # No link once the account was renamed or deleted: the old name may be someone else's by now.
            "profile_url": f"https://github.com/{login.replace('[bot]', '')}" if same_account else "",
            "date": date,
            "approved_at": approved,
            "text": text,
        })
    write_json(GUESTBOOK_RECORD, record)
    if skipped.get("formatting") or skipped.get("too"):
        problems.append("not shown: " + ", ".join((skipped.get("formatting", []) + skipped.get("too", []))[:20])
                        + " (formatting such as links, images, HTML, tables or code blocks, or far too long; ask for "
                        "plain text, then take the label off and put it on again)")
    if skipped.get("empty"):
        problems.append("no text in " + ", ".join(skipped["empty"][:20]) + " (left out until the label is taken "
                        "off and put on again)")
    if unread:
        problems.append("could not read the event log of " + ", ".join(unread[:20]) + " (left as they were; a "
                        "re-approval of these is not seen until it can be read)")
    if problems:
        _notes["guestbook"] = "; ".join(problems)[:600]
        log(f"  guestbook: {_notes['guestbook']}")
    return entries


def read_json(name):
    try:
        with open(os.path.join(OUT_DIR, f"{name}.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


FILES = ("repos", "starred", "following", "models", "guestbook")
MAY_BE_EMPTY = {"guestbook"}    # lists where "nothing" is a real answer that replaces old data
OPTIONAL = {"guestbook"}        # a failure here keeps the old file and leaves a note, but never fails the run


def write_json(name, data):
    """Write <name>.json atomically; return True if its contents changed."""
    return write_text(f"{name}.json", json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def write_bundle():
    """snapshot.js: the same data again, as one script file.

    A page can load a script where it cannot fetch JSON — most importantly when
    index.html is opened straight from disk (file://). The front-end only loads
    this file when fetching the JSON failed, before it falls back to the live API.
    """
    bundle = {name: read_json(name) for name in FILES}
    bundle["meta"] = read_json("meta")
    # ASCII only, and "<" written as \u003c: whatever text the data holds, the file
    # cannot contain "</script" or "<!--" should it ever be inlined into a page.
    body = json.dumps(bundle, ensure_ascii=True, separators=(",", ":")).replace("<", "\\u003c")
    return write_text("snapshot.js", "// Generated by .github/scripts/snapshot.py from the JSON files beside it. Do not edit.\n"
                                     f"window.GITHUB_SNAPSHOT = {body};\n")


def write_text(filename, text):
    """Write a file in OUT_DIR atomically; return True if its contents changed."""
    path = os.path.join(OUT_DIR, filename)
    name = filename
    try:
        with open(path, encoding="utf-8") as f:
            if f.read() == text:
                return False
    except (OSError, ValueError):
        pass
    fd, tmp = tempfile.mkstemp(dir=OUT_DIR, prefix=f".{name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.chmod(tmp, 0o644)    # mkstemp makes it private; these are public site files
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)      # never leave a half-written file for git to pick up
        except OSError:
            pass
        raise
    return True


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def main():
    global _waited
    _waited = 0.0
    mode = "with a token" if TOKEN else "WITHOUT a token (60 requests/hour)"
    print(f"Snapshotting GitHub data for {USER} {mode}")
    os.makedirs(OUT_DIR, exist_ok=True)

    old_meta = read_json("meta")
    old_meta = old_meta if isinstance(old_meta, dict) else {}
    old_sets = old_meta.get("datasets") if isinstance(old_meta.get("datasets"), dict) else {}
    stamp = now_iso()
    datasets, failed = {}, []
    _notes.clear()

    plan = [
        ("repos", lambda old: fetch_repos(), True),
        ("starred", lambda old: fetch_starred(), True),
        ("following", fetch_following, True),
        ("models", fetch_models, False),
        ("guestbook", fetch_guestbook, True),
    ]
    for name, fetch, is_list in plan:
        old = read_json(name)
        prev = old_sets.get(name) if isinstance(old_sets.get(name), dict) else {}
        entry = {
            "status": "ok",
            "count": len(old) if isinstance(old, list) else (1 if old else 0),
            "updated_at": prev.get("updated_at"),
        }
        try:
            new = fetch(old)
            if is_list and not isinstance(new, list):
                raise GiveUp(f"expected a list, got {type(new).__name__}")
            if is_list and not new and old and name not in MAY_BE_EMPTY:
                entry.update(status="kept", note="GitHub answered with an empty list; kept the previous data. "
                                                 f"If the list really is empty now, delete {name}.json once.")
                failed.append(name)
                log(f"  {name}: empty answer; keeping the {len(old)} previous item(s)")
                datasets[name] = entry
                continue
            changed = write_json(name, new)
            entry.update(count=len(new) if is_list else 1, updated_at=stamp)
            if name in _notes:
                entry["note"] = _notes[name]
            print(f"  {name}: {entry['count']} item(s){'' if changed else ' (unchanged)'}")
        except Exception as e:  # noqa: BLE001 - one dataset must not sink the others
            if name in OPTIONAL:
                # Kept as it was and not worth a failed run: say so in a note instead.
                entry["note"] = f"could not be refreshed, kept what was published: {str(e)[:300]}"
                log(f"  {name}: {entry['note']}")
                datasets[name] = entry
                continue
            entry.update(status="failed", error=str(e)[:300])
            failed.append(name)
            log(f"  {name}: FAILED, previous file left as it was: {e}")
        datasets[name] = entry

    write_json("meta", {
        "generated_at": stamp,
        "user": USER,
        "ok": not failed,
        "datasets": datasets,
    })
    write_bundle()
    if failed:
        log(f"Finished with problems in: {', '.join(failed)}")
        return 1
    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
