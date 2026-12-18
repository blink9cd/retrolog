# retrolog_init

Write commented starter `rules.toml` and `export.toml` files into a target work folder.

## Why it exists

`retrolog_parse` reads `rules.toml` and `retrolog_export` reads `export.toml`. Instead of
copying both example templates by hand from their separate sample folders, `retrolog_init`
writes them atomically into `--out` after checking that `--out` lies outside any git work
tree (reusing `retrolog_survey`'s `survey_guard` and `survey_write`).

## Usage

```bash
python -I retrolog_init/retrolog_init.py --out "$(mktemp -d "${TMPDIR:-/tmp}/retrolog-work.XXXXXX")"
```

| Option | Required | Default | Meaning |
| --- | --- | --- | --- |
| `--out DIR` | yes | none | Target folder for `rules.toml` and `export.toml` (created if missing; refused inside a git work tree). |
| `--force` | no | off | Overwrite existing `rules.toml` or `export.toml` files. |
| `--timeout SECONDS` | no | `30.0` | Positive, finite timeout in seconds for the git work-tree check. |

## Prerequisites

None beyond Python 3.12 or later. Run this before editing `rules.toml` and `export.toml`
for a new Retrolog work folder.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Both starter files were written; stdout lists one path per line. |
| 1 | `rules.toml` or `export.toml` already exists and `--force` was not given; nothing was written. |
| 2 | Bad arguments, `--out` inside a git work tree or pointing to a non-directory, or a folder/file could not be created or written. |

## Samples

See `samples/README.md` for a hand-verification command.
