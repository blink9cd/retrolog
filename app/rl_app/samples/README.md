# rl_app samples

Two `validate-toml` requests and the replies `rl_app.py` printed for them, for checking the
backend by hand. `validate-toml` reads no folder, so these run from anywhere and write nothing.

| Request | Reply | What it shows |
| --- | --- | --- |
| `validate-toml-good.request.json` | `validate-toml-good.reply.json` | Parse's invented example rules: exit 0, `ok` true |
| `validate-toml-bad.request.json` | `validate-toml-bad.reply.json` | The same rules with an unknown key under `[ratings]`: exit 2, the loader's message naming it |

Run one from this folder with a Python 3.12 or later interpreter (`python3.12` below; any later
version does as well) and compare:

```bash
python3.12 -I ../rl_app.py --action validate-toml --request validate-toml-bad.request.json
```

The process exits 0 in both cases, because it answered; the loader's verdict is the envelope's
`exit`. The actions that take a folder need an absolute path outside any git work tree, so they
have no sample here: copy the app's sample project out of the repository first, as
`../../samples/README.md` shows, and point `open-project` at the copy.
