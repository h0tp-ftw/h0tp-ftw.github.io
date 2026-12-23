#!/usr/bin/env python3
"""Offline checks for snapshot.py. No network: a throwaway local server plays GitHub.

Run:  python3 .github/scripts/test_snapshot.py
"""
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import snapshot  # noqa: E402

# Shaped like an item from GET /users/{user}/repos (GitHub REST, 2022-11-28), cut down.
FULL = {
    "id": 1,
    "name": "ankimon",
    "full_name": "h0tp-ftw/ankimon",
    "private": False,
    "owner": {"login": "h0tp-ftw", "id": 2, "avatar_url": "https://avatars.githubusercontent.com/u/2?v=4"},
    "html_url": "https://github.com/h0tp-ftw/ankimon",
    "description": "An Anki add-on",
    "fork": True,
    "created_at": "2024-01-02T03:04:05Z",
    "updated_at": "2025-06-01T00:00:00Z",
    "pushed_at": "2025-06-02T10:20:30Z",
    "homepage": "https://example.org",
    "stargazers_count": 83,
    "watchers_count": 83,
    "language": "Python",
    "forks_count": 29,
    "archived": False,
    "topics": ["anki", "anki-addon", "python"],
    "default_branch": "main",
}

EXPECTED_KEYS = {
    "name", "full_name", "description", "html_url", "language", "stargazers_count",
    "forks_count", "fork", "owner", "topics", "homepage", "pushed_at", "created_at",
}


class TrimRepoTest(unittest.TestCase):
    def test_full_payload(self):
        out = snapshot.trim_repo(FULL)
        self.assertEqual(set(out), EXPECTED_KEYS)
        self.assertEqual(out["name"], "ankimon")
        self.assertEqual(out["owner"], {"login": "h0tp-ftw"})
        self.assertIs(out["fork"], True)
        self.assertEqual(out["stargazers_count"], 83)
        self.assertEqual(out["forks_count"], 29)
        self.assertEqual(out["topics"], ["anki", "anki-addon", "python"])
        self.assertEqual(out["homepage"], "https://example.org")
        self.assertEqual(out["pushed_at"], "2025-06-02T10:20:30Z")
        self.assertEqual(out["created_at"], "2024-01-02T03:04:05Z")

    def test_sparse_payload(self):
        out = snapshot.trim_repo({"name": "x", "full_name": "o/x", "owner": None})
        self.assertEqual(set(out), EXPECTED_KEYS)
        self.assertEqual(out["owner"], {"login": None})
        self.assertEqual(out["stargazers_count"], 0)
        self.assertEqual(out["forks_count"], 0)
        self.assertIs(out["fork"], False)
        self.assertEqual(out["topics"], [])
        self.assertIsNone(out["homepage"])
        self.assertIsNone(out["pushed_at"])
        self.assertIsNone(out["created_at"])

    def test_odd_values(self):
        out = snapshot.trim_repo({**FULL, "homepage": "", "topics": None})
        self.assertIsNone(out["homepage"])        # GitHub sends "" for "no homepage"
        self.assertEqual(out["topics"], [])
        many = snapshot.trim_repo({**FULL, "topics": ["t%d" % i for i in range(30)] + [None, 5]})
        self.assertEqual(len(many["topics"]), 12)
        self.assertTrue(all(isinstance(t, str) for t in many["topics"]))




def repo(i, owner="someone"):
    return {"name": f"r{i}", "full_name": f"{owner}/r{i}", "html_url": f"https://github.com/{owner}/r{i}",
            "description": f"repo {i}", "language": "Python", "stargazers_count": i, "forks_count": 0,
            "fork": False, "owner": {"login": owner}, "topics": ["t"], "pushed_at": "2026-01-01T00:00:00Z"}


class FakeGitHub:
    """Just enough of the GitHub API for snapshot.py, with switchable faults."""

    def __init__(self):
        self.repos = [repo(i, "me") for i in range(3)]
        self.starred = [repo(i) for i in range(250)]          # 3 pages
        self.following = [{"login": f"u{i}", "html_url": f"https://github.com/u{i}",
                           "avatar_url": f"https://avatars.example/u{i}"} for i in range(130)]
        self.details = {f"u{i}": {"name": f"User {i}", "bio": f"bio {i}" if i % 2 else None} for i in range(130)}
        self.models = {"data": [{"id": "google/gemini-3.7-flash", "name": "Google: Gemini 3.7 Flash"},
                                {"id": "google/gemini-3.7-flash-lite", "name": "Google: Gemini 3.7 Flash Lite"},
                                {"id": "google/gemini-2.5-flash", "name": "Google: Gemini 2.5 Flash"}]}
        self.faults = {}        # path prefix -> list of faults, consumed one per request
        self.always = {}        # path prefix -> fault applied to every request
        self.page_cap = None    # serve at most this many items per page, whatever per_page says
        self.lower_headers = False
        self.ignore_page = False  # always answer with page 1
        self.hits = []

    def fault_for(self, path):
        for prefix, fault in self.always.items():
            if path.startswith(prefix):
                return fault
        for prefix, queue in self.faults.items():
            if path.startswith(prefix) and queue:
                return queue.pop(0)
        return None


def make_handler(gh):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send(self, code, body, headers=None):
            raw = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            for k, v in (headers or {}).items():
                self.send_header(k.lower() if gh.lower_headers else k, v)
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            u = urlparse(self.path)
            gh.hits.append(u.path)
            fault = gh.fault_for(u.path)
            if fault is not None:
                kind = fault[0]
                if kind == "status":
                    return self.send(fault[1], {"message": fault[2] if len(fault) > 2 else "boom"},
                                     fault[3] if len(fault) > 3 else None)
                if kind == "body":
                    return self.send(200, fault[1])
                if kind == "hang":
                    time.sleep(fault[1])
                    return self.send(200, [])
                if kind == "drop":
                    return self.connection.close()
            q = parse_qs(u.query)
            page, per = int(q.get("page", ["1"])[0]), int(q.get("per_page", ["30"])[0])
            if gh.page_cap:
                per = min(per, gh.page_cap)
            if gh.ignore_page:
                page = 1
            lists = {"/users/me/repos": gh.repos, "/users/me/starred": gh.starred, "/users/me/following": gh.following}
            if u.path in lists:
                return self.send(200, lists[u.path][(page - 1) * per: page * per])
            if u.path == "/models":
                return self.send(200, gh.models)
            if u.path.startswith("/users/"):
                login = u.path.split("/")[2]
                if login in gh.details:
                    return self.send(200, {"login": login, **gh.details[login]})
            self.send(404, {"message": "Not Found"})
    return H


class SnapshotRunTest(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGitHub()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.gh))
        self.server.handle_error = lambda *a: None     # a client that gave up mid-answer is expected here
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.dir = tempfile.mkdtemp()
        self.saved = {k: getattr(snapshot, k) for k in
                      ("USER", "TOKEN", "API", "MODELS_URL", "OUT_DIR", "TIMEOUT", "sleep",
                       "WAIT_BUDGET", "DETAIL_BUDGET", "DETAIL_SECONDS")}
        self.waits = []
        snapshot.USER, snapshot.TOKEN = "me", "test-token"
        snapshot.API, snapshot.MODELS_URL = base, base + "/models"
        snapshot.OUT_DIR, snapshot.TIMEOUT = self.dir, 2
        snapshot.sleep = self.waits.append          # record instead of sleeping
        self.real_stderr, sys.stderr = sys.stderr, open(os.devnull, "w")
        self.real_stdout, sys.stdout = sys.stdout, open(os.devnull, "w")

    def tearDown(self):
        sys.stderr.close(); sys.stdout.close()
        sys.stderr, sys.stdout = self.real_stderr, self.real_stdout
        for k, v in self.saved.items():
            setattr(snapshot, k, v)
        self.server.shutdown(); self.server.server_close()
        shutil.rmtree(self.dir, ignore_errors=True)

    def load(self, name):
        with open(os.path.join(self.dir, name + ".json"), encoding="utf-8") as f:
            return json.load(f)

    def bundle(self):
        with open(os.path.join(self.dir, "snapshot.js"), encoding="utf-8") as f:
            text = f.read()
        start = text.index("window.GITHUB_SNAPSHOT = ") + len("window.GITHUB_SNAPSHOT = ")
        return json.loads(text[start:].rstrip().rstrip(";"))

    def no_temp_files(self):
        self.assertEqual([f for f in os.listdir(self.dir) if f.endswith(".tmp")], [])

    # ---- the normal run -------------------------------------------------

    def test_happy_path_pages_and_shapes(self):
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("repos")), 3)
        starred = self.load("starred")
        self.assertEqual(len(starred), 250)                      # all three pages
        self.assertEqual(set(starred[0]), EXPECTED_KEYS)
        people = self.load("following")
        self.assertEqual(len(people), 130)                       # two pages
        self.assertEqual(set(people[0]), {"login", "html_url", "avatar_url", "name", "bio"})
        self.assertEqual(people[1], {"login": "u1", "html_url": "https://github.com/u1",
                                     "avatar_url": "https://avatars.example/u1", "name": "User 1", "bio": "bio 1"})
        self.assertIsNone(people[0]["bio"])
        self.assertEqual(self.load("models"), {"gemini_flash": "Gemini 3.7 Flash"})
        meta = self.load("meta")
        self.assertTrue(meta["ok"])
        self.assertEqual({k: v["status"] for k, v in meta["datasets"].items()},
                         {"repos": "ok", "starred": "ok", "following": "ok", "models": "ok"})
        self.assertEqual(meta["datasets"]["starred"]["count"], 250)
        self.no_temp_files()

    def test_bundle_matches_the_json_files(self):
        self.assertEqual(snapshot.main(), 0)
        b = self.bundle()
        for name in ("repos", "starred", "following", "models", "meta"):
            self.assertEqual(b[name], self.load(name), name)

    def test_exactly_one_full_page(self):
        self.gh.starred = [repo(i) for i in range(100)]
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("starred")), 100)

    def test_short_pages_do_not_end_the_list(self):
        self.gh.page_cap = 99                                    # every page comes back "short"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("starred")), 250)
        self.assertEqual(len(self.load("following")), 130)

    def test_server_that_ignores_the_page_number(self):
        self.gh.ignore_page = True
        self.gh.starred = [repo(i) for i in range(40)]
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("starred")), 40)
        self.assertEqual(len(self.load("repos")), 3)
        self.assertLess(len(self.gh.hits), 160)                  # no hundred-page loops

    def test_unchanged_data_is_not_rewritten(self):
        self.assertEqual(snapshot.main(), 0)
        path = os.path.join(self.dir, "starred.json")
        os.utime(path, (1, 1))
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(os.path.getmtime(path), 1)
        self.no_temp_files()

    def test_no_token_still_works(self):
        snapshot.TOKEN = None
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("following")), 130)

    # ---- hiccups that must not cost a run ---------------------------------

    def test_transient_failures_are_retried(self):
        self.gh.faults["/users/me/starred"] = [("status", 502), ("body", b"<html>not json</html>"), ("drop",)]
        self.gh.faults["/users/me/repos"] = [("status", 503)]
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("starred")), 250)
        self.assertEqual(len(self.waits), 4)                     # backed off once per fault

    def test_timeout_is_retried(self):
        self.gh.faults["/users/me/repos"] = [("hang", 3)]
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("repos")), 3)

    def test_rate_limit_waits_for_reset(self):
        reset = str(int(time.time()) + 30)
        self.gh.faults["/users/me/starred"] = [
            ("status", 403, "API rate limit exceeded", {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": reset}),
            ("status", 429, "slow down", {"Retry-After": "7"}),
            ("status", 403, "You have exceeded a secondary rate limit."),
        ]
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("starred")), 250)
        self.assertTrue(25 <= self.waits[0] <= 35, self.waits)
        self.assertEqual(self.waits[1:], [7, 60])

    def test_rate_limit_headers_in_lower_case(self):
        self.gh.lower_headers = True
        reset = str(int(time.time()) + 30)
        self.gh.faults["/users/me/repos"] = [
            ("status", 403, "nope", {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": reset})]
        self.assertEqual(snapshot.main(), 0)
        self.assertTrue(25 <= self.waits[0] <= 35, self.waits)

    def test_one_deleted_account_does_not_matter(self):
        self.gh.always["/users/u3"] = ("status", 404)
        self.assertEqual(snapshot.main(), 0)
        people = {p["login"]: p for p in self.load("following")}
        self.assertEqual(len(people), 130)
        self.assertEqual(people["u5"]["name"], "User 5")
        self.assertIsNone(people["u3"]["name"])                  # nothing known before either

    def test_failed_lookups_keep_known_names_and_bios(self):
        self.assertEqual(snapshot.main(), 0)                     # stores names/bios
        self.gh.always["/users/u"] = ("status", 500)             # every lookup now fails
        snapshot.WAIT_BUDGET = 20
        self.assertEqual(snapshot.main(), 0)
        people = {p["login"]: p for p in self.load("following")}
        self.assertEqual(len(people), 130)
        self.assertEqual(people["u7"], {"login": "u7", "html_url": "https://github.com/u7",
                                        "avatar_url": "https://avatars.example/u7", "name": "User 7", "bio": "bio 7"})

    def test_lookup_budget_is_respected(self):
        snapshot.DETAIL_BUDGET = 10
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len([h for h in self.gh.hits if h.startswith("/users/u")]), 10)
        people = self.load("following")
        self.assertEqual(len(people), 130)
        self.assertEqual(people[1]["name"], "User 1")
        self.assertIsNone(people[50]["name"])
        snapshot.DETAIL_BUDGET, snapshot.DETAIL_SECONDS = 500, 0  # out of time before the first lookup
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("following")[1]["name"], "User 1")   # kept from the run before

    def test_model_listing_down_keeps_previous_name(self):
        self.assertEqual(snapshot.main(), 0)
        self.gh.always["/models"] = ("status", 500)
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("models"), {"gemini_flash": "Gemini 3.7 Flash"})

    # ---- real failures: keep what we have, say so -------------------------

    def test_long_rate_limit_gives_up_quickly_and_keeps_old_data(self):
        self.assertEqual(snapshot.main(), 0)                     # a good first run
        reset = str(int(time.time()) + 3000)
        self.gh.always["/users/me/starred"] = ("status", 403, "API rate limit exceeded",
                                               {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": reset})
        self.gh.repos.append(repo(99, "me"))
        self.assertEqual(snapshot.main(), 1)                     # reported as a problem...
        self.assertEqual(len(self.load("starred")), 250)         # ...old stars untouched...
        self.assertEqual(len(self.load("repos")), 4)             # ...and the other files still refreshed
        meta = self.load("meta")
        self.assertFalse(meta["ok"])
        self.assertEqual(meta["datasets"]["starred"]["status"], "failed")
        self.assertEqual(meta["datasets"]["repos"]["status"], "ok")
        self.assertEqual(self.waits, [])                         # did not sit waiting 50 minutes
        self.assertEqual(len(self.bundle()["starred"]), 250)     # the script copy keeps the old stars too

    def test_endless_secondary_limit_is_bounded(self):
        self.assertEqual(snapshot.main(), 0)
        before = {n: self.load(n) for n in ("repos", "starred", "following", "models")}
        self.gh.always["/"] = ("status", 403, "You have exceeded a secondary rate limit.")
        self.assertEqual(snapshot.main(), 1)
        self.assertLessEqual(sum(self.waits), snapshot.WAIT_BUDGET)
        self.assertEqual(before, {n: self.load(n) for n in before})

    def test_plain_403_and_404_fail_without_retry(self):
        self.gh.always["/users/me/repos"] = ("status", 403, "Forbidden")
        self.assertEqual(snapshot.main(), 1)
        self.assertEqual(self.gh.hits.count("/users/me/repos"), 1)
        self.assertEqual(self.load("meta")["datasets"]["repos"]["status"], "failed")
        self.assertEqual(len(self.load("starred")), 250)

    def test_an_empty_answer_never_replaces_data(self):
        self.assertEqual(snapshot.main(), 0)
        self.gh.starred, self.gh.following = [], []
        for _ in range(4):                                       # however often it repeats
            self.assertEqual(snapshot.main(), 1)                 # and the run says so
            self.assertEqual(len(self.load("starred")), 250)
            self.assertEqual(len(self.load("following")), 130)
        meta = self.load("meta")
        self.assertEqual(meta["datasets"]["starred"]["status"], "kept")
        self.assertEqual(meta["datasets"]["repos"]["status"], "ok")
        os.remove(os.path.join(self.dir, "starred.json"))        # the documented way to accept it
        self.gh.following = [{"login": "u1", "html_url": "h", "avatar_url": "a"}]
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("starred"), [])
        self.assertEqual(len(self.load("following")), 1)

    def test_odd_bodies_fail_that_dataset_only(self):
        self.gh.always["/users/me/repos"] = ("body", {"message": "not a list"})
        self.gh.always["/users/me/following"] = ("body", [None, 5, "x", {"no": "login"}])
        self.assertEqual(snapshot.main(), 1)
        meta = self.load("meta")
        self.assertEqual(meta["datasets"]["repos"]["status"], "failed")
        self.assertEqual(len(self.load("starred")), 250)
        self.assertEqual(self.load("following"), [])             # nothing usable, nothing there before

    def test_everything_down_leaves_files_alone(self):
        self.assertEqual(snapshot.main(), 0)
        before = {n: self.load(n) for n in ("repos", "starred", "following", "models")}
        self.gh.always["/"] = ("status", 500)
        self.assertEqual(snapshot.main(), 1)
        self.assertEqual(before, {n: self.load(n) for n in before})
        self.assertFalse(self.load("meta")["ok"])

    def test_corrupt_old_files_are_survivable(self):
        for name, text in (("meta", "{not json"), ("starred", "[1, 2"), ("models", "null")):
            with open(os.path.join(self.dir, name + ".json"), "w") as f:
                f.write(text)
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("starred")), 250)
        self.assertTrue(self.load("meta")["ok"])

    def test_unwritable_text_leaves_no_temp_file(self):
        self.gh.starred[3]["description"] = "bad \ud83d surrogate"   # cannot be written as UTF-8
        self.assertEqual(snapshot.main(), 1)
        self.no_temp_files()
        self.assertEqual(len(self.load("repos")), 3)


if __name__ == "__main__":
    unittest.main()
