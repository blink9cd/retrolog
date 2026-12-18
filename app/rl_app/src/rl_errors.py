"""rl_errors: the exceptions the backend raises for a request it cannot answer.

Their own module because several others raise them (the request parser, the
project model it calls, the TOML validator, and the dispatcher), and the parser
imports the project model: defined in the parser, they would close an import
cycle.
"""

from __future__ import annotations


class RequestError(ValueError):
    """A request, a file it names, or a path it implies that the backend refuses.

    Raised while parsing a request, the entry point turns it into exit 2 and one
    stderr line. Raised while handling one, the dispatcher answers it inside the
    envelope with exit 2, so the page shows it beside the action that caused it.
    """


class PathRefused(RequestError):
    """A write that would land outside the project folder, or a folder refused as one.

    A project folder is refused inside a git work tree or inside the lists
    folder, and a path is refused when it resolves outside the project folder.
    """
