"""Grouped suite: reading and saving structured rules.toml and export.toml configs.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_config  # noqa: E402 - on sys.path once the fixtures are imported
import rl_toml  # noqa: E402 - same bootstrap


class ConfigCase(fx.FolderCase):
    """A temporary project with example rules.toml and export.toml."""

    def setUp(self) -> None:
        """Create a fresh project folder outside any git work tree."""
        super().setUp()
        self.folder = self.root / "proj"
        reply = fx.envelope_of("new-project", {"folder": str(self.folder)})
        self.assertEqual(reply["exit"], 0, reply["report"])

    def answer(self, action: str, payload: object) -> dict[str, Any]:
        """Run *action* through the dispatcher."""
        return fx.envelope_of(action, payload)

    def read_config(self, name: str) -> dict[str, Any]:
        """Run `read-config` for *name* in this project."""
        return self.answer("read-config", {"folder": str(self.folder), "name": name})

    def save_config(self, name: str, config: object) -> dict[str, Any]:
        """Run `save-config` for *name* with *config* in this project."""
        return self.answer(
            "save-config",
            {"folder": str(self.folder), "name": name, "config": config},
        )


class TestReadConfig(ConfigCase):
    """Reading rules.toml and export.toml into JSON-safe structured dicts."""

    def test_reads_example_rules_with_iso_dates(self) -> None:
        reply = self.read_config("rules")
        self.assertEqual(reply["exit"], 0, reply["report"])
        result = reply["result"]
        self.assertTrue(result["exists"])
        self.assertTrue(result["valid"])
        self.assertIsNone(result["error"])
        cfg = result["config"]
        self.assertEqual(cfg["schema"], 1)
        self.assertEqual(cfg["media"]["book"], ["*book*"])
        self.assertEqual(cfg["terms"][0]["date"], "2022-01-31")
        self.assertEqual(cfg["overrides"][0]["action"], "rating")

    def test_reads_example_export_with_iso_dates(self) -> None:
        reply = self.read_config("export")
        self.assertEqual(reply["exit"], 0, reply["report"])
        result = reply["result"]
        self.assertTrue(result["exists"])
        self.assertTrue(result["valid"])
        cfg = result["config"]
        self.assertEqual(cfg["schema"], 1)
        self.assertTrue(cfg["letterboxd"]["watched_date"])
        self.assertEqual(cfg["goodreads"]["undated_date_added"], "1900-01-01")
        self.assertEqual(cfg["letterboxd"]["omit"][0]["year"], 1960)

    def test_missing_config_returns_exists_false(self) -> None:
        (self.folder / "export.toml").unlink()
        reply = self.read_config("export")
        self.assertEqual(reply["exit"], 0)
        self.assertEqual(
            reply["result"],
            {
                "exists": False,
                "valid": False,
                "error": None,
                "config": None,
                "has_comments": False,
            },
        )

    def test_invalid_toml_syntax_returns_valid_false_with_error(self) -> None:
        (self.folder / "rules.toml").write_text(
            "schema = [", encoding="utf-8", newline="\n"
        )
        reply = self.read_config("rules")
        self.assertEqual(reply["exit"], 0)
        self.assertTrue(reply["result"]["exists"])
        self.assertFalse(reply["result"]["valid"])
        self.assertIsInstance(reply["result"]["error"], str)
        self.assertIsNone(reply["result"]["config"])

    def test_schema_invalid_toml_returns_parsed_config_and_loader_error(self) -> None:
        (self.folder / "export.toml").write_text(
            "schema = 9\n", encoding="utf-8", newline="\n"
        )
        reply = self.read_config("export")
        self.assertEqual(reply["exit"], 0)
        self.assertTrue(reply["result"]["exists"])
        self.assertFalse(reply["result"]["valid"])
        self.assertIsInstance(reply["result"]["error"], str)
        self.assertEqual(reply["result"]["config"], {"schema": 9})

    def test_refuses_unknown_config_name_and_bad_fields(self) -> None:
        for body in (
            {"folder": str(self.folder), "name": "other"},
            {"folder": str(self.folder), "name": "rules", "extra": 1},
        ):
            with self.subTest(body=body):
                self.assertEqual(self.answer("read-config", body)["exit"], 2)
        overrides = self.read_config("overrides")
        self.assertEqual(overrides["exit"], 0)
        self.assertFalse(overrides["result"]["exists"])

    def test_refuses_symlink_outside_project_and_non_utf8_and_oversize(self) -> None:
        outside = self.root / "outside.toml"
        outside.write_text("schema = 1\n", encoding="utf-8", newline="\n")
        target = self.folder / "rules.toml"
        target.unlink()
        target.symlink_to(outside)
        self.assertEqual(self.read_config("rules")["exit"], 2)
        target.unlink()
        target.write_bytes(b"\xff\xfe")
        self.assertEqual(self.read_config("rules")["exit"], 2)
        target.write_text("schema = 1\n", encoding="utf-8", newline="\n")
        with mock.patch.object(rl_toml, "MAX_TOML_BYTES", 4):
            self.assertEqual(self.read_config("rules")["exit"], 2)

    def test_read_config_reports_has_comments_for_valid_and_invalid_toml(self) -> None:
        # Example rules.toml starts with explanatory # comments.
        with_comments = self.read_config("rules")
        self.assertTrue(with_comments["result"]["has_comments"])
        # Comment-free TOML with '#' inside quoted strings reports False.
        (self.folder / "export.toml").write_text(
            'schema = 1\n[letterboxd]\nreview_note = "# not a comment"\n',
            encoding="utf-8",
            newline="\n",
        )
        no_comments = self.read_config("export")
        self.assertFalse(no_comments["result"]["has_comments"])
        # Invalid syntax that contains a comment still reports has_comments True.
        (self.folder / "rules.toml").write_text(
            "# header comment\nschema = [\n", encoding="utf-8", newline="\n"
        )
        bad_syntax = self.read_config("rules")
        self.assertTrue(bad_syntax["result"]["has_comments"])
        self.assertIsNone(bad_syntax["result"]["config"])

    def test_has_toml_comments_handles_all_string_forms(self) -> None:
        no_comment_cases = (
            'a = "#hash"\n',
            'a = "escaped \\" #hash"\n',
            "a = '#literal hash'\n",
            'a = """multi\n#hash\n\\"#still"""\n',
            'a = """trailing quotes""""\n',
            "a = '''multi\n#literal\n'''\n",
            "a = '''trailing''''\n",
            'a = "unterminated',
            'a = "unterminated\n',
            "a = 'unterminated",
            "a = 'unterminated\n",
            'a = """unterminated',
            "a = '''unterminated",
        )
        for text in no_comment_cases:
            with self.subTest(text=text):
                self.assertFalse(rl_config.has_toml_comments(text))
        comment_cases = (
            "# top comment\nschema = 1\n",
            'a = "#not" # real comment\n',
            "a = '#not' # real comment\n",
            'a = """#not""" # real comment\n',
            "a = '''#not''' # real comment\n",
            'a = "unterminated\n# real comment\n',
            'a = "unterminated\r# real comment\r',
            'a = "escaped_nl\\\n# real comment\n',
            "a = 'unterminated\n# real comment\n",
            "a = 'unterminated\r# real comment\r",
        )
        for text in comment_cases:
            with self.subTest(text=text):
                self.assertTrue(rl_config.has_toml_comments(text))


class TestSaveConfig(ConfigCase):
    """Rendering, validating, and atomically writing rules.toml and export.toml."""

    def test_round_trips_rules_and_updates_input_digest(self) -> None:
        before = self.read_config("rules")["result"]["config"]
        before["media"]["film"] = ["*movie*", "*film*", "*cinema*"]
        before["ratings"]["color_tolerance"] = 35
        saved = self.save_config("rules", before)
        self.assertEqual(saved["exit"], 0, saved["report"])
        self.assertTrue(saved["result"]["ok"])
        self.assertIsInstance(saved["result"]["inputs"]["rules.toml"], str)
        after = self.read_config("rules")["result"]["config"]
        self.assertEqual(after, before)

    def test_round_trips_export_and_handles_optional_sections(self) -> None:
        before = self.read_config("export")["result"]["config"]
        before["letterboxd"]["tags"] = ["retrolog", "retrolog-films"]
        saved = self.save_config("export", before)
        self.assertEqual(saved["exit"], 0, saved["report"])
        after = self.read_config("export")["result"]["config"]
        self.assertEqual(after, before)
        # Drop optional letterboxd/goodreads fields and confirm minimal export saves.
        minimal = {
            "schema": 1,
            "letterboxd": {
                "watched_date": False,
                "tags": ["retrolog"],
                "review_note": "",
                "review_note_rows": "all",
                "ratings": {"a": 2.0},
            },
        }
        saved_min = self.save_config("export", minimal)
        self.assertEqual(saved_min["exit"], 0, saved_min["report"])
        self.assertEqual(self.read_config("export")["result"]["config"], minimal)

    def test_refuses_invalid_config_without_touching_disk(self) -> None:
        path = self.folder / "export.toml"
        original = path.read_bytes()
        bad = self.read_config("export")["result"]["config"]
        bad["letterboxd"]["tags"] = ["bad-prefix"]
        reply = self.save_config("export", bad)
        self.assertEqual(reply["exit"], 2)
        self.assertIn("retrolog", reply["report"])
        self.assertEqual(path.read_bytes(), original)

    def test_refuses_non_object_config_and_bad_date_string(self) -> None:
        self.assertEqual(self.save_config("rules", [1, 2])["exit"], 2)
        bad_rules = self.read_config("rules")["result"]["config"]
        bad_rules["terms"][0]["date"] = "not-a-date"
        self.assertEqual(self.save_config("rules", bad_rules)["exit"], 2)
        bad_export = self.read_config("export")["result"]["config"]
        bad_export["goodreads"]["undated_date_added"] = "1900/01/01"
        self.assertEqual(self.save_config("export", bad_export)["exit"], 2)
        bad_export["goodreads"]["undated_date_added"] = "2022-02-31"
        self.assertEqual(self.save_config("export", bad_export)["exit"], 2)

    def test_refuses_unsupported_toml_value_and_symlink_target(self) -> None:
        self.assertEqual(
            self.save_config("rules", {"schema": 1, "bad": None})["exit"], 2
        )
        outside = self.root / "outside-save.toml"
        outside.write_text("schema = 1\n", encoding="utf-8", newline="\n")
        target = self.folder / "rules.toml"
        target.unlink()
        target.symlink_to(outside)
        valid = {"schema": 1}
        self.assertEqual(self.save_config("rules", valid)["exit"], 2)

    def test_render_helpers_handle_special_keys_and_arrays_of_tables(self) -> None:
        rules_cfg = {
            "schema": 1,
            "media": {"book": ["*book*"], "film": ["*film*"]},
            "ratings": {
                "letters": {"a": "1"},
                "split_separator": "/",
                "colors": {"33A02C": "1"},
                "color_tolerance": 40,
                "legend_order": ["1"],
            },
            "shapes": {"Wingdings/F06C": ["1"]},
            "lines": {
                "headings": ["^list of "],
                "sections": ["work"],
                "progress": r"^(?P<title>.*?\S)?\s*-\s*\d+/\d+$",
            },
            "dates": {
                "two_year_folder": r"^(\d{2})-(\d{2})$",
                "one_year_folder": r"^(\d{2})$",
                "century": 2000,
                "earlier_words": ["fall"],
                "later_words": ["spring"],
                "explicit_year": [r"\((\d{2})\)"],
                "seasons": {"winter": 1},
            },
            "overrides": [
                {
                    "file": "23/books.txt",
                    "line": 1,
                    "expect": 'Quote "here" \\ slash',
                    "action": "skip",
                }
            ],
        }
        saved = self.save_config("rules", rules_cfg)
        self.assertEqual(saved["exit"], 0, saved["report"])
        self.assertEqual(self.read_config("rules")["result"]["config"], rules_cfg)

    def test_render_rejects_bad_types(self) -> None:
        self.assertEqual(
            rl_config.render_toml({"items": [{"a": 1}]}, date_paths=frozenset()),
            "[[items]]\na = 1\n",
        )
        # TOML 1.0 requires DEL (\x7f) to be escaped in basic strings and quoted keys.
        rendered_del = rl_config.render_toml(
            {"k\x7f": "val\x7f"}, date_paths=frozenset()
        )
        self.assertNotIn("\x7f", rendered_del)
        self.assertIn("\\u007f", rendered_del)
        for bad in (float("nan"), float("inf"), object(), {"a": [object()]}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                rl_config.render_toml({"schema": bad}, date_paths=frozenset())


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
