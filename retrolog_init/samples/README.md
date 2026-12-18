# retrolog_init sample

Run into a fresh temporary directory outside any git checkout:

```bash
work="$(mktemp -d "${TMPDIR:-/tmp}/retrolog-init-sample.XXXXXX")"
python -I retrolog_init/retrolog_init.py --out "$work"
ls -la "$work"
```

Expected result: exit code `0`, with `rules.toml` and `export.toml` written into `$work`,
matching `retrolog_parse/samples/rules.example.toml` and
`retrolog_export/samples/export.example.toml` byte for byte.
