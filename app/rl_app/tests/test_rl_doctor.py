"""Grouped suite: the `doctor` preflight action for media_retrolog.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from types import MappingProxyType
from typing import Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_interpreter  # noqa: E402 - on sys.path once the fixtures are imported
import rl_token  # noqa: E402 - same bootstrap
import rl_tools  # noqa: E402 - same bootstrap


class TestDoctor(fx.FolderCase):
    """Preflight checks for environment, token, tools, and optional project."""

    def answer(self, action: str, payload: object) -> dict[str, Any]:
        """Run *action* through the dispatcher."""
        return fx.envelope_of(action, payload)

    def new_project(self, lists: str | None = None) -> Path:
        """Create a fresh project in a unique subfolder."""
        folder = self.root / f"proj-{len(list(self.root.iterdir()))}"
        body: dict[str, object] = {"folder": str(folder)}
        if lists is not None:
            body["lists"] = lists
        reply = self.answer("new-project", body)
        self.assertEqual(reply["exit"], 0, reply["report"])
        return folder

    def test_doctor_without_project_checks_env_token_and_tools(self) -> None:
        fake_probe = rl_interpreter.Probe(
            python="3.12.4", modules=MappingProxyType({"docx": True, "lxml": True})
        )
        fake_token = rl_token.TokenStatus(present=True, mode_ok=True, reason=None)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=fake_token),
        ):
            reply = self.answer("doctor", {})
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertTrue(reply["result"]["ok"])
        by_id = {c["id"]: c for c in reply["result"]["checks"]}
        self.assertEqual(by_id["python"]["status"], "ok")
        self.assertEqual(by_id["token"]["status"], "ok")
        self.assertEqual(by_id["tools"]["status"], "ok")
        self.assertNotIn("project", by_id)

    def test_doctor_warns_when_token_missing_and_fails_on_bad_mode(self) -> None:
        fake_probe = rl_interpreter.Probe(
            python="3.12.4", modules=MappingProxyType({"docx": True, "lxml": True})
        )
        missing = rl_token.TokenStatus(present=False, mode_ok=False, reason=None)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=missing),
        ):
            reply = self.answer("doctor", {})
        self.assertEqual(reply["exit"], 0)
        self.assertTrue(reply["result"]["ok"])
        by_id = {c["id"]: c for c in reply["result"]["checks"]}
        self.assertEqual(by_id["token"]["status"], "warn")

        bad_mode = rl_token.TokenStatus(
            present=True, mode_ok=False, reason="mode 0644 is too open"
        )
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=bad_mode),
        ):
            reply2 = self.answer("doctor", {})
        self.assertEqual(reply2["exit"], 0)
        self.assertFalse(reply2["result"]["ok"])
        by_id2 = {c["id"]: c for c in reply2["result"]["checks"]}
        self.assertEqual(by_id2["token"]["status"], "fail")
        self.assertIn("0644", by_id2["token"]["detail"])

        unreadable = rl_token.TokenStatus(
            present=False, mode_ok=False, reason="cannot inspect"
        )
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=unreadable),
        ):
            reply3 = self.answer("doctor", {})
        self.assertEqual(reply3["exit"], 0)
        self.assertFalse(reply3["result"]["ok"])

    def test_doctor_fails_when_python_modules_or_tools_missing(self) -> None:
        bad_probe = rl_interpreter.Probe(
            python="3.12.4", modules=MappingProxyType({"docx": False, "lxml": True})
        )
        ok_token = rl_token.TokenStatus(present=True, mode_ok=True, reason=None)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=bad_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
            mock.patch.object(rl_tools, "tool_script", return_value=None),
        ):
            reply = self.answer("doctor", {})
        self.assertEqual(reply["exit"], 0)
        self.assertFalse(reply["result"]["ok"])
        by_id = {c["id"]: c for c in reply["result"]["checks"]}
        self.assertEqual(by_id["python"]["status"], "fail")
        self.assertIn("docx", by_id["python"]["detail"])
        self.assertEqual(by_id["tools"]["status"], "fail")

    def test_doctor_with_valid_project_checks_lists_and_tomls(self) -> None:
        lists = self.root / "my-lists"
        lists.mkdir()
        folder = self.new_project(lists=str(lists))
        fake_probe = rl_interpreter.Probe(
            python="3.12.4", modules=MappingProxyType({"docx": True, "lxml": True})
        )
        ok_token = rl_token.TokenStatus(present=True, mode_ok=True, reason=None)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            reply = self.answer("doctor", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 0, reply["report"])
        by_id = {c["id"]: c for c in reply["result"]["checks"]}
        self.assertEqual(by_id["project"]["status"], "ok")
        self.assertEqual(by_id["lists"]["status"], "ok")
        self.assertEqual(by_id["rules.toml"]["status"], "ok")
        self.assertEqual(by_id["export.toml"]["status"], "ok")

    def test_doctor_reports_missing_lists_and_broken_toml_and_bad_project(self) -> None:
        folder = self.new_project()
        (folder / "rules.toml").write_text(
            "schema = 9\n", encoding="utf-8", newline="\n"
        )
        (folder / "export.toml").unlink()
        fake_probe = rl_interpreter.Probe(
            python="3.12.4", modules=MappingProxyType({"docx": True, "lxml": True})
        )
        ok_token = rl_token.TokenStatus(present=True, mode_ok=True, reason=None)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            reply = self.answer("doctor", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 0)
        self.assertFalse(reply["result"]["ok"])
        by_id = {c["id"]: c for c in reply["result"]["checks"]}
        self.assertEqual(by_id["lists"]["status"], "warn")
        self.assertEqual(by_id["rules.toml"]["status"], "fail")
        self.assertEqual(by_id["export.toml"]["status"], "warn")

        # Missing lists folder on disk
        folder2 = self.new_project(lists=str(self.root / "gone-lists"))
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            reply2 = self.answer("doctor", {"folder": str(folder2)})
        self.assertEqual(reply2["exit"], 0)
        self.assertFalse(reply2["result"]["ok"])
        by_id2 = {c["id"]: c for c in reply2["result"]["checks"]}
        self.assertEqual(by_id2["lists"]["status"], "fail")

        # Non-existent project folder
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            reply3 = self.answer("doctor", {"folder": str(self.root / "no-such")})
        self.assertEqual(reply3["exit"], 0)
        self.assertFalse(reply3["result"]["ok"])
        by_id3 = {c["id"]: c for c in reply3["result"]["checks"]}
        self.assertEqual(by_id3["project"]["status"], "fail")

    def test_doctor_refuses_unknown_fields_or_relative_folder(self) -> None:
        self.assertEqual(self.answer("doctor", {"extra": 1})["exit"], 2)
        self.assertEqual(self.answer("doctor", {"folder": "relative"})["exit"], 2)
        self.assertEqual(self.answer("doctor", {"folder": None})["exit"], 0)

    def test_doctor_token_symlink_and_action_buttons(self) -> None:
        fake_probe = rl_interpreter.Probe(
            python="3.12.4", modules=MappingProxyType({"docx": True, "lxml": True})
        )
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_is_symlink", return_value=True),
        ):
            reply = self.answer("doctor", {})
        self.assertFalse(reply["result"]["ok"])
        tok = {c["id"]: c for c in reply["result"]["checks"]}["token"]
        self.assertEqual(tok["status"], "fail")
        self.assertIn("symbolic link", tok["detail"])
        self.assertEqual(tok["action"]["id"], "open-secret-sheet")

    def test_doctor_checks_stage_room_handovers_and_export_accounts(self) -> None:
        import json

        folder = self.new_project()
        (folder / "handovers.json").write_bytes(b"{bad")
        data = json.loads((folder / "project.json").read_text("utf-8"))
        data["export"] = {
            "letterboxd": {},
            "goodreads": {"account": str(self.root / "gone.csv")},
        }
        self.write_json(folder / "project.json", data)
        fake_probe = rl_interpreter.Probe(
            python="3.12.4", modules=MappingProxyType({"docx": True, "lxml": True})
        )
        ok_token = rl_token.TokenStatus(present=True, mode_ok=True, reason=None)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            reply = self.answer("doctor", {"folder": str(folder)})
        by_id = {c["id"]: c for c in reply["result"]["checks"]}
        self.assertEqual(by_id["stage-room"]["status"], "ok")
        self.assertEqual(by_id["handovers.json"]["status"], "fail")
        self.assertEqual(
            by_id["handovers.json"]["action"]["id"], "move-handovers-aside"
        )
        self.assertEqual(by_id["export.letterboxd.account"]["status"], "warn")
        self.assertEqual(by_id["export.goodreads.account"]["status"], "fail")
        self.assertEqual(
            by_id["export.goodreads.account"]["action"]["id"], "open-export"
        )

        # Valid handovers log and existing account path report OK.
        (folder / "handovers.json").write_bytes(b"[]")
        present = self.root / "gr.csv"
        present.write_bytes(b"Title\n")
        data["export"]["goodreads"]["account"] = str(present)
        self.write_json(folder / "project.json", data)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            ok_reply = self.answer("doctor", {"folder": str(folder)})
        ok_by_id = {c["id"]: c for c in ok_reply["result"]["checks"]}
        self.assertEqual(ok_by_id["handovers.json"]["status"], "ok")
        self.assertEqual(ok_by_id["export.goodreads.account"]["status"], "ok")

        # Goodreads requires a file (CSV), whereas Letterboxd accepts a folder too.
        gr_dir = self.root / "gr-dir"
        gr_dir.mkdir()
        lb_dir = self.root / "lb-dir"
        lb_dir.mkdir()
        data["export"] = {
            "goodreads": {"account": str(gr_dir)},
            "letterboxd": {"account": str(lb_dir)},
        }
        self.write_json(folder / "project.json", data)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            acct_reply = self.answer("doctor", {"folder": str(folder)})
        acct_by_id = {c["id"]: c for c in acct_reply["result"]["checks"]}
        self.assertEqual(acct_by_id["export.goodreads.account"]["status"], "fail")
        self.assertEqual(acct_by_id["export.letterboxd.account"]["status"], "ok")

        # Oversized project.json yields clear-stale-ticks action.
        import rl_bounds

        big_data = {
            "schema": 1,
            "ticks": {"pad": "x" * (rl_bounds.PROJECT_BUDGET + 200)},
        }
        self.write_json(folder / "project.json", big_data)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            big_reply = self.answer("doctor", {"folder": str(folder)})
        big_proj = {c["id"]: c for c in big_reply["result"]["checks"]}["project"]
        self.assertEqual(big_proj["status"], "fail")
        self.assertEqual(big_proj["action"]["id"], "clear-stale-ticks")

        # Corrupt (non-size) project.json offers reveal action.
        (folder / "project.json").write_bytes(b"{corrupt")
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
        ):
            bad_reply = self.answer("doctor", {"folder": str(folder)})
        bad_proj = {c["id"]: c for c in bad_reply["result"]["checks"]}["project"]
        self.assertEqual(bad_proj["action"]["id"], "reveal")

        # Stage-room failure reports clear-stale-ticks action.
        import rl_errors
        import rl_stages

        self.write_json(folder / "project.json", data)
        with (
            mock.patch.object(rl_interpreter, "probe", return_value=fake_probe),
            mock.patch.object(rl_token, "token_status", return_value=ok_token),
            mock.patch.object(
                rl_stages,
                "check_stage_room",
                side_effect=rl_errors.RequestError("no room left"),
            ),
        ):
            room_reply = self.answer("doctor", {"folder": str(folder)})
        room = {c["id"]: c for c in room_reply["result"]["checks"]}["stage-room"]
        self.assertEqual(room["status"], "fail")
        self.assertEqual(room["action"]["id"], "clear-stale-ticks")


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
