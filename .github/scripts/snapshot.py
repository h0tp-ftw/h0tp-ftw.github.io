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
  * A good file is never replaced by an empty one because of one odd answer
    (an empty result has to repeat on 3 runs before it is believed).
  * The people list is fetched in one GraphQL request per 100 people; the old
    "one request per person" path is only the fallback.
  * meta.json records when each file was last refreshed and what went wrong,
    so "is the snapshot working?" can be answered by opening one file.

Exit status: 0 when every dataset is fine, 1 when at least one could not be
refreshed (the workflow still commits what did succeed, then fails the run so
the problem is visible).

Env:
  GH_USER            GitHub username (default: h0tp-ftw)
  GH_TOKEN           optional token (GITHUB_TOKEN also honoured)
  GITHUB_API_URL     API base (default https://api.github.com; set by Actions)
  GITHUB_GRAPHQL_URL GraphQL endpoint (default <API>/graphql; set by Actions)
  SNAPSHOT_DIR       output folder (default assets/data)
"""
import datetime
import http.client
import json
import os
import re
import socket
import sys
import tempfile
import time
import urllib.error
import urllib.request

USER = os.environ.get("GH_USER") or "h0tp-ftw"
TOKEN = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
API = (os.environ.get("GITHUB_API_URL") or "https://api.github.com").rstrip("/")
GRAPHQL = os.environ.get("GITHUB_GRAPHQL_URL") or API + "/graphql"
MODELS_URL = os.environ.get("MODELS_URL") or "https://openrouter.ai/api/v1/models"
OUT_DIR = os.environ.get("SNAPSHOT_DIR") or os.path.join("assets", "data")

TIMEOUT = 30            # seconds per request
MAX_ATTEMPTS = 5        # tries per request
MAX_SINGLE_WAIT = 300   # longest single pause for a rate limit, seconds
WAIT_BUDGET = 900       # total seconds one run may spend waiting
EMPTY_RUNS_TO_TRUST = 3 # an empty list must repeat this often before it replaces data
DETAIL_BUDGET = 400     # per-person lookups allowed on the REST fallback path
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
        except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError,
                http.client.HTTPException, json.JSONDecodeError, UnicodeDecodeError) as e:
            last = f"{type(e).__name__}: {e}"
            if attempt < MAX_ATTEMPTS:
                _pause(2 ** attempt, f"{last} on {url}")
                continue
    raise GiveUp(f"{url}: gave up after {MAX_ATTEMPTS} attempts ({last})")


def api(path):
    return request_json(path if path.startswith("http") else API + path)


def paginate(path, max_pages=MAX_PAGES):
    """Collect every page of a REST list endpoint (100 per page)."""
    items = []
    for page in range(1, max_pages + 1):
        sep = "&" if "?" in path else "?"
        data = api(f"{path}{sep}per_page=100&page={page}")
        if not isinstance(data, list):
            raise GiveUp(f"{path}: expected a list, got {type(data).__name__}")
        items.extend(data)
        if len(data) < 100:
            break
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


FOLLOWING_QUERY = """
query($login: String!, $after: String) {
  user(login: $login) {
    following(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { login url avatarUrl name bio }
    }
  }
}
"""


def fetch_following_graphql():
    """Everyone USER follows, with name and bio: one request per 100 people."""
    people, after = [], None
    for _ in range(MAX_PAGES):
        res = request_json(GRAPHQL, {"query": FOLLOWING_QUERY, "variables": {"login": USER, "after": after}})
        if not isinstance(res, dict) or res.get("errors") or not (res.get("data") or {}).get("user"):
            raise GiveUp(f"GraphQL answered without the data: {json.dumps(res)[:300]}")
        conn = res["data"]["user"]["following"]
        for n in conn.get("nodes") or []:
            if not n or not n.get("login"):
                continue
            people.append({
                "login": n["login"],
                "html_url": n.get("url") or f"https://github.com/{n['login']}",
                "avatar_url": n.get("avatarUrl") or f"https://github.com/{n['login']}.png",
                "name": n.get("name") or None,
                "bio": n.get("bio") or None,
            })
        page = conn.get("pageInfo") or {}
        if not page.get("hasNextPage"):
            return people
        after = page.get("endCursor")
    return people


def fetch_following_rest(previous):
    """Fallback: the list, then one lookup per person for name and bio.

    Lookups are best-effort and capped; anyone not looked up keeps the name
    and bio from the previous snapshot.
    """
    known = {p.get("login"): p for p in previous or [] if isinstance(p, dict)}
    people, lookups = [], 0
    for u in paginate(f"/users/{USER}/following"):
        if not isinstance(u, dict) or not u.get("login"):
            continue
        login = u["login"]
        old = known.get(login) or {}
        name, bio = old.get("name"), old.get("bio")
        if lookups < DETAIL_BUDGET:
            lookups += 1
            try:
                detail = api(f"/users/{login}")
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


def fetch_following(previous=None):
    if TOKEN:   # GraphQL needs a token; the Actions run always has one
        try:
            return fetch_following_graphql()
        except Exception as e:  # noqa: BLE001
            log(f"  GraphQL people list failed, using the REST fallback: {e}")
    return fetch_following_rest(previous)


def fetch_models(previous=None):
    """Latest stable Gemini Flash name from a public model listing.

    Never fatal and never overwrites a known name with a vaguer one.
    """
    fallback = (previous or {}).get("gemini_flash") if isinstance(previous, dict) else None
    try:
        data = request_json(MODELS_URL, auth=False)
        candidates = []
        for m in data.get("data", []):
            mid = (m.get("id") or "").lower()
            if not mid.startswith("google/gemini") or "flash" not in mid:
                continue
            if any(k in mid for k in ["lite", "image", "preview", "batch", "thinking"]):
                continue
            match = re.search(r"gemini[ -]?(\d+(?:\.\d+)*)[ -]?flash", mid)
            if match:
                version = tuple(map(int, match.group(1).split(".")))
                name = re.sub(r"^Google:\s*", "", m.get("name") or "").strip()
                if name:
                    candidates.append((version, name))
        if candidates:
            candidates.sort(key=lambda x: x[0], reverse=True)
            return {"gemini_flash": candidates[0][1]}
        log("  model listing had no Gemini Flash entry; keeping the previous name")
    except Exception as e:  # noqa: BLE001
        log(f"  model listing unavailable; keeping the previous name: {e}")
    return {"gemini_flash": fallback or "Gemini Flash"}


def read_json(name):
    try:
        with open(os.path.join(OUT_DIR, f"{name}.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_json(name, data):
    """Write atomically; return True if the file's contents changed."""
    path = os.path.join(OUT_DIR, f"{name}.json")
    text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    try:
        with open(path, encoding="utf-8") as f:
            if f.read() == text:
                return False
    except OSError:
        pass
    fd, tmp = tempfile.mkstemp(dir=OUT_DIR, prefix=f".{name}.", suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)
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
                streak = int(prev.get("empty_runs") or 0) + 1
                if streak < EMPTY_RUNS_TO_TRUST:
                    entry.update(status="kept", empty_runs=streak,
                                 note=f"GitHub answered with an empty list ({streak} of {EMPTY_RUNS_TO_TRUST}); kept the previous data")
                    log(f"  {name}: empty answer {streak}/{EMPTY_RUNS_TO_TRUST}; keeping {len(old)} previous items")
                    datasets[name] = entry
                    continue
            changed = write_json(name, new)
            entry.update(count=len(new) if is_list else 1, updated_at=stamp)
            print(f"  {name}: {entry['count']} item(s){'' if changed else ' (unchanged)'}")
        except Exception as e:  # noqa: BLE001 - one dataset must not sink the others
            entry.update(status="failed", error=str(e)[:300])
            if prev.get("empty_runs"):
                entry["empty_runs"] = prev["empty_runs"]
            failed.append(name)
            log(f"  {name}: FAILED, previous file left as it was: {e}")
        datasets[name] = entry

    write_json("meta", {
        "generated_at": stamp,
        "user": USER,
        "ok": not failed,
        "datasets": datasets,
    })
    if failed:
        log(f"Finished with problems in: {', '.join(failed)}")
        return 1
    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
