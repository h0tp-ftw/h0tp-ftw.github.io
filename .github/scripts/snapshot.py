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
  * The four files are independent. If one fetch fails for good, the other
    three are still written and the failed one keeps its previous contents.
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

Exit status: 0 when every dataset is fine, 1 when at least one could not be
refreshed or was kept because GitHub answered with an empty list (the workflow still commits what did succeed, then fails the run so
the problem is visible).

Env:
  GH_USER            GitHub username (default: h0tp-ftw)
  GH_TOKEN           optional token (GITHUB_TOKEN also honoured)
  GITHUB_API_URL     API base (default https://api.github.com; set by Actions)
  SNAPSHOT_DIR       output folder (default assets/data)
  MODELS_URL         public model listing for the model names (default OpenRouter's)
"""
import datetime
import http.client
import json
import math
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request

USER = os.environ.get("GH_USER") or "h0tp-ftw"
TOKEN = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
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


def request_json(url, payload=None, auth=True):
    """GET (or POST a JSON payload to) url and return parsed JSON, with retries."""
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
                return json.loads(r.read().decode("utf-8"))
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
            raise GiveUp(f"{url}: {last}") from e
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


def paginate(path, max_pages=MAX_PAGES):
    """Collect every page of a REST list endpoint (100 per page)."""
    items, previous = [], None
    for page in range(1, max_pages + 1):
        sep = "&" if "?" in path else "?"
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


def read_json(name):
    try:
        with open(os.path.join(OUT_DIR, f"{name}.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


FILES = ("repos", "starred", "following", "models")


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
    body = json.dumps(bundle, ensure_ascii=True, separators=(",", ":"))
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
            if is_list and not new and old:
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
