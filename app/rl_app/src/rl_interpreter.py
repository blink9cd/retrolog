"""rl_interpreter: whether this interpreter can run every stage of the tools.

The survey and parse read `.docx` files through python-docx, which is built on
lxml, and the survey imports lxml itself. An interpreter that cannot import
both runs resolve and export but fails those two stages, so install refuses
one, and the page says so at run time. The probe imports each module for real:
a package that is present but broken (a compiled part built for another
Python) is found only by importing it.
"""

from __future__ import annotations

import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from importlib import import_module
from types import MappingProxyType

#: Each required library, by the name the reply gives it, and the module imported
#: to prove it: lxml's compiled part is `lxml.etree`.
REQUIRED_MODULES: Mapping[str, str] = MappingProxyType(
    {"docx": "docx", "lxml": "lxml.etree"}
)

#: What an import of a missing or broken package raises: ImportError for one that
#: is absent or fails to load, OSError for a compiled part whose library is gone.
_IMPORT_ERRORS = (ImportError, OSError)


@dataclass(frozen=True)
class Probe:
    """The interpreter's version, and whether each required library imports."""

    python: str
    modules: Mapping[str, bool]

    @property
    def ok(self) -> bool:
        """Whether every required library imports."""
        return all(self.modules.values())


def _imports(name: str, importer: Callable[[str], object]) -> bool:
    """Whether `importer` loads the module `name`."""
    try:
        importer(name)
    except _IMPORT_ERRORS:
        return False
    return True


def probe(importer: Callable[[str], object] | None = None) -> Probe:
    """Probe this interpreter: its version, and each required library imported.

    `importer` defaults to this module's `import_module`, looked up at call time
    so a test can stand in for it.
    """
    load = importer if importer is not None else import_module
    version = ".".join(str(part) for part in sys.version_info[:3])
    modules = {key: _imports(name, load) for key, name in REQUIRED_MODULES.items()}
    return Probe(python=version, modules=MappingProxyType(modules))
