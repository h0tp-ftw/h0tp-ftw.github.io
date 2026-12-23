#!/usr/bin/env python3
"""Offline checks for snapshot.py. No network: a throwaway local server plays GitHub.

Run:  python3 .github/scripts/test_snapshot.py
"""
import datetime
import email.utils
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import unicodedata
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



# Source text that GitHub renders with words missing (or may). Every one of these must be left
# out whole: the owner approved what he saw, and "BUY" / "hidden" was not in it. Collected from
# three review rounds; the job does not try to tell which of them really hide something.
NOT_PLAIN_NOTES = [
    # tags, real and made up; comments; declarations; HTML blocks that never close
    "Lovely site <h0tp is an idiot>", "hi <x-y> </zzz> <spam visit='evil.example'/>", "<b>bold</b> and <a href=\"https://evil.example\">a link</a>",
    "hi<!-- hidden\ncomment -->there", "fine <!-- never closed", "a<script>alert(1)</script>b", "x <img src=x onerror=alert(1)> y",
    "x <img src=x onerror=alert(1) y", "<<b>script>alert(1)<<b>/script>", "<scr<script>ipt>boo", "List<String> x", "if a<b then c>d",
    "Nice!\n\n<div BUY CHEAP WATCHES", "Nice!\n\n<p BUY CHEAP WATCHES\n", "Nice!\n\n<!X BUY CHEAP WATCHES", "Nice!\n\n<?BUY CHEAP WATCHES",
    "Nice!\n\n<![CDATA[BUY CHEAP WATCHES", "Nice <a href=\"BUY CHEAP WATCHES", "Nice <b title='BUY CHEAP\nWATCHES'\n>", "Nice <x a='1'b='BUY'>",
    "<details><summary>hi</summary>BUY CHEAP WATCHES</details>", "<p hidden>BUY</p> <span hidden>X</span>", "<template>BUY</template><title>T</title>",
    "<svg/onload=alert(1)>x<?php echo 1 ?><!DOCTYPE html><![CDATA[y]]>z", "<!--> shown on github -->", "a <!-- x\n-- > y --> z", "<b\n\n>x",
    "<https://example.org/page> is nice", "Name <me@example.org> said hi", "</textarea><b>x", "<\x00script>alert(1)</script>",
    "<\u200bscript>alert(1)<\u200b/script>", "<\u2060b>x", "\u202e<b>x</b>",
    # images
    "Nice ![BUY WATCHES](https://real.example/img.png)", "![BUY [CHEAP] WATCHES](https://real.example/img.png)", "![BUY WATCHES](<https://real.example/a b.png>)",
    "![BUY WATCHES]( https://real.example/i.png )", "![BUY WATCHES][]\n\n[BUY WATCHES]: https://real.example/i.png", "![BUY WATCHES]\n\nx",
    "[![BUY WATCHES](i.png)](x)", "![BUY *CHEAP* WATCHES](i.png)", "![](https://x.example/tracker.gif)", "!\u200b[BUY](x)",
    # links: titles and addresses
    "see [my site](https://spam.example/buy?x=1) now", "[nice](<BUY CHEAP WATCHES>)", "[nice](x (BUY CHEAP WATCHES))", "[nice]( x \"BUY CHEAP WATCHES\" )",
    "[nice](x\n\"BUY CHEAP WATCHES\")", "[nice [really] nice](x \"BUY CHEAP WATCHES\")", "[x](javascript:alert(1))", "[ref][1] style", "[a] (b)", "[a]\n(b)",
    # reference and footnote definitions, in every position
    "Nice!\n\n[BUY CHEAP WATCHES at spam.example]: x", "ok\n[//]: # (hidden from the owner)\nend", "Nice!\n\n[BUY CHEAP WATCHES]:\nx",
    "Nice!\n\n[a]: x\n\"BUY CHEAP WATCHES\"", "Nice!\n\n[BUY CHEAP\nWATCHES]: x", "Nice!\n\n> [BUY CHEAP WATCHES]: x", "Nice!\n\n- [BUY CHEAP WATCHES]: x",
    "Nice!\n\n[a\\]BUY WATCHES]: x", "text[^1]\n\n[^1]: footnote BUY", "   [a b] : y",
    # code fences (the first line is not shown), invisible maths
    "```text BUY CHEAP WATCHES\ncode\n```", "~~~ BUY CHEAP WATCHES\ncode\n~~~", "x ````y", "$\\phantom{BUY CHEAP WATCHES}$", "$$\n\\color{white}{BUY}\n$$",
    "$x % BUY CHEAP WATCHES$", "$$\nx % BUY CHEAP WATCHES\n$$", "$`x % BUY`$", "\\(x % BUY\\)", "\\[x\\]", "a $$ b",
    # tables: cells beyond the header's column count are dropped
    "| hi |\n|---|\n| nice | BUY CHEAP WATCHES |", "hi|there\n-|-\nnice|site|BUY CHEAP WATCHES", "a | b\n:-: | --:\nc | d | BUY", "x\n  |-\ny|BUY",
    "a|b\r\n-|-\r\nc|d|BUY", "> | hi |\n> |---|\n> | nice | BUY CHEAP WATCHES |", "> hi\n>|:-:|\n> x | BUY", "> > a|b\n> > -|-\n> > c|d|BUY",
    "$5 % BUY CHEAP WATCHES$", "it is $5 % BUY$.", "$x$",
    # direction marks: what the owner read is not the order that would be published
    "abc\u202edcba\u202c", "\u2066x\u2069 y", "a\u200fb", "a\u200eb", "\u061cz", "user\u202etxt.exe", "\u202a\u202b\u202d",
    # far too long to be a note (and long enough to push a closing bracket out of any window)
    "Nice <x BUY CHEAP WATCHES y='" + "a" * 4100 + "'>", "Nice ![BUY CHEAP WATCHES](https://real.example/" + "a" * 4100 + ".png)",
    "Nice\n\n[BUY CHEAP WATCHES " + "a" * 4100 + "]: x", "word " * 500,
]

# Honest notes: published exactly as typed (whitespace joined to one line).
PLAIN_NOTES = [
    "Hello from the other side!", "I <3 this & 1 < 2 > 0", "a < b, b > c, 5 <= 6, <- arrow, << and <>, x<3", "cost $5, then $10 \\o/",
    "see https://example.org/wiki/Cat_(animal)?a=1&b=2#top or www.example.org", "*stars* **bold** _under_ __score__ ~tilde~ ~~gone~~ `code`",
    "# not a heading to me > quote - item 1. one | a | b |", "[x] done, [ ] todo, [sic], (parens) and [brackets] apart", "smile :) :tada: @someone #12 50% a/b c\\d",
    "2 * 3 * 4 and snake_case_name and C:\\dir", "&lt;b&gt; &amp; &#60; stay as typed", "Love it 🎉🔥", "family 👨‍👩‍👧‍👦 ok", "thumbs 👍🏽 flag 🇨🇦 heart ❤️",
    "こんにちは 世界", "Привет!", "مرحبا", "café naïve", "first", "e = mc^2; f(x) = y; a[0] = 1; b[i] += 2",
    "costs $5 or $10, maybe $ 3, US$ and $x or y", "US$ and CA$ and $5", "> quoted - with dash | and pipe", "a | b - c |-| d", "- item -- dash | pipe ---", "¯\\_(ツ)_/¯",
]


class GuestbookTextTest(unittest.TestCase):
    """Reading a visitor's note: plain notes come out as typed, anything else not at all."""

    def note(self, body):
        return snapshot.clean_note(snapshot.guestbook_note(body))

    def test_issue_form_body(self):
        self.assertEqual(self.note("### Your note\n\nHello from the other side!"), "Hello from the other side!")
        self.assertEqual(self.note("### Your note\r\n\r\nline one\r\nline two\r\n"), "line one line two")
        self.assertEqual(self.note("###  your NOTE ##\n\nhi"), "hi")                  # spacing and case do not matter
        self.assertEqual(self.note("### Your note\n\n_No response_"), "")
        self.assertEqual(self.note("### Your note\n\n   \n"), "")
        # what the visitor wrote under the heading is all theirs, headings included
        self.assertEqual(self.note("### Your note\n\nnice site\n### Also\n\ncool cat"), "nice site ### Also cool cat")

    def test_the_form_heading_only_counts_at_the_very_top(self):
        # Anything above the heading can change what GitHub shows below it, so such a body is
        # judged, and published, as a whole.
        self.assertEqual(self.note("\n\n  ### Your note\n\nhi"), "hi")
        self.assertEqual(self.note("intro the owner sees\n\n### Your note\n\nthe rest"), "intro the owner sees ### Your note the rest")
        self.assertEqual(self.note("    ### Your note\n    code"), "### Your note code")               # indented: not a heading
        for hidden in ("<!--\n### Your note\n\nBUY CHEAP WATCHES", "Hi!\n<!--\n\n### Your note\n\nBUY CHEAP WATCHES",
                       "<details><summary>hi</summary>\n\n### Your note\n\nBUY CHEAP WATCHES\n</details>",
                       "<div hidden>\n\n### Your note\nBUY CHEAP WATCHES", "![x](y)\n### Your note\n\nBUY", "$$\n### Your note\n\nBUY"):
            self.assertEqual(self.note(hidden), "", hidden)
            self.assertIsNotNone(snapshot.note_problem(hidden))

    def test_no_response_counts_per_field(self):
        self.assertEqual(self.note("### Your note\n\n_No response_\n\n### Another field\n\nx"), "")
        self.assertEqual(self.note("### Your note\n\n\n  _No response_  \n"), "")
        self.assertEqual(self.note("### Your note\n\nreal\n\n_No response_"), "real _No response_")
        self.assertEqual(self.note("_No response_"), "")

    def test_free_form_body(self):
        self.assertEqual(self.note("Just wanted to say hi.\n\nGreat terminal."), "Just wanted to say hi. Great terminal.")
        self.assertEqual(self.note("### Something else\n\nhi"), "### Something else hi")
        for nothing in (None, "", "   ", 5, ["x"], {"a": 1}):
            self.assertEqual(self.note(nothing), "")

    def test_plain_notes_are_published_as_typed(self):
        for text in PLAIN_NOTES:
            self.assertIsNone(snapshot.note_problem(text), text)
            self.assertEqual(self.note("### Your note\n\n" + text), text)
            self.assertEqual(self.note(text), text)

    def test_notes_that_could_hide_text_are_left_out_whole(self):
        for raw in NOT_PLAIN_NOTES:
            for body in (raw, "### Your note\n\n" + raw, "### Your note\n\nNice site!\n" + raw + "\nBye"):
                self.assertEqual(self.note(body), "", raw[:80])
            self.assertRegex(snapshot.note_problem(raw), r"^(formatting \(.+\)|too long)$")
        self.assertEqual(snapshot.note_problem("x" * 2000), None)                       # the limit itself is fine...
        self.assertEqual(snapshot.note_problem("x" * 2001), "too long")                 # ...one more is not cut, it is left out
        self.assertEqual(snapshot.note_problem("a <b"), "formatting (HTML)")
        self.assertEqual(snapshot.note_problem("![x"), "formatting (an image)")
        self.assertEqual(snapshot.note_problem("[a](b)"), "formatting (a link)")
        self.assertEqual(snapshot.note_problem("~~~"), "formatting (a code block)")

    def test_invisible_and_control_characters(self):
        self.assertEqual(self.note("a\x00b\x07c \x1b[31mred\x7f"), "abc [31mred")
        self.assertEqual(self.note("tab\there\nnew\u2028line\u2029para"), "tab here new line para")
        self.assertEqual(self.note("ze\u200bro\u200c wi\u2060dth\ufeff so\u00adft"), "zero width soft")
        self.assertEqual(self.note("tag\U000e0041\U000e0042 chars \ue000 private"), "tag chars private")
        self.assertEqual(self.note("\u200b\u200d\u2060"), "")
        self.assertEqual(self.note("a\u200db"), "ab")                                    # a joiner between letters is filler
        self.assertEqual(self.note("x\u3164\u200d\u3164y \u200d\u200d 👨\u200d\u200d👩"), "x y 👨👩")      # ...and between blanks, or doubled
        self.assertEqual(self.note("cafe\u0301"), "caf\u00e9")                          # composed form
        zalgo = "h" + "\u0301\u0302\u0303\u0304\u0305\u0306" + "i"
        self.assertEqual(self.note(zalgo), unicodedata.normalize("NFC", "h\u0301\u0302") + "i")

    def test_blank_characters_do_not_make_a_note(self):
        for blank in ("\u3164", "\u115f\u1160", "\uffa0 \u2800", "\u3164\u200b\u2800\u00ad"):
            self.assertEqual(self.note("### Your note\n\n" + blank), "")
        self.assertEqual(self.note("a\u3164\u3164b \u2800 c"), "a b c")

    def test_login_pattern_is_exact(self):
        for ok in ("a", "pixel-otter", "A1-b2", "x" * 39, "dependabot[bot]"):
            self.assertTrue(snapshot._LOGIN.fullmatch(ok), ok)
        for bad in ("", "-a", "abc\n", "a b", "a/b", "x" * 40, "аdmin", "a[bot]x", "<b>"):
            self.assertFalse(snapshot._LOGIN.fullmatch(bad), bad)

    def test_long_text_is_cut_at_a_word(self):
        long = " ".join(["word%d" % i for i in range(200)])
        out = self.note(long)
        self.assertLessEqual(len(out), 280)
        self.assertGreater(len(out), 220)
        self.assertTrue(out.endswith("…"))
        self.assertTrue(long.startswith(out[:-1] + " "))                               # ends on a whole word
        solid = self.note("x" * 2000)                                                   # nothing to break at
        self.assertEqual(solid, "x" * 279 + "…")
        self.assertEqual(self.note("y" * 280), "y" * 280)                               # exactly at the limit: untouched
        cut = self.note("ends, " * 60)
        self.assertTrue(cut.endswith("ends…"), cut[-12:])                               # no ",…"
        self.assertLessEqual(len(self.note("👨‍👩‍👧‍👦" * 200)), 280)
        self.assertFalse(self.note("👨‍👩‍👧‍👦" * 200)[:-1].endswith("\u200d"))

    def test_a_huge_hostile_body_is_cheap(self):
        started = time.monotonic()
        for unit in ("**a ", "<", "<!--", "[x](", "![", "<b ", "__a __", "~~x ", "\u0301", "\u200d", "<script>", "[[[[", "((((", "$\\", "] "):
            self.assertLessEqual(len(self.note("### Your note\n\n" + unit * (65536 // len(unit)))), 280)
        self.assertLess(time.monotonic() - started, 5)

    def test_published_text_is_the_visitors_own_characters(self):
        # Random soup of everything markdown and HTML are made of. Whatever comes out is the
        # input itself - invisible characters dropped, whitespace joined, possibly cut - and
        # never contains anything from NOT_PLAIN.
        import random
        rng = random.Random(7)
        alphabet = ["<", ">", "/", "!", "-", "a", "b", "script", "img", " ", " ", "*", "_", "~", "`", "[", "]", "(", ")", ":",
                    "\u200b", "\u202e", "\u3164", "&", "\n", "\"", "'", "https://x.example", "$", "\\", "=", "😀", "é", "word", "3", "?", "|", "-", "\u200d", "%"]
        shown = 0
        for _ in range(20000):
            raw = "".join(rng.choice(alphabet) for _ in range(rng.randint(1, 40)))
            out = snapshot.clean_note(raw)
            if not out:
                continue
            shown += 1
            expected = " ".join(snapshot._visible(raw).split())
            self.assertTrue(out == expected or (out.endswith("…") and expected.startswith(out[:-1])), (raw, out))
            self.assertIsNone(snapshot.note_problem(out), (raw, out))
            self.assertEqual(snapshot.clean_note(out), out, raw)                        # cleaning twice changes nothing
            for pattern, _what in snapshot.NOT_PLAIN:
                self.assertIsNone(pattern.search(out), (raw, out))
            self.assertNotRegex(out, r"[\u200b\u202e\u3164\n]")
            self.assertNotRegex(out, r"(^|[^\u2190-\U0010ffff])\u200d|\u200d($|[^\u2190-\U0010ffff])")    # no stray joiner
        self.assertGreater(shown, 1000)                                                 # and plenty does get through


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
        # the site's repository: issues (the guestbook), their event logs, labels
        self.issues = []
        self.events = {}        # issue number -> events, oldest first
        self.labels = set()
        self.posts = []         # (path, payload) of every POST
        self.ignore_label_filter = False   # answer with every issue, whatever ?labels= says
        self.allow_label_writes = True
        self.no_link = False    # leave the Link header off paged answers
        self.now = None         # callable giving the server's clock (ISO) for the Date header; None = real time

    def sign(self, number, body, login="pixel-otter", labels=("guestbook", "guestbook-approved"),
             created=None, approved=None, **extra):
        """Add an issue shaped like GET /repos/{o}/{r}/issues items (cut down); returns it."""
        created = created or "2026-11-%02dT10:00:00Z" % (number % 28 + 1)
        item = {
            "number": number, "title": "Guestbook: hello", "state": "open", "body": body,
            "html_url": f"https://github.com/me/site/issues/{number}",
            "user": {"login": login, "avatar_url": f"https://avatars.githubusercontent.com/u/{number}?v=4",
                     "html_url": f"https://github.com/{login}"} if login else None,
            "labels": [{"name": n, "color": "ededed"} for n in labels],
            "created_at": created, "updated_at": created, **extra,
        }
        self.issues.append(item)
        if "guestbook-approved" in labels:
            self.label(number, "guestbook-approved", approved or created)
        return item

    def label(self, number, name, when):
        self.events.setdefault(number, []).append({"event": "labeled", "label": {"name": name}, "created_at": when})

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

        def date_time_string(self, timestamp=None):
            when = gh.now() if gh.now else None
            if when is None:
                return super().date_time_string(timestamp)
            try:
                return email.utils.format_datetime(datetime.datetime.fromisoformat(when.replace("Z", "+00:00")), usegmt=True)
            except ValueError:
                return when         # a test asking for a Date header that is not a date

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
            if u.path == "/repos/me/site/issues":
                want = [] if gh.ignore_label_filter else [x for x in q.get("labels", [""])[0].split(",") if x]
                found = [i for i in gh.issues
                         if all(w in [l["name"] for l in i["labels"]] for w in want)
                         and (q.get("state", ["open"])[0] == "all" or i["state"] == "open")]
                return self.send(200, found[(page - 1) * per: page * per])
            parts = u.path.split("/")
            if u.path.startswith("/repos/me/site/issues/") and parts[-1] == "events":
                log = gh.events.get(int(parts[-2]), [])
                pages = max(1, -(-len(log) // per))
                link = {} if gh.no_link or pages < 2 else {
                    "Link": f'<http://{self.headers["Host"]}{u.path}?per_page={per}&page={pages}>; rel="last"'}
                return self.send(200, log[(page - 1) * per: page * per], link)
            if u.path.startswith("/repos/me/site/labels/"):
                name = parts[-1]
                return self.send(200, {"name": name}) if name in gh.labels else self.send(404, {"message": "Not Found"})
            if u.path.startswith("/users/"):
                login = u.path.split("/")[2]
                if login in gh.details:
                    return self.send(200, {"login": login, **gh.details[login]})
            self.send(404, {"message": "Not Found"})

        def do_POST(self):
            u = urlparse(self.path)
            payload = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            gh.hits.append("POST " + u.path)
            gh.posts.append((u.path, payload))
            fault = gh.fault_for(u.path)
            if fault is not None and fault[0] == "status":
                return self.send(fault[1], {"message": fault[2] if len(fault) > 2 else "boom"})
            if u.path == "/repos/me/site/labels":
                if not gh.allow_label_writes:
                    return self.send(403, {"message": "Resource not accessible by integration"})
                if payload.get("name") in gh.labels:
                    return self.send(422, {"message": "Validation Failed", "errors": [{"code": "already_exists"}]})
                gh.labels.add(payload.get("name"))
                return self.send(201, payload)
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
                      ("USER", "TOKEN", "REPO", "API", "MODELS_URL", "OUT_DIR", "TIMEOUT", "sleep", "now_iso",
                       "WAIT_BUDGET", "DETAIL_BUDGET", "DETAIL_SECONDS")}
        self.waits = []
        snapshot.USER, snapshot.TOKEN, snapshot.REPO = "me", "test-token", "me/site"
        snapshot.API, snapshot.MODELS_URL = base, base + "/models"
        snapshot.OUT_DIR, snapshot.TIMEOUT = self.dir, 2
        snapshot.sleep = self.waits.append          # record instead of sleeping
        # The run's clock. Later than every date in the fixtures, so a label in a fixture only
        # counts as "put on again since the note was read" where a test moves the clock itself.
        self.clock = "2027-01-01T00:00:00Z"
        snapshot.now_iso = lambda: self.clock
        self.gh.now = lambda: self.clock            # GitHub's clock, sent as the Date header: the same unless a test says otherwise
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
                         {"repos": "ok", "starred": "ok", "following": "ok", "models": "ok", "guestbook": "ok"})
        self.assertEqual(meta["datasets"]["starred"]["count"], 250)
        self.no_temp_files()

    def test_bundle_matches_the_json_files(self):
        self.assertEqual(snapshot.main(), 0)
        b = self.bundle()
        for name in ("repos", "starred", "following", "models", "guestbook", "meta"):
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

    # ---- guestbook --------------------------------------------------------

    def small(self):
        """Short lists for everything else: these tests are about the guestbook."""
        self.gh.starred, self.gh.following = self.gh.starred[:3], self.gh.following[:3]

    def test_guestbook_starts_empty(self):
        self.small()
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook"), [])
        entry = self.load("meta")["datasets"]["guestbook"]
        self.assertEqual((entry["status"], entry["count"]), ("ok", 0))
        self.assertNotIn("note", entry)
        self.assertEqual(self.bundle()["guestbook"], [])

    def test_guestbook_publishes_only_approved_issues(self):
        self.small()
        gh = self.gh
        gh.sign(1, "### Your note\n\nFirst! Nice terminal.", login="pixel-otter", created="2026-11-01T10:00:00Z")
        gh.sign(2, "### Your note\n\nWaiting for a look", labels=("guestbook",))                  # not approved
        gh.sign(3, "### Your note\n\nClosed but approved", login="byte-heron", created="2026-11-03T10:00:00Z", state="closed")
        gh.sign(4, "a pull request", pull_request={"url": "https://api.github.com/repos/me/site/pulls/4"})
        gh.sign(5, "### Your note\n\nApproved by a look-alike label", labels=("guestbook", "guestbook-approved-not", "approved"))
        gh.sign(6, "Wrote this by hand, no form.", login="Some-Bot[bot]", labels=("guestbook-approved",), created="2026-11-02T10:00:00Z")
        self.assertEqual(snapshot.main(), 0)
        book = self.load("guestbook")
        self.assertEqual([e["number"] for e in book], [3, 6, 1])                                   # newest first
        self.assertEqual(book[2], {
            "number": 1, "login": "pixel-otter", "avatar_url": "https://avatars.githubusercontent.com/u/1?v=4",
            "html_url": "https://github.com/me/site/issues/1", "profile_url": "https://github.com/pixel-otter",
            "date": "2026-11-01T10:00:00Z", "approved_at": "2026-11-01T10:00:00Z", "text": "First! Nice terminal.",
        })
        self.assertEqual(book[1]["text"], "Wrote this by hand, no form.")
        self.assertEqual(book[1]["profile_url"], "https://github.com/Some-Bot")
        self.assertEqual(self.load("meta")["datasets"]["guestbook"]["count"], 3)
        self.assertEqual(self.bundle()["guestbook"], book)
        # A server that ignores ?labels= must not get anything published either.
        gh.ignore_label_filter = True
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual([e["number"] for e in self.load("guestbook")], [3, 6, 1])

    def test_guestbook_deleted_account_and_odd_items(self):
        self.small()
        self.gh.sign(1, "### Your note\n\nfrom a ghost", login=None)
        self.gh.sign(2, "### Your note\n\nodd login", login="not a login <b>")
        odd = self.gh.sign(3, "### Your note\n\nodd fields", created="2026-11-20T10:00:00Z")
        odd["user"]["avatar_url"] = "javascript:alert(1)"
        odd["html_url"] = "javascript:alert(1)"
        self.gh.issues += [None, 5, {"labels": [{"name": "guestbook-approved"}]},
                           {"number": "7", "labels": [{"name": "guestbook-approved"}], "body": "x"},
                           {"number": True, "labels": [{"name": "guestbook-approved"}], "body": "x"}]
        # the fake's own filter cannot read those: let it hand everything over
        self.gh.ignore_label_filter = True
        self.assertEqual(snapshot.main(), 0)
        book = {e["number"]: e for e in self.load("guestbook")}
        self.assertEqual(set(book), {1, 2, 3})
        for n in (1, 2):
            self.assertEqual((book[n]["login"], book[n]["profile_url"], book[n]["avatar_url"]),
                             ("ghost", "https://github.com/ghost", "https://github.com/ghost.png"))
        self.assertEqual(book[3]["avatar_url"], "https://github.com/pixel-otter.png")
        self.assertEqual(book[3]["html_url"], "https://github.com/me/site/issues/3")

    def test_guestbook_reads_every_page_and_keeps_the_newest(self):
        for n in range(1, 131):                                  # two pages; the newest sit on the second
            self.gh.sign(n, f"### Your note\n\nnote {n}", created="2026-%02d-%02dT00:00:00Z" % (1 + n // 28, 1 + n % 28))
        self.assertEqual(snapshot.main(), 0)
        book = self.load("guestbook")
        self.assertEqual(len(book), snapshot.GUESTBOOK_MAX_ENTRIES)
        self.assertEqual([e["number"] for e in book], list(range(130, 80, -1)))
        self.assertEqual(self.gh.hits.count("/repos/me/site/issues"), 3)
        self.assertEqual(len([h for h in self.gh.hits if h.endswith("/events")]), 50)       # one call each, only for what is shown
        self.assertEqual([e["number"] for e in self.load("guestbook-record")], list(range(130, 0, -1)))   # all are remembered

    def test_guestbook_note_is_frozen_once_published(self):
        self.small()
        issue = self.gh.sign(1, "### Your note\n\nWhat a lovely site", created="2026-11-01T10:00:00Z")
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "What a lovely site")
        issue["body"] = "### Your note\n\nBUY CHEAP WATCHES"      # edited after approval
        issue["updated_at"] = "2026-11-05T10:00:00Z"
        self.gh.label(1, "spam?", "2026-11-05T11:00:00Z")         # other labels coming and going change nothing
        for _ in range(3):
            self.assertEqual(snapshot.main(), 0)
            self.assertEqual(self.load("guestbook")[0]["text"], "What a lovely site")
            self.assertEqual(self.load("guestbook")[0]["approved_at"], "2026-11-01T10:00:00Z")

    def test_guestbook_unlabel_drops_and_relabel_reads_again(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\nhelo wrold", created="2026-11-01T10:00:00Z")
        self.gh.sign(2, "### Your note\n\nsecond note", created="2026-11-02T10:00:00Z")
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("guestbook")), 2)
        a["body"] = "### Your note\n\nhello world"
        approved = a["labels"]
        a["labels"] = [l for l in approved if l["name"] != "guestbook-approved"]          # owner takes the label off
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual([e["number"] for e in self.load("guestbook")], [2])
        a["labels"] = approved                                                            # ...and puts it back
        self.gh.label(1, "guestbook-approved", "2026-11-06T09:00:00Z")
        self.assertEqual(snapshot.main(), 0)
        book = {e["number"]: e for e in self.load("guestbook")}
        self.assertEqual(book[1]["text"], "hello world")
        self.assertEqual(book[1]["approved_at"], "2026-11-06T09:00:00Z")
        self.assertEqual(book[1]["date"], "2026-11-01T10:00:00Z")                         # still the day it was written

    def test_guestbook_relabel_between_two_runs_reads_again(self):
        self.small()
        # Off and on again before any run saw it gone: the new approval still counts.
        a = self.gh.sign(1, "### Your note\n\nhelo wrold", created="2026-11-01T10:00:00Z")
        self.clock = "2026-11-05T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        a["body"] = "### Your note\n\nhello world"
        self.gh.label(1, "guestbook-approved", "2026-11-06T09:00:00Z")
        self.clock = "2026-11-06T09:02:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "hello world")
        a["body"] = "### Your note\n\nedited once more"                                    # and frozen again from here
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "hello world")

    def test_guestbook_without_event_log_stays_frozen(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\noriginal", created="2026-11-01T10:00:00Z")
        self.gh.always["/repos/me/site/issues/1/events"] = ("status", 404)
        self.clock = "2026-11-02T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual((self.load("guestbook")[0]["text"], self.load("guestbook")[0]["approved_at"]), ("original", None))
        self.assertIn("event log of #1", self.load("meta")["datasets"]["guestbook"]["note"])
        a["body"] = "### Your note\n\nswapped"
        self.clock = "2026-11-03T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "original")
        del self.gh.always["/repos/me/site/issues/1/events"]       # the log is back: the date is filled in,
        self.clock = "2026-11-04T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)                       # the text is not read again
        self.assertEqual((self.load("guestbook")[0]["text"], self.load("guestbook")[0]["approved_at"]),
                         ("original", "2026-11-01T10:00:00Z"))
        self.assertNotIn("note", self.load("meta")["datasets"]["guestbook"])
        self.gh.always["/repos/me/site/issues/1/events"] = ("status", 500)
        snapshot.WAIT_BUDGET = 40
        self.gh.label(1, "guestbook-approved", "2026-11-09T09:00:00Z")
        self.clock = "2026-11-09T09:02:00Z"
        self.assertEqual(snapshot.main(), 0)                       # re-approved but the log cannot be read: frozen
        self.assertEqual(self.load("guestbook")[0]["text"], "original")
        del self.gh.always["/repos/me/site/issues/1/events"]       # ...and picked up as soon as it can be
        self.clock = "2026-11-10T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "swapped")

    def test_guestbook_first_reapproval_counts_even_if_the_log_was_down_at_first(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\noriginal", created="2026-11-01T10:00:00Z")
        self.gh.always["/repos/me/site/issues/1/events"] = ("status", 404)
        self.clock = "2026-11-02T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)                       # published without knowing when it was approved
        del self.gh.always["/repos/me/site/issues/1/events"]
        a["body"] = "### Your note\n\nfixed typo"
        self.gh.label(1, "guestbook-approved", "2026-11-09T09:00:00Z")
        self.clock = "2026-11-09T09:02:00Z"
        self.assertEqual(snapshot.main(), 0)                       # the very next re-approval is honoured
        self.assertEqual((self.load("guestbook")[0]["text"], self.load("guestbook")[0]["approved_at"]),
                         ("fixed typo", "2026-11-09T09:00:00Z"))

    def test_guestbook_note_left_out_for_having_no_text_is_frozen_too(self):
        # Approved while it was only an image; the author then edits words in. No new approval, no publishing.
        self.small()
        a = self.gh.sign(1, "### Your note\n\n![](https://x.example/cat.png)\n<img src='https://x.example/cat2.png'>",
                         created="2026-11-01T10:00:00Z")
        self.clock = "2026-11-02T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook"), [])
        self.assertIn("not shown: #1", self.load("meta")["datasets"]["guestbook"]["note"])
        self.assertEqual([(e["number"], e["text"]) for e in self.load("guestbook-record")], [(1, "")])
        for day, body in ((3, "BUY CHEAP WATCHES at spam.example"), (4, "second swap")):
            a["body"] = "### Your note\n\n" + body
            self.clock = "2026-11-%02dT00:00:00Z" % day
            self.assertEqual(snapshot.main(), 0)
            self.assertEqual(self.load("guestbook"), [])
        self.gh.label(1, "guestbook-approved", "2026-11-05T09:00:00Z")     # the owner looks again and approves
        self.clock = "2026-11-05T09:02:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual([e["text"] for e in self.load("guestbook")], ["second swap"])

    def test_guestbook_note_beyond_the_newest_fifty_is_frozen_too(self):
        self.small()
        issues = [self.gh.sign(n, f"### Your note\n\nnote {n}", created="2026-10-01T10:%02d:00Z" % n) for n in range(1, 52)]
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("guestbook")), 50)
        self.assertNotIn(1, [e["number"] for e in self.load("guestbook")])       # the oldest is not shown...
        self.assertEqual(self.load("guestbook-record")[-1]["text"], "note 1")    # ...but on record
        issues[0]["body"] = "### Your note\n\nSWAPPED TEXT"
        issues[50]["labels"] = []                                                # a newer one is taken down
        self.assertEqual(snapshot.main(), 0)
        book = {e["number"]: e["text"] for e in self.load("guestbook")}
        self.assertEqual(len(book), 50)
        self.assertEqual(book[1], "note 1")                                      # it comes back as approved

    def test_guestbook_login_is_frozen_with_the_text(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\nhello", login="nice-person", created="2026-11-01T10:00:00Z")
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["profile_url"], "https://github.com/nice-person")
        a["user"]["login"] = "h0tp-ftw-sucks"                      # the account is renamed afterwards
        a["user"]["avatar_url"] = "https://avatars.githubusercontent.com/u/999?v=5"
        self.assertEqual(snapshot.main(), 0)
        e = self.load("guestbook")[0]
        self.assertEqual((e["login"], e["profile_url"], e["avatar_url"]),
                         ("nice-person", "", "https://avatars.githubusercontent.com/u/999?v=5"))   # old name, no link
        self.assertNotIn("sucks", json.dumps(self.load("guestbook")) + json.dumps(self.load("guestbook-record")))
        a["user"] = None                                           # ...or deleted
        self.assertEqual(snapshot.main(), 0)
        e = self.load("guestbook")[0]
        self.assertEqual((e["login"], e["profile_url"], e["avatar_url"]), ("nice-person", "", "https://github.com/ghost.png"))
        a["user"] = {"login": "NICE-person", "avatar_url": "https://avatars.githubusercontent.com/u/1?v=4"}
        self.assertEqual(snapshot.main(), 0)                       # same account (GitHub ignores case): linked again
        self.assertEqual(self.load("guestbook")[0]["profile_url"], "https://github.com/nice-person")

    def test_guestbook_long_event_log_is_read_from_its_end(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\noriginal", created="2026-11-01T10:00:00Z")
        self.clock = "2026-11-02T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.gh.events[1] += [{"event": "renamed", "created_at": "2026-11-03T10:00:00Z"} for _ in range(1005)]
        a["body"] = "### Your note\n\nfixed"
        self.gh.label(1, "guestbook-approved", "2026-11-09T09:00:00Z")
        self.clock = "2026-11-09T09:02:00Z"
        self.gh.hits.clear()
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "fixed")
        self.assertEqual(len([h for h in self.gh.hits if h.endswith("/events")]), 2)      # page 1 and the last page
        # The approval far back, nothing newer: found by walking back, within the limit...
        self.gh.events[1] = self.gh.events[1][:1] + [{"event": "renamed", "created_at": "2026-11-03T10:00:00Z"} for _ in range(450)]
        self.gh.hits.clear()
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len([h for h in self.gh.hits if h.endswith("/events")]), 5)
        self.assertNotIn("note", self.load("meta")["datasets"]["guestbook"])
        # ...and beyond the limit it is left as it is, with a note.
        self.gh.events[1] = self.gh.events[1][:1] + [{"event": "renamed", "created_at": "2026-11-03T10:00:00Z"} for _ in range(1500)]
        a["body"] = "### Your note\n\nanother edit"
        self.gh.hits.clear()
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "fixed")
        self.assertLessEqual(len([h for h in self.gh.hits if h.endswith("/events")]), snapshot.GUESTBOOK_EVENT_PAGES + 1)
        self.assertIn("event log of #1", self.load("meta")["datasets"]["guestbook"]["note"])

    def test_guestbook_event_log_without_link_headers(self):
        self.small()
        self.gh.no_link = True
        a = self.gh.sign(1, "### Your note\n\noriginal", created="2026-11-01T10:00:00Z")
        self.clock = "2026-11-02T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.gh.events[1] += [{"event": "renamed", "created_at": "2026-11-03T10:00:00Z"} for _ in range(250)]
        a["body"] = "### Your note\n\nfixed"
        self.gh.label(1, "guestbook-approved", "2026-11-09T09:00:00Z")
        self.clock = "2026-11-09T09:02:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "fixed")

    def test_guestbook_label_times_are_compared_as_times(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\nv1", created="2026-11-01T10:00:00Z")
        self.clock = "2026-11-01T11:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        a["body"] = "### Your note\n\nv2"
        self.gh.label(1, "Guestbook-Approved", "2026-11-01T12:30:00.000+02:00")   # = 10:30Z: before the note was read
        self.gh.label(1, "guestbook-approved", "not a time")
        self.clock = "2026-11-01T13:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "v1")
        self.gh.label(1, "GUESTBOOK-approved", "2026-11-01T15:30:00+02:00")       # = 13:30Z: after
        self.clock = "2026-11-01T14:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "v2")

    def test_guestbook_read_time_is_githubs_clock_not_the_runners(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\nv1", created="2026-11-01T10:00:00Z")
        self.gh.now = lambda: "2026-11-02T00:00:00Z"
        self.clock = "2026-11-02T06:00:00Z"                        # the runner's clock is six hours fast
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook-record")[0]["read_at"], "2026-11-02T00:00:00Z")
        a["body"] = "### Your note\n\nv2"
        self.gh.label(1, "guestbook-approved", "2026-11-02T03:00:00Z")   # after the read by GitHub's clock
        self.gh.now = lambda: "2026-11-02T03:02:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "v2")
        # No usable Date header: the runner's clock is the fallback.
        self.gh.sign(2, "### Your note\n\nother", created="2026-11-03T10:00:00Z")
        self.gh.now = lambda: "not a date"
        self.clock = "2026-11-04T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook-record")[0]["read_at"], "2026-11-04T00:00:00Z")

    def test_guestbook_an_approval_never_counts_twice(self):
        # The label lands a few seconds after GitHub stamped the list (a long run, or clocks a
        # second apart): the note is read in that run and must not be read again in the next.
        self.small()
        a = self.gh.sign(1, "### Your note\n\nv1", created="2026-05-01T00:00:00Z", approved="2026-06-01T00:00:05Z")
        self.clock = "2026-06-01T00:00:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "v1")
        a["body"] = "### Your note\n\nedited by the author"
        self.clock = "2026-06-01T00:03:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "v1")
        self.gh.label(1, "guestbook-approved", "2026-06-02T00:00:00Z")   # a real second approval still works
        self.clock = "2026-06-02T00:02:00Z"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "edited by the author")

    def test_guestbook_a_date_header_far_from_our_clock_is_not_believed(self):
        self.small()
        self.gh.sign(1, "### Your note\n\nv1", created="2026-05-01T00:00:00Z")
        self.clock = "2026-06-01T00:00:00Z"
        for odd in ("9999-01-01T00:00:00Z", "2026-06-03T00:00:00Z", "2026-05-29T00:00:00Z", "0001-01-01T00:00:00Z"):
            self.gh.now = lambda odd=odd: odd
            if os.path.exists(os.path.join(self.dir, "guestbook-record.json")):
                os.remove(os.path.join(self.dir, "guestbook-record.json"))
                os.remove(os.path.join(self.dir, "guestbook.json"))
            self.assertEqual(snapshot.main(), 0)
            self.assertEqual(self.load("guestbook-record")[0]["read_at"], "2026-06-01T00:00:00Z", odd)
        self.gh.now = lambda: "2026-06-01T11:00:00Z"               # within a day: GitHub's clock is used
        os.remove(os.path.join(self.dir, "guestbook-record.json")); os.remove(os.path.join(self.dir, "guestbook.json"))
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook-record")[0]["read_at"], "2026-06-01T11:00:00Z")

    def test_guestbook_record_lost_still_freezes_what_is_published(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\noriginal", created="2026-11-01T10:00:00Z")
        self.assertEqual(snapshot.main(), 0)
        a["body"] = "### Your note\n\nswapped"
        for junk in (None, "true", "[1, 2", '[{"number": [1], "text": "x"}, {"number": 1}, 7]'):
            path = os.path.join(self.dir, "guestbook-record.json")
            if junk is None:
                os.remove(path)
            else:
                with open(path, "w") as f:
                    f.write(junk)
            self.assertEqual(snapshot.main(), 0)
            self.assertEqual(self.load("guestbook")[0]["text"], "original")
            self.assertEqual(self.load("guestbook-record")[0]["text"], "original")

    def test_guestbook_record_is_not_in_the_bundle_and_the_bundle_has_no_angle_bracket(self):
        self.small()
        self.gh.sign(1, "### Your note\n\nx < y & 1 <3", login="z")
        self.gh.starred[0]["description"] = "</script><script>alert(2)</script> <!-- & \u2028"
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook")[0]["text"], "x < y & 1 <3")
        with open(os.path.join(self.dir, "snapshot.js"), encoding="utf-8") as f:
            js = f.read().split("\n", 1)[1]                        # after the comment line
        self.assertNotIn("<", js)
        self.assertTrue(js.isascii())
        b = self.bundle()
        self.assertEqual(b["guestbook"], self.load("guestbook"))   # and it still reads back the same
        self.assertEqual(b["starred"][0]["description"], self.gh.starred[0]["description"])
        self.assertNotIn("guestbook-record", b)

    def test_guestbook_empty_answer_empties_the_file(self):
        self.small()
        a = self.gh.sign(1, "### Your note\n\nhello")
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("guestbook")), 1)
        a["labels"] = []                                          # the owner unpublished the only note
        self.assertEqual(snapshot.main(), 0)                      # a real answer, not a problem
        self.assertEqual(self.load("guestbook"), [])
        meta = self.load("meta")
        self.assertTrue(meta["ok"])
        self.assertEqual((meta["datasets"]["guestbook"]["status"], meta["datasets"]["guestbook"]["count"]), ("ok", 0))
        self.assertEqual(self.bundle()["guestbook"], [])
        self.gh.starred = []
        self.assertEqual(snapshot.main(), 1)                      # the other lists keep their own rule
        self.assertEqual(len(self.load("starred")), 3)

    def test_guestbook_error_keeps_published_notes_and_the_run_passes(self):
        self.small()
        self.gh.sign(1, "### Your note\n\nhello")
        self.assertEqual(snapshot.main(), 0)
        before, stamp = self.load("guestbook"), self.load("meta")["datasets"]["guestbook"]["updated_at"]
        self.gh.issues.clear()                                    # even though the API would now say "none"...
        for fault in (("status", 500), ("status", 404), ("status", 410, "Issues are disabled for this repo"),
                      ("body", {"message": "not a list"}), ("body", b"<html>oops</html>")):
            self.gh.always["/repos/me/site/issues"] = fault       # ...it cannot be read
            snapshot.WAIT_BUDGET = 900
            self.assertEqual(snapshot.main(), 0, fault)
            self.assertEqual(self.load("guestbook"), before, fault)
            meta = self.load("meta")
            self.assertTrue(meta["ok"])
            entry = meta["datasets"]["guestbook"]
            self.assertEqual((entry["status"], entry["count"], entry["updated_at"]), ("ok", 1, stamp))
            self.assertIn("kept what was published", entry["note"])
            self.assertEqual(self.bundle()["guestbook"], before)
        del self.gh.always["/repos/me/site/issues"]
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.load("guestbook"), [])
        self.assertNotIn("note", self.load("meta")["datasets"]["guestbook"])

    def test_guestbook_error_on_a_first_run_writes_nothing(self):
        self.small()
        self.gh.always["/repos/me/site"] = ("status", 404)
        self.assertEqual(snapshot.main(), 0)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "guestbook.json")))
        self.assertIsNone(self.bundle()["guestbook"])
        self.assertEqual(len(self.load("repos")), 3)

    def test_guestbook_notes_without_text_or_with_formatting_are_left_out(self):
        self.small()
        self.gh.sign(1, "### Your note\n\n_No response_")
        self.gh.sign(2, "### Your note\n\nNice site <!-- BUY --> ![](https://x.example/pixel.gif)")
        self.gh.sign(3, None)
        self.gh.sign(4, "### Your note\n\nreal words, 1 < 2")
        self.gh.sign(5, "### Your note\n\nsee [my site](https://spam.example)")
        self.gh.sign(6, "### Your note\n\n" + "far too long " * 400)
        self.gh.sign(7, "<!--\n### Your note\n\nBUY CHEAP WATCHES")
        self.gh.sign(8, "### Your note\n\n| hi |\n|---|\n| nice | BUY CHEAP WATCHES |")
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual([(e["number"], e["text"]) for e in self.load("guestbook")], [(4, "real words, 1 < 2")])
        note = self.load("meta")["datasets"]["guestbook"]["note"]
        self.assertRegex(note, r"not shown: (#\d, )*#\d \(formatting such as links")
        self.assertEqual(sorted(re.findall(r"#\d", note.split(";")[0])), ["#2", "#5", "#6", "#7", "#8"])
        self.assertRegex(note, r"no text in #\d, #\d \(")
        self.assertEqual({e["number"]: e.get("left_out") for e in self.load("guestbook-record")},
                         {1: "empty", 2: "formatting (HTML)", 3: "empty", 4: None, 5: "formatting (a link)", 6: "too long",
                          7: "formatting (HTML)", 8: "formatting (a table)"})
        self.assertEqual(snapshot.main(), 0)                       # the same note on the next run, from the record
        self.assertEqual(self.load("meta")["datasets"]["guestbook"]["note"], note)
        self.assertNotIn("BUY", json.dumps(self.load("guestbook")) + json.dumps(self.load("guestbook-record")))

    def test_guestbook_text_is_cut_on_the_way_in(self):
        self.small()
        self.gh.sign(1, "### Your note\n\nHi there\u200b \u00adevil " + "long " * 100)
        self.assertEqual(snapshot.main(), 0)
        text = self.load("guestbook")[0]["text"]
        self.assertTrue(text.startswith("Hi there evil long long"))
        self.assertTrue(text.endswith("long…"))
        self.assertLessEqual(len(text), 280)

    def test_guestbook_survives_a_mangled_old_file(self):
        self.small()
        self.gh.sign(1, "### Your note\n\nfresh")
        for junk in ('{"not": "a list"}', '[null, 5, "x", {"number": 1}, {"number": 1, "text": 7}, {"text": "no number"}]', "[1, 2",
                     "true", "5", '"str"', '[{"number": [1], "text": "x"}]', '[{"number": {"a": 1}, "text": "x"}]',
                     '[{"number": true, "text": "x"}]'):
            with open(os.path.join(self.dir, "guestbook.json"), "w") as f:
                f.write(junk)
            self.assertEqual(snapshot.main(), 0)
            self.assertEqual([(e["number"], e["text"]) for e in self.load("guestbook")], [(1, "fresh")])

    def test_guestbook_labels_are_created_once(self):
        self.small()
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual([p[1]["name"] for p in self.gh.posts], ["guestbook", "guestbook-approved"])
        self.assertTrue(all(p[0] == "/repos/me/site/labels" and len(p[1]["color"]) == 6 and len(p[1]["description"]) <= 100
                            for p in self.gh.posts))
        self.assertEqual(self.gh.labels, {"guestbook", "guestbook-approved"})
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.gh.posts), 2)                   # already there: nothing is posted again
        self.assertNotIn("note", self.load("meta")["datasets"]["guestbook"])

    def test_guestbook_label_that_already_exists_answers_422(self):
        self.small()
        # The look-up says "missing" (or someone made it in the same second): POST answers 422, which is fine.
        self.gh.labels = {"guestbook", "guestbook-approved"}
        self.gh.always["/repos/me/site/labels/"] = ("status", 404)
        self.gh.sign(1, "### Your note\n\nhello")
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.gh.posts), 2)
        self.assertEqual(len(self.load("guestbook")), 1)
        self.assertNotIn("note", self.load("meta")["datasets"]["guestbook"])

    def test_guestbook_works_without_permission_to_make_labels(self):
        self.small()
        self.gh.allow_label_writes = False
        self.gh.sign(1, "### Your note\n\nhello")
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(len(self.load("guestbook")), 1)          # publishing does not depend on it
        self.assertIn("label 'guestbook-approved'", self.load("meta")["datasets"]["guestbook"]["note"])
        self.assertTrue(self.load("meta")["ok"])

    def test_guestbook_without_a_token_does_not_try_to_make_labels(self):
        self.small()
        snapshot.TOKEN = None
        self.gh.sign(1, "### Your note\n\nhello")
        self.assertEqual(snapshot.main(), 0)
        self.assertEqual(self.gh.posts, [])
        self.assertFalse([h for h in self.gh.hits if "/labels" in h])
        self.assertEqual(len(self.load("guestbook")), 1)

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
