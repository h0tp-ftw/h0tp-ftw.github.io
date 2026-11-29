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



# A cut-down copy of OpenRouter's GET /api/v1/models, with the tricky ids that matter:
# newer previews / experiments, mini / nano / lite / image / chat / pro side models,
# ":free" / ":thinking" / ":beta" / ":online" variants, dated snapshots, the old Claude
# order (version before family) and unrelated providers as filler. Only id, name and
# created are used by snapshot.py.
def _m(mid, name, created):
    return {"id": mid, "name": name, "created": created, "context_length": 128000,
            "pricing": {"prompt": "0.000001", "completion": "0.000002"}}


MODEL_LISTING = [
    # Anthropic
    _m("anthropic/claude-opus-4.6", "Anthropic: Claude Opus 4.6", 1786000000),
    _m("anthropic/claude-opus-4.5", "Anthropic: Claude Opus 4.5", 1764000000),
    _m("anthropic/claude-opus-4.1", "Anthropic: Claude Opus 4.1", 1754400000),
    _m("anthropic/claude-opus-4", "Anthropic: Claude Opus 4", 1747900000),
    _m("anthropic/claude-3-opus", "Anthropic: Claude 3 Opus", 1709600000),
    _m("anthropic/claude-3-opus:beta", "Anthropic: Claude 3 Opus (self-moderated)", 1709600000),
    _m("anthropic/claude-sonnet-4.5", "Anthropic: Claude Sonnet 4.5", 1759200000),
    _m("anthropic/claude-sonnet-4", "Anthropic: Claude Sonnet 4", 1747900000),
    _m("anthropic/claude-3.7-sonnet", "Anthropic: Claude 3.7 Sonnet", 1740400000),
    _m("anthropic/claude-3.7-sonnet:thinking", "Anthropic: Claude 3.7 Sonnet (thinking)", 1740400000),
    _m("anthropic/claude-3.5-sonnet-20240620", "Anthropic: Claude 3.5 Sonnet (2024-06-20)", 1718800000),
    _m("anthropic/claude-3.5-sonnet", "Anthropic: Claude 3.5 Sonnet", 1729600000),
    _m("anthropic/claude-haiku-4.5", "Anthropic: Claude Haiku 4.5", 1760600000),
    _m("anthropic/claude-3.5-haiku", "Anthropic: Claude 3.5 Haiku", 1730400000),
    _m("anthropic/claude-3-haiku", "Anthropic: Claude 3 Haiku", 1710300000),
    # Google
    _m("google/gemini-3.8-flash-preview-11-2026", "Google: Gemini 3.8 Flash Preview", 1794000000),
    _m("google/gemini-3.8-flash-lite", "Google: Gemini 3.8 Flash Lite", 1793000000),
    _m("google/gemini-3.7-flash", "Google: Gemini 3.7 Flash", 1788000000),
    _m("google/gemini-3.7-flash-image-preview", "Google: Gemini 3.7 Flash Image (Nano Banana)", 1789000000),
    _m("google/gemini-3.7-flash-thinking", "Google: Gemini 3.7 Flash Thinking", 1789500000),
    _m("google/gemini-3.5-flash-001", "Google: Gemini 3.5 Flash", 1775000000),
    _m("google/gemini-2.5-flash", "Google: Gemini 2.5 Flash", 1750000000),
    _m("google/gemini-2.5-flash-lite", "Google: Gemini 2.5 Flash Lite", 1753000000),
    _m("google/gemini-2.5-flash-image-preview", "Google: Gemini 2.5 Flash Image Preview", 1756000000),
    _m("google/gemini-2.0-flash-001", "Google: Gemini 2.0 Flash", 1738700000),
    _m("google/gemini-2.0-flash-exp:free", "Google: Gemini 2.0 Flash Experimental (free)", 1733900000),
    _m("google/gemini-4-pro-preview", "Google: Gemini 4 Pro Preview", 1794500000),
    _m("google/gemini-3.5-pro", "Google: Gemini 3.5 Pro", 1780000000),
    _m("google/gemini-3-pro-preview", "Google: Gemini 3 Pro Preview", 1763400000),
    _m("google/gemini-2.5-pro", "Google: Gemini 2.5 Pro", 1750200000),
    _m("google/gemini-2.5-pro-preview-05-06", "Google: Gemini 2.5 Pro Preview 05-06", 1746600000),
    _m("google/gemini-2.5-pro-exp-03-25", "Google: Gemini 2.5 Pro Experimental", 1742900000),
    _m("google/gemma-3-27b-it", "Google: Gemma 3 27B", 1741800000),
    _m("google/gemma-3-27b-it:free", "Google: Gemma 3 27B (free)", 1741800000),
    # OpenAI
    _m("openai/gpt-5.2-chat", "OpenAI: GPT-5.2 Chat", 1792000000),
    _m("openai/gpt-5.2-pro", "OpenAI: GPT-5.2 Pro", 1792000000),
    _m("openai/gpt-5.1", "OpenAI: GPT-5.1", 1763100000),
    _m("openai/gpt-5.1-chat", "OpenAI: GPT-5.1 Chat", 1763100000),
    _m("openai/gpt-5.1-codex", "OpenAI: GPT-5.1-Codex", 1763100000),
    _m("openai/gpt-5.1-codex-mini", "OpenAI: GPT-5.1-Codex-Mini", 1763100000),
    _m("openai/gpt-5.1-codex-max", "OpenAI: GPT-5.1-Codex-Max", 1764000000),
    _m("openai/gpt-5", "OpenAI: GPT-5", 1754600000),
    _m("openai/gpt-5-mini", "OpenAI: GPT-5 Mini", 1754600000),
    _m("openai/gpt-5-nano", "OpenAI: GPT-5 Nano", 1754600000),
    _m("openai/gpt-5-chat", "OpenAI: GPT-5 Chat", 1754600000),
    _m("openai/gpt-5-pro", "OpenAI: GPT-5 Pro", 1759700000),
    _m("openai/gpt-5-codex", "OpenAI: GPT-5 Codex", 1758200000),
    _m("openai/gpt-5-image", "OpenAI: GPT-5 Image", 1760000000),
    _m("openai/gpt-4.1", "OpenAI: GPT-4.1", 1744700000),
    _m("openai/gpt-4.1-mini", "OpenAI: GPT-4.1 Mini", 1744700000),
    _m("openai/gpt-4o", "OpenAI: GPT-4o", 1715400000),
    _m("openai/gpt-4o-2024-11-20", "OpenAI: GPT-4o (2024-11-20)", 1732100000),
    _m("openai/gpt-4o-mini", "OpenAI: GPT-4o-mini", 1721300000),
    _m("openai/gpt-4o:extended", "OpenAI: GPT-4o (extended)", 1715400000),
    _m("openai/gpt-4-turbo", "OpenAI: GPT-4 Turbo", 1712600000),
    _m("openai/gpt-3.5-turbo", "OpenAI: GPT-3.5 Turbo", 1685200000),
    _m("openai/gpt-oss-120b", "OpenAI: gpt-oss-120b", 1754400000),
    _m("openai/gpt-5.1:online", "OpenAI: GPT-5.1 (online)", 1763200000),
    _m("openai/o3-pro", "OpenAI: o3 Pro", 1749600000),
    _m("openai/o3", "OpenAI: o3", 1744800000),
    _m("openai/o4-mini", "OpenAI: o4 Mini", 1744800000),
    _m("openai/codex-mini", "OpenAI: Codex Mini", 1747400000),
    # xAI
    _m("x-ai/grok-4.1-fast", "xAI: Grok 4.1 Fast", 1763700000),
    _m("x-ai/grok-4-fast", "xAI: Grok 4 Fast", 1758200000),
    _m("x-ai/grok-4", "xAI: Grok 4", 1752200000),
    _m("x-ai/grok-3", "xAI: Grok 3", 1744000000),
    _m("x-ai/grok-3-mini", "xAI: Grok 3 Mini", 1744000000),
    _m("x-ai/grok-code-fast-1", "xAI: Grok Code Fast 1", 1756200000),
    # everyone else (filler; none of it may match a family)
    _m("meta-llama/llama-4-maverick", "Meta: Llama 4 Maverick", 1743900000),
    _m("meta-llama/llama-3.3-70b-instruct", "Meta: Llama 3.3 70B Instruct", 1733500000),
    _m("mistralai/mistral-large-2411", "Mistral Large 2411", 1731900000),
    _m("mistralai/mistral-medium-3.1", "Mistral: Mistral Medium 3.1", 1755100000),
    _m("deepseek/deepseek-chat-v3.1", "DeepSeek: DeepSeek V3.1", 1755800000),
    _m("deepseek/deepseek-r1", "DeepSeek: R1", 1737400000),
    _m("qwen/qwen3-coder", "Qwen: Qwen3 Coder 480B A35B", 1753200000),
    _m("qwen/qwen3-max", "Qwen: Qwen3 Max", 1758700000),
    _m("perplexity/sonar", "Perplexity: Sonar", 1738000000),
    _m("perplexity/sonar-pro", "Perplexity: Sonar Pro", 1741300000),
    _m("perplexity/sonar-reasoning-pro", "Perplexity: Sonar Reasoning Pro", 1741300000),
    _m("moonshotai/kimi-k2", "MoonshotAI: Kimi K2", 1752200000),
    _m("z-ai/glm-4.6", "Z.AI: GLM 4.6", 1759200000),
    _m("openrouter/auto", "Auto Router", 1699400000),
    _m("someone/claude-opus-9", "Not Anthropic: a fine-tune with a borrowed name", 1795000000),
    # junk an API can send: must be skipped, not crash
    None, 5, {"name": "no id"}, {"id": 7}, {"id": "anthropic/"}, {"id": "google/gemini-3.6-flash", "created": "soon"},
]

# What the fixture must resolve to.
EXPECTED_FAMILIES = {
    "claude-opus": ("Claude Opus 4.6", "anthropic/claude-opus-4.6"),
    "claude-sonnet": ("Claude Sonnet 4.5", "anthropic/claude-sonnet-4.5"),
    "claude-haiku": ("Claude Haiku 4.5", "anthropic/claude-haiku-4.5"),
    "gemini-pro": ("Gemini 3.5 Pro", "google/gemini-3.5-pro"),
    "gemini-flash": ("Gemini 3.7 Flash", "google/gemini-3.7-flash"),
    "gpt": ("GPT-5.1", "openai/gpt-5.1"),
    "gpt-codex": ("GPT-5.1-Codex", "openai/gpt-5.1-codex"),
    "grok": ("Grok 4", "x-ai/grok-4"),
}


class ModelFamiliesTest(unittest.TestCase):
    """The picking rules on their own, without a server."""

    def resolve(self, *ids):
        return snapshot.resolve_families([_m(mid, mid, 1700000000 + i) for i, mid in enumerate(ids)])

    def test_the_fixture_resolves_every_family(self):
        got = snapshot.resolve_families(MODEL_LISTING)
        self.assertEqual({k: (v["name"], v["id"]) for k, v in got.items()}, EXPECTED_FAMILIES)
        self.assertEqual(list(got), list(snapshot.MODEL_FAMILIES))          # table order
        self.assertEqual(got["claude-opus"], {"name": "Claude Opus 4.6", "version": "4.6",
                                              "id": "anthropic/claude-opus-4.6", "created": 1786000000})

    def test_versions_compare_as_numbers(self):
        got = self.resolve("anthropic/claude-opus-4.10", "anthropic/claude-opus-4.9", "anthropic/claude-opus-4.2")
        self.assertEqual(got["claude-opus"]["name"], "Claude Opus 4.10")
        self.assertEqual(self.resolve("openai/gpt-5", "openai/gpt-4.1")["gpt"]["name"], "GPT-5")

    def test_old_claude_order_counts(self):
        got = self.resolve("anthropic/claude-3.5-sonnet", "anthropic/claude-3.7-sonnet", "anthropic/claude-3.7-sonnet:thinking")
        self.assertEqual(got["claude-sonnet"], {"name": "Claude Sonnet 3.7", "version": "3.7",
                                                "id": "anthropic/claude-3.7-sonnet", "created": 1700000001})
        got = self.resolve("anthropic/claude-3.7-sonnet", "anthropic/claude-sonnet-4")
        self.assertEqual(got["claude-sonnet"]["name"], "Claude Sonnet 4")

    def test_side_models_never_count(self):
        got = self.resolve("google/gemini-9-flash-preview", "google/gemini-9-flash-lite", "google/gemini-9-flash-exp:free",
                           "google/gemini-9-flash-image-preview", "google/gemini-9-flash-thinking", "google/gemini-9-flash-latest",
                           "openai/gpt-9-mini", "openai/gpt-9-nano", "openai/gpt-9-chat", "openai/gpt-9o", "openai/gpt-9-2030-01-01",
                           "openai/gpt-9-codex-mini", "anthropic/claude-opus-9-20300101", "anthropic/claude-opus-9:beta",
                           "x-ai/grok-9-fast", "other/gpt-9", "google/gemini-1.5-flash")
        self.assertEqual({k: v["name"] for k, v in got.items()}, {"gemini-flash": "Gemini 1.5 Flash"})

    def test_hyphenated_versions(self):
        got = self.resolve("anthropic/claude-opus-4-5", "anthropic/claude-opus-4.1", "anthropic/claude-3-5-sonnet",
                           "openai/gpt-5-2", "openai/gpt-5.1", "anthropic/claude-haiku-4.10", "anthropic/claude-haiku-4-9")
        self.assertEqual(got["claude-opus"]["name"], "Claude Opus 4.5")
        self.assertEqual(got["claude-opus"]["version"], "4.5")
        self.assertEqual(got["claude-opus"]["id"], "anthropic/claude-opus-4-5")    # the id stays as listed
        self.assertEqual(got["claude-sonnet"]["name"], "Claude Sonnet 3.5")
        self.assertEqual(got["gpt"]["name"], "GPT-5.2")                           # 5-2 beats 5.1
        self.assertEqual(got["claude-haiku"]["name"], "Claude Haiku 4.10")        # dotted 4.10 beats hyphenated 4-9
        self.assertEqual(self.resolve("google/gemini-2-0-flash")["gemini-flash"]["name"], "Gemini 2.0 Flash")

    def test_dates_and_revisions_are_not_versions(self):
        got = self.resolve("anthropic/claude-opus-4-20250514", "anthropic/claude-3-5-sonnet-20240620",
                           "x-ai/grok-4-0709", "x-ai/grok-2-1212", "openai/gpt-4-0613", "openai/gpt-4-1106-preview",
                           "openai/gpt-5-001", "anthropic/claude-opus-4-05", "anthropic/claude-sonnet-4-123")
        self.assertEqual(got, {})
        # at most one hyphen part, a single digit with nothing numeric after it; no leading zero
        got = self.resolve("anthropic/claude-opus-4-11-20", "openai/gpt-5-8-7", "openai/gpt-4-32", "anthropic/claude-opus-4-10",
                           "anthropic/claude-opus-4-5-1", "anthropic/claude-opus-4.5-1", "anthropic/claude-opus-4--5",
                           "anthropic/claude-opus-04", "anthropic/claude-opus-4-", "x-ai/grok-4-1-2", "openai/gpt-2025",
                           "openai/gpt-5-2025-08-07", "anthropic/claude-opus-100")
        self.assertEqual(got, {})
        got = self.resolve("google/gemini-2.0-flash-001", "google/gemini-2-5-flash-001")
        self.assertEqual(got["gemini-flash"]["name"], "Gemini 2.5 Flash")          # a revision suffix is not the version

    def test_odd_created_values(self):
        listing = [{"id": "google/gemini-2.0-flash", "created": float("nan")},
                   {"id": "google/gemini-2.0-flash-001", "created": float("inf")},
                   {"id": "openai/gpt-5", "created": True}, {"id": "x-ai/grok-4", "created": "1750000000"},
                   {"id": "anthropic/claude-opus-4.6", "created": 1786000000}]
        got = snapshot.resolve_families(listing)
        self.assertEqual(got["gemini-flash"]["created"], 0)
        self.assertEqual(got["gpt"]["created"], 0)
        self.assertEqual(got["grok"]["created"], 0)
        self.assertEqual(got["claude-opus"]["created"], 1786000000)
        json.dumps(got, allow_nan=False)                                           # nothing unwritable

    def test_same_version_goes_to_the_newest_entry(self):
        listing = [_m("google/gemini-2.0-flash", "a", 100), _m("google/gemini-2.0-flash-001", "b", 200),
                   _m("google/gemini-2.0-flash-002", "c", 150)]
        self.assertEqual(snapshot.resolve_families(listing)["gemini-flash"]["id"], "google/gemini-2.0-flash-001")
        self.assertEqual(snapshot.resolve_families(listing)["gemini-flash"]["name"], "Gemini 2.0 Flash")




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
        self.models = {"data": list(MODEL_LISTING)}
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
        models = self.load("models")
        self.assertEqual(models["gemini_flash"], "Gemini 3.7 Flash")     # the old key, for older pages
        self.assertEqual({k: (v["name"], v["id"]) for k, v in models["families"].items()}, EXPECTED_FAMILIES)
        self.assertRegex(models["updated"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        meta = self.load("meta")
        self.assertTrue(meta["ok"])
        self.assertNotIn("note", meta["datasets"]["models"])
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

    # ---- model names ------------------------------------------------------

    def save(self, name, data):
        with open(os.path.join(self.dir, name + ".json"), "w", encoding="utf-8") as f:
            json.dump(data, f)

    def test_model_listing_down_keeps_previous_names(self):
        self.assertEqual(snapshot.main(), 0)
        before = self.load("models")
        self.gh.always["/models"] = ("status", 500)
        self.assertEqual(snapshot.main(), 0)                     # never fails the run...
        self.assertEqual(self.load("models"), before)            # ...names and "updated" stay as they were
        self.assertEqual(self.load("models")["gemini_flash"], "Gemini 3.7 Flash")
        meta = self.load("meta")
        self.assertTrue(meta["ok"])
        self.assertIn("kept the previous names", meta["datasets"]["models"]["note"])
        self.assertEqual(self.bundle()["models"], before)

    def test_first_run_without_a_listing_writes_the_old_key(self):
        self.gh.always["/models"] = ("status", 404)
        self.assertEqual(snapshot.main(), 0)
        models = self.load("models")
        self.assertEqual(models["gemini_flash"], "Gemini Flash")
        self.assertEqual(models["families"], {})                 # the page keeps its own text
        self.assertNotIn("updated", models)                      # never checked, so no date

    def test_a_broken_listing_changes_nothing(self):
        self.assertEqual(snapshot.main(), 0)
        before = self.load("models")
        few = [_m("anthropic/claude-opus-9", "x", 1), _m("google/gemini-9-flash", "y", 1)]
        for body in ({"data": few}, {"data": {"not": "a list"}}, [MODEL_LISTING], {"error": "nope"}, {"data": []}):
            self.gh.models = body
            self.assertEqual(snapshot.main(), 0, body)
            self.assertEqual(self.load("models"), before, body)
            self.assertIn("looks broken", self.load("meta")["datasets"]["models"]["note"])

    def test_names_never_go_backwards(self):
        self.save("models", {"gemini_flash": "Gemini 3.7 Flash", "updated": "2026-11-01T06:20:00Z", "families": {
            "claude-opus": {"name": "Claude Opus 4.7", "version": "4.7", "id": "anthropic/claude-opus-4.7", "created": 1790000000},
            "gpt": {"name": "GPT-5", "version": "5", "id": "openai/gpt-5", "created": 1754600000},
        }})
        self.assertEqual(snapshot.main(), 0)
        fams = self.load("models")["families"]
        self.assertEqual(fams["claude-opus"]["name"], "Claude Opus 4.7")     # 4.6 in the listing would be a step back
        self.assertEqual(fams["claude-opus"]["id"], "anthropic/claude-opus-4.7")
        self.assertEqual(fams["gpt"]["name"], "GPT-5.1")                      # moving forward is fine
        self.assertNotEqual(self.load("models")["updated"], "2026-11-01T06:20:00Z")
        note = self.load("meta")["datasets"]["models"]["note"]
        self.assertIn("claude-opus", note)                                    # the run says what it kept
        self.assertIn("Claude Opus 4.7", note)
        self.assertNotIn("gpt:", note)

    def test_a_models_json_from_before_families(self):
        self.save("models", {"gemini_flash": "Gemini 3.9 Flash"})          # newer than anything listed
        self.assertEqual(snapshot.main(), 0)
        models = self.load("models")
        self.assertEqual(models["gemini_flash"], "Gemini 3.9 Flash")
        self.assertEqual(models["families"]["gemini-flash"]["name"], "Gemini 3.9 Flash")
        self.assertEqual(models["families"]["claude-opus"]["name"], "Claude Opus 4.6")
        self.save("models", {"gemini_flash": "Gemini 2.5 Flash"})          # older: replaced
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("models")["gemini_flash"], "Gemini 3.7 Flash")

    def test_deleting_a_family_entry_lets_the_listing_decide(self):
        # The old key no longer counts once the file has a "families" object.
        self.save("models", {"gemini_flash": "Gemini 9 Flash", "families": {
            "claude-opus": {"name": "Claude Opus 4.6", "version": "4.6"}}})
        self.assertEqual(snapshot.main(), 0)
        models = self.load("models")
        self.assertEqual(models["families"]["gemini-flash"]["name"], "Gemini 3.7 Flash")
        self.assertEqual(models["gemini_flash"], "Gemini 3.7 Flash")

    def test_a_family_missing_from_the_listing_keeps_its_name(self):
        self.assertEqual(snapshot.main(), 0)
        self.gh.models = {"data": [m for m in MODEL_LISTING if not (isinstance(m, dict) and str(m.get("id")).startswith("x-ai/"))]}
        self.gh.models["data"].append(_m("anthropic/claude-opus-4.8", "Anthropic: Claude Opus 4.8", 1795000000))
        self.assertEqual(snapshot.main(), 0)
        fams = self.load("models")["families"]
        self.assertEqual(fams["grok"]["name"], "Grok 4")                     # kept from the run before
        self.assertEqual(fams["claude-opus"]["name"], "Claude Opus 4.8")      # the rest still moved on
        self.assertIn("grok", self.load("meta")["datasets"]["models"]["note"])

    def test_hand_added_entries_survive(self):
        self.save("models", {"families": {"my-pin": {"name": "Something Else 1"}}})
        self.assertEqual(snapshot.main(), 0)
        fams = self.load("models")["families"]
        self.assertEqual(fams["my-pin"], {"name": "Something Else 1"})
        self.assertEqual(list(fams)[-1], "my-pin")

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
