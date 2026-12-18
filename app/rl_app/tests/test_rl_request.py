"""Grouped suite: reading one request file into a typed `Request`, per action.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

from hypothesis import HealthCheck, example, given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_request  # noqa: E402 - on sys.path once the fixtures are imported
import rl_toml  # noqa: E402 - same bootstrap

# Derandomized so the in-suite run is reproducible; no deadline, because a
# per-example wall clock measures machine load rather than correctness.
settings.register_profile(
    "rl_app_request_properties",
    derandomize=True,
    deadline=None,
    suppress_health_check=[HealthCheck.too_slow],
)
settings.load_profile("rl_app_request_properties")

#: An absolute folder for requests that only name one; never touched.
_FOLDER = str(Path(fx.TOOL.anchor) / "projects" / "example")

#: A minimal well-formed project object.
_PROJECT = {"schema": 1, "lists": "lists"}


class TestEachAction(unittest.TestCase):
    """Every core action reads its own fields, and only those."""

    def test_new_project_reads_its_folder_and_an_optional_lists(self) -> None:
        bare = fx.parse("new-project", {"folder": _FOLDER})
        self.assertEqual((bare.folder, bare.lists), (Path(_FOLDER), None))
        listed = fx.parse("new-project", {"folder": _FOLDER, "lists": "lists"})
        self.assertEqual(listed.lists, "lists")

    def test_open_project_reads_its_folder(self) -> None:
        self.assertEqual(
            fx.parse("open-project", {"folder": _FOLDER}).folder, Path(_FOLDER)
        )

    def test_save_project_reads_the_project(self) -> None:
        request = fx.parse("save-project", {"folder": _FOLDER, "project": _PROJECT})
        assert request.project is not None
        self.assertEqual(request.project.lists, "lists")
        self.assertEqual(request.project.folder, Path(_FOLDER))

    def test_validate_toml_reads_name_and_text(self) -> None:
        request = fx.parse("validate-toml", {"name": "export", "text": "x"})
        self.assertEqual((request.name, request.text), ("export", "x"))

    def test_token_status_and_probe_read_nothing(self) -> None:
        for action in ("token-status", "probe-interpreter"):
            with self.subTest(action=action):
                self.assertEqual(fx.parse(action, {}).action, action)

    def test_command_line_reads_a_run_and_optional_fields(self) -> None:
        bare = fx.parse("command-line", {"folder": _FOLDER, "run": "run-parse"})
        self.assertEqual((bare.run, bare.fields), ("run-parse", None))
        with_fields = fx.parse(
            "command-line",
            {"folder": _FOLDER, "run": "run-resolve", "fields": {"medium": "film"}},
        )
        self.assertEqual(with_fields.fields, {"medium": "film"})

    def test_an_action_of_another_table_keeps_its_body(self) -> None:
        request = fx.parse("run-parse", {"folder": _FOLDER, "x": [1]})
        self.assertEqual(request.body, {"folder": _FOLDER, "x": [1]})
        self.assertIsNone(request.folder)


class TestRefusals(unittest.TestCase):
    """Each malformed request is a RequestError naming what is wrong."""

    def _refused(self, action: str, payload: bytes, words: str) -> None:
        with self.assertRaisesRegex(rl_request.RequestError, words):
            rl_request.parse_request(payload, action)

    def _refused_json(self, action: str, payload: object, words: str) -> None:
        self._refused(action, json.dumps(payload).encode("utf-8"), words)

    def test_oversize(self) -> None:
        payload = b" " * (rl_request.MAX_REQUEST_BYTES + 1)
        self._refused("token-status", payload, "bytes")

    def test_not_utf8(self) -> None:
        self._refused("token-status", b"\xff", "UTF-8")

    def test_not_json(self) -> None:
        self._refused("token-status", b"{", "JSON")

    def test_a_constant_json_does_not_allow(self) -> None:
        self._refused("token-status", b'{"a": NaN}', "JSON")

    def test_too_deep(self) -> None:
        self._refused("token-status", b"[" * 100000 + b"]" * 100000, "JSON")

    def test_deeper_than_the_cap_though_it_parses(self) -> None:
        payload = b'{"a": ' + b"[" * 40 + b"]" * 40 + b"}"
        self._refused("token-status", payload, "levels deep")

    def test_at_the_cap_reaches_the_field_check(self) -> None:
        payload = b'{"a": ' + b"[" * 30 + b"]" * 30 + b"}"
        self._refused("token-status", payload, "does not read the field 'a'")

    def test_not_an_object(self) -> None:
        self._refused("token-status", b"[]", "object")

    def test_a_repeated_key(self) -> None:
        self._refused("token-status", b'{"a": 1, "a": 2}', "twice")

    def test_a_missing_field(self) -> None:
        self._refused_json("open-project", {}, "needs the field 'folder'")

    def test_an_unknown_field(self) -> None:
        self._refused_json("token-status", {"x": 1}, "does not read the field 'x'")

    def test_a_relative_folder(self) -> None:
        self._refused_json("open-project", {"folder": "rel"}, "absolute")

    def test_a_folder_that_is_not_text(self) -> None:
        for folder in (1, "", "/a\x00b", "/a\ud800"):
            with self.subTest(folder=folder):
                self._refused_json("open-project", {"folder": folder}, "folder")

    def test_a_null_lists_is_not_chosen_yet(self) -> None:
        request = fx.parse("new-project", {"folder": _FOLDER, "lists": None})
        self.assertIsNone(request.lists)

    def test_a_bad_lists(self) -> None:
        for lists in (1, "", "a\x00"):
            with self.subTest(lists=lists):
                self._refused_json(
                    "new-project", {"folder": _FOLDER, "lists": lists}, "lists"
                )

    def test_a_bad_project(self) -> None:
        self._refused_json(
            "save-project", {"folder": _FOLDER, "project": {"schema": 2}}, "schema"
        )

    def test_an_unknown_toml_name(self) -> None:
        self._refused_json(
            "validate-toml", {"name": "other", "text": ""}, "name must be one of"
        )

    def test_text_that_is_not_a_string(self) -> None:
        self._refused_json("validate-toml", {"name": "rules", "text": 3}, "text")

    def test_text_that_cannot_be_utf8(self) -> None:
        self._refused_json(
            "validate-toml", {"name": "rules", "text": "\ud800"}, "UTF-8"
        )

    def test_text_over_the_toml_cap(self) -> None:
        text = "#" * (rl_toml.MAX_TOML_BYTES + 1)
        self._refused_json("validate-toml", {"name": "rules", "text": text}, "bytes")

    def test_a_bad_run_name(self) -> None:
        for run in (1, "", "Run", "a" * 40, "run parse"):
            with self.subTest(run=run):
                self._refused_json(
                    "command-line", {"folder": _FOLDER, "run": run}, "run"
                )

    def test_fields_that_are_not_an_object(self) -> None:
        self._refused_json(
            "command-line",
            {"folder": _FOLDER, "run": "run-parse", "fields": []},
            "fields",
        )

    def test_a_long_unknown_key_is_shown_cut(self) -> None:
        key = "k" * 500
        with self.assertRaises(rl_request.RequestError) as caught:
            fx.parse("token-status", {key: 1})
        self.assertLess(len(str(caught.exception)), 200)


class TestFolderField(unittest.TestCase):
    """`read_folder` is public, for the run actions' own handlers."""

    def test_an_absolute_folder_reads(self) -> None:
        self.assertEqual(rl_request.read_folder(_FOLDER), Path(_FOLDER))


#: JSON values of any shape, small enough to keep each example cheap.
_JSON = st.recursive(
    st.none()
    | st.booleans()
    | st.integers()
    | st.floats(allow_nan=False, allow_infinity=False)
    | st.text(max_size=8),
    lambda inner: (
        st.lists(inner, max_size=4)
        | st.dictionaries(st.text(max_size=8), inner, max_size=4)
    ),
    max_leaves=12,
)

#: The keys a request or a project actually reads, so a drawn object often
#: reaches the field validators rather than stopping at an unknown key.
_KEYS = st.sampled_from(
    [
        "folder",
        "lists",
        "project",
        "name",
        "text",
        "run",
        "fields",
        "schema",
        "excludes",
        "survey",
        "stages",
    ]
)

#: Objects built from those keys, values of any shape.
_NEAR_REQUEST = st.dictionaries(_KEYS, _JSON, max_size=4)

#: Bytes of any shape, JSON of any shape, and objects keyed like a request.
_PAYLOAD = st.one_of(
    st.binary(max_size=64),
    _JSON.map(lambda value: json.dumps(value).encode("utf-8")),
    _NEAR_REQUEST.map(lambda value: json.dumps(value).encode("utf-8")),
)

#: A project object whose keys are the schema's, values of any shape.
_NEAR_PROJECT = st.fixed_dictionaries(
    {"schema": st.just(1)},
    optional={
        key: _JSON
        for key in ("lists", "excludes", "survey", "resolve", "export", "ticks")
    },
)

#: Every core action with any payload, and save-project with a near-project.
_CASES = st.one_of(
    st.tuples(st.sampled_from(sorted(rl_request.REQUEST_FIELDS)), _PAYLOAD),
    st.tuples(
        st.just("save-project"),
        _NEAR_PROJECT.map(
            lambda project: json.dumps({"folder": "/a", "project": project}).encode(
                "utf-8"
            )
        ),
    ),
)

#: A lists path holding a NUL once reached Path and raised ValueError.
_NUL_LISTS = json.dumps(
    {"folder": "/a", "project": {"schema": 1, "lists": "a\x00"}}
).encode("utf-8")


@given(_CASES)
@example(("save-project", _NUL_LISTS))
def test_fuzz_parse_request(case: tuple[str, bytes]) -> None:
    """Any bytes either parse or raise RequestError, never anything else."""
    action, payload = case
    try:
        request = rl_request.parse_request(payload, action)
    except rl_request.RequestError:
        return
    assert request.action == action


class TestFuzzProperty(unittest.TestCase):
    """Runs the property under unittest so standard test discovery reaches it."""

    def test_parse_request_never_crashes(self) -> None:
        test_fuzz_parse_request()


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
