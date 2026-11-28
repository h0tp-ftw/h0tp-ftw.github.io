#!/usr/bin/env python3
"""Offline checks for snapshot.trim_repo (no network).

Run:  python3 .github/scripts/test_snapshot.py
"""
import os
import sys
import unittest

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


if __name__ == "__main__":
    unittest.main()
