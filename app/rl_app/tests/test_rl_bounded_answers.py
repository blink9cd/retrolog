"""Grouped suite: every non-zero answer is built by a helper that bounds its text.

`rl_envelope.refused` cuts its reason and `rl_runs.run_answer` cuts a tool's
report. This suite reads every `src` module's syntax tree and flags, wherever
it sits (module level, a class body, a method, a nested or async function, a
lambda), each of these outside those two helpers:

- a call of `Answer`, by that name, through any import or assignment alias of
  it, or as any `<something>.Answer`, whose exit (the `exit=` keyword, or the
  first positional argument) is not `EXIT_OK`;
- a `replace(...)` call (any `<something>.replace` too) passing `exit=` other
  than `EXIT_OK`;
- a call of `envelope` (by name, alias, or `<something>.envelope`) anywhere but
  `rl_envelope`'s `Answer.render`.

It does not see an answer built by reflection (`getattr`, `**kwargs` holding
`exit`); none is written that way, and review covers it.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import ast
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_envelope  # noqa: E402 - on sys.path once the fixtures are imported
import rl_runs  # noqa: E402 - same bootstrap

#: Where an answer of another exit may be built: (module, qualified function).
_BOUNDED = frozenset({("rl_envelope", "refused"), ("rl_runs", "run_answer")})

#: Where the envelope may be rendered directly.
_RENDERS = frozenset({("rl_envelope", "Answer.render")})


def _aliases(tree: ast.Module, name: str) -> frozenset[str]:
    """`name` and every local name bound to it by an import or an assignment."""
    names = {name}
    changed = True
    while changed:
        changed = False
        for node in ast.walk(tree):
            bound = _bound_names(node, names)
            if not bound <= names:
                names |= bound
                changed = True
    return frozenset(names)


def _bound_names(node: ast.AST, names: set[str]) -> set[str]:
    """The names `node` binds to one of `names`, by import or plain assignment."""
    if isinstance(node, ast.ImportFrom):
        return {a.asname or a.name for a in node.names if a.name in names}
    if isinstance(node, ast.Assign) and _names_one_of(node.value, names):
        return {t.id for t in node.targets if isinstance(t, ast.Name)}
    return set()


def _names_one_of(node: ast.AST, names: set[str] | frozenset[str]) -> bool:
    """Whether `node` is one of `names`, bare or as an attribute of anything."""
    if isinstance(node, ast.Name):
        return node.id in names
    return isinstance(node, ast.Attribute) and node.attr in names


def _is_exit_ok(value: ast.expr | None) -> bool:
    """Whether `value` is `EXIT_OK`, bare or as an attribute."""
    return value is not None and _names_one_of(value, {"EXIT_OK"})


def _exit_of(call: ast.Call, positional: bool) -> ast.expr | None:
    """The call's `exit=` value, else (when `positional`) its first argument."""
    for keyword in call.keywords:
        if keyword.arg == "exit":
            return keyword.value
    return call.args[0] if positional and call.args else None


class _Finder(ast.NodeVisitor):
    """Collects the line of every unbounded answer in one module."""

    def __init__(self, module: str, tree: ast.Module) -> None:
        self.module = module
        self.answer = _aliases(tree, "Answer")
        self.envelope = _aliases(tree, "envelope")
        self.scope: list[str] = []
        self.found: list[int] = []

    def _scoped(self, node: ast.AST, name: str) -> None:
        """Visit `node`'s body inside the scope `name`."""
        self.scope.append(name)
        self.generic_visit(node)
        self.scope.pop()

    def visit_ClassDef(self, node: ast.ClassDef) -> None:  # noqa: N802 - ast API
        """A class body: its methods take its name as their prefix."""
        self._scoped(node, node.name)

    def visit_FunctionDef(self, node: ast.FunctionDef) -> None:  # noqa: N802 - ast API
        """A function, nested ones included."""
        self._scoped(node, node.name)

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> None:  # noqa: N802 - ast API
        """An async function, held to the same rule."""
        self._scoped(node, node.name)

    def visit_Call(self, node: ast.Call) -> None:  # noqa: N802 - ast API
        """Flag the call when it builds an answer the rule does not allow."""
        if self._unbounded(node):
            self.found.append(node.lineno)
        self.generic_visit(node)

    def _unbounded(self, call: ast.Call) -> bool:
        """Whether `call` builds an answer or envelope outside its helper."""
        where = (self.module, ".".join(self.scope))
        if _names_one_of(call.func, self.answer):
            return where not in _BOUNDED and not _is_exit_ok(_exit_of(call, True))
        if _names_one_of(call.func, {"replace"}):
            exit_value = _exit_of(call, False)
            return exit_value is not None and not _is_exit_ok(exit_value)
        return _names_one_of(call.func, self.envelope) and where not in _RENDERS


def unbounded_answers(source: str, module: str) -> list[int]:
    """The lines in `source` (module `module`) that build an unbounded answer."""
    tree = ast.parse(source)
    finder = _Finder(module, tree)
    finder.visit(tree)
    return finder.found


class TestSource(unittest.TestCase):
    """The backend's own modules build no unbounded answer."""

    def test_every_src_module(self) -> None:
        found = [
            f"{path.name}:{line}"
            for path in sorted((fx.TOOL / "src").glob("*.py"))
            for line in unbounded_answers(path.read_text(encoding="utf-8"), path.stem)
        ]
        self.assertEqual(found, [])

    def test_the_bounded_helpers_exist(self) -> None:
        self.assertTrue(callable(rl_envelope.refused))
        self.assertTrue(callable(rl_runs.run_answer))


class TestShapes(unittest.TestCase):
    """Each shape the rule names is caught, and the allowed ones are not."""

    def assertFlags(self, source: str, module: str = "rl_x") -> None:  # noqa: N802 - unittest style
        """`source`'s last line is flagged, and nothing else."""
        lines = source.strip("\n").splitlines()
        self.assertEqual(unbounded_answers(source.strip("\n"), module), [len(lines)])

    def assertClean(self, source: str, module: str = "rl_x") -> None:  # noqa: N802 - unittest style
        """Nothing in `source` is flagged."""
        self.assertEqual(unbounded_answers(source, module), [])

    def test_module_level_and_class_body(self) -> None:
        self.assertFlags("import rl_envelope\nA = rl_envelope.Answer(exit=2)")
        self.assertFlags("class C:\n    a = Answer(exit=EXIT_REFUSED)")

    def test_async_nested_and_lambda(self) -> None:
        self.assertFlags("async def f():\n    return Answer(exit=2)")
        self.assertFlags("def f():\n    def g():\n        return Answer(exit=2)")
        self.assertFlags("g = lambda: Answer(exit=2)")

    def test_positional_exit(self) -> None:
        self.assertFlags("def f():\n    return Answer(2, 'r', {})")
        self.assertClean("def f():\n    return Answer(EXIT_OK, 'r', {})")

    def test_import_and_assignment_aliases(self) -> None:
        self.assertFlags(
            "from rl_envelope import Answer as A\ndef f():\n    return A(exit=2)"
        )
        self.assertFlags("import rl_envelope\nB = rl_envelope.Answer\nC = B\nC(exit=2)")

    def test_replace_with_an_exit(self) -> None:
        self.assertFlags("def f(a):\n    return dataclasses.replace(a, exit=2)")
        self.assertFlags("from dataclasses import replace\nreplace(a, exit=x)")
        self.assertClean("def f(a):\n    return replace(a, exit=EXIT_OK, report='')")
        self.assertClean("def f(t):\n    return t.replace('a', 'b')")

    def test_envelope_outside_render(self) -> None:
        self.assertFlags(
            "import rl_envelope\nrl_envelope.envelope('a', 2, 'r', [], {})"
        )
        self.assertFlags(
            "from rl_envelope import envelope as e\ne('a', 2, 'r', [], {})"
        )
        render = "class Answer:\n    def render(self):\n        return envelope(1)"
        self.assertClean(render, "rl_envelope")
        self.assertFlags(render, "rl_other")

    def test_the_bounded_helpers_and_exit_ok_are_allowed(self) -> None:
        self.assertClean("def refused(r):\n    return Answer(exit=2)", "rl_envelope")
        self.assertClean(
            "def run_answer(r):\n    return Answer(exit=r.exit)", "rl_runs"
        )
        self.assertFlags("def refused(r):\n    return Answer(exit=2)", "rl_actions")
        self.assertClean(
            "def f():\n    return rl_envelope.Answer(exit=rl_envelope.EXIT_OK)"
        )


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
