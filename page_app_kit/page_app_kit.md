# page_app_kit

A tool-agnostic kit that turns a client's web page and backend scripts into a signed,
regular macOS Dock app. The client ships one JSON manifest, a web root, two icon drawings,
and the scripts its actions run; the kit's Swift app (`app/`, a separate package) shows
the page in one window and runs each action the page asks for, and this Python half
checks the manifest and builds, signs, installs and removes the app through
`signed_app`, which sits beside it at the repository root. Nothing in the kit names a
client: a client's own entry script
calls `page_app_kit.main`, naming its manifest and itself.

## Usage

From a client's entry script (the usual way):

```python
import page_app_kit

sys.exit(page_app_kit.main(manifest=HERE / "example.page-app.json", entry=Path(__file__)))
```

Run directly, the kit takes both as named options:

```bash
python page_app_kit.py --mode check-manifest \
  --manifest samples/client/sample.page-app.json \
  --entry samples/client/sample.page-app.json
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--mode` | (required) | `check-manifest`, `install-app` or `uninstall-app` |
| `--manifest` | (required when run directly) | The client's manifest file |
| `--entry` | (required when run directly) | The client's entry script; the real host is made from it, and install refuses one in a linked worktree |
| `--python` | this interpreter | `install-app`: the interpreter the app runs each action's `{python}` with |
| `--signing-config` | `~/.config/swift_gate/signing.toml` | `install-app`: the signing setting naming the codesign identity |
| `--dry-bundle` | none | `install-app`: build, sign and verify the app into this folder, and install nothing |

`--python`, `--signing-config` and `--dry-bundle` go with `install-app` only; given beside
another mode, each is a usage error.

**Exit codes.** `0` done; `1` a build, sign, install or removal step failed; `2` the
manifest or the install was refused, or a usage error.

## Modes

**`check-manifest`** loads and validates the manifest (below) and prints what it
declares: its name, display name, bundle id, install path, document kind, interpreter
floor and actions. The report holds no absolute path, so it reads the same on any
machine (`samples/client/check-manifest.txt` is the sample's).

**`install-app`** runs `validate -> act -> confirm -> record`, following `dock_kit`'s proven sequence:

1. **Validate.** Refuse an entry script in a linked git worktree (the app would run a
   backend a removed worktree takes with it); an interpreter that is not an executable
   file, or whose `sys.version_info[:2]` (asked with a 30-second bound) is below the
   manifest's `python_floor`; a link in, or as, any web entry the manifest includes; a
   `web_extra` source that has since become a link, stopped being a regular file, or no
   longer resolves to the real location loaded, inside `root` (a folder on its way
   swapped for a link), or a
   `web_extra` bundle path that collides with an included entry or another extra (ignoring
   case and Unicode form); a missing signing identity; and anything at the app's path that
   is not the kit's own bundle.
2. **Act.** Build `app/`'s `page-app` product in release (`swift_build`) in a private
   temporary folder; copy the prebuilt sibling `AppIcon.icns` when present, or render it
   from both drawings (`build_icns`); write
   `page-app.json`; write the Info.plist (`info_plist(ui_element=False)`, a regular Dock
   app); `assemble` the bundle in a private staging folder in the state folder; copy into
   `Contents/Resources/web/` only the web root's entries `web_include` names (a
   whitelist, so development files such as `node_modules/`, `dev/`, `tests/` and the
   package and lint configs never ship), then each `web_extra` file to its bundle path
   there, its source's real location checked again just before the copy, so the
   signature seals it like every other web file; `sign_bundle` with
   `hardened_runtime=True`; `swap_in` the bundle at `~/Applications/<display_name>.app`
   in one atomic step; `register` it with LaunchServices.
3. **Confirm.** The installed bundle verifies with `codesign --verify --strict`, and its
   Info.plist reads back its bundle id.
4. **Record.** When the state folder's `app.json` records a bundle under an earlier
   `display_name`, that bundle is unregistered and removed, but only when it sits
   directly in `~/Applications`, is not a link, and reads back this app's bundle id.
   Then `app.json` (mode 0600, written atomically) records the new bundle.

The bundle id is `local.pageappkit.<name>`. The signature seals `page-app.json`, so the
page cannot widen the action allowlist the app enforces.

**`install-app --dry-bundle PATH`** builds, signs and verifies the bundle into `PATH` and
stops before `swap_in` and `register`, so tests and an export check can build without
installing. It skips the linked-worktree refusal and the check of the install path, and
writes nothing under the home, `app.json` included.

**`uninstall-app`** removes `~/Applications/<display_name>.app` when it is the kit's own
bundle for this manifest: it unregisters it, moves it aside into the state folder in one
step, then deletes it. It removes the bundle `app.json` records under an earlier
`display_name` the same way, under the same conditions, then `app.json` itself. Nothing
else is touched; another app at that path is refused.

The state folder is `~/Library/Application Support/<name>-page-app`, which the Swift app
also uses for its request files.

## Manifest

One JSON object, at most 64 KiB, strict UTF-8, with no key given twice and no `NaN` or
`Infinity`. Any key not listed below, at any level, is refused, as is a missing one.

| Key | Type | Meaning |
| --- | --- | --- |
| `name` | string | `[a-z][a-z0-9-]{1,40}`: the bundle id's last part and the state folder's stem |
| `display_name` | string | The app's name: one plain file name, at most 64 characters, not blank, not starting with `.` |
| `icon` | string | `./` path to the full-detail `.svg` drawing |
| `small_icon` | string | `./` path to the `.svg` drawn at 32 pixels and below |
| `web_root` | string | `./` path to the folder holding the page's `index.html` |
| `web_include` | list of strings | The web root's top-level entries that ship (folders copied whole); `index.html` must be among them |
| `document` | object | `kind` (`"folder"`, the one kind) and `new_title` (the title a new document shows) |
| `actions` | object | The actions the page may ask for, at least one, below |
| `python_floor` | `[major, minor]` | Optional: the lowest interpreter install accepts; `[3, 12]` when absent |
| `root` | string | Optional: the client's project folder, relative to the manifest's folder; `"."` when absent |
| `menu_items` | list of objects | Optional: the File menu items the app adds after Close, below; none when absent |
| `web_extra` | object | Optional: extra single files that ship in the bundle's `web/`, below; none when absent |
| `settings_menu` | boolean | Optional: when `true`, adds `Settings…` (`Cmd-,`) to the app menu, opens a separate Settings window, and enables `open-settings` and `sync-window`; `false` when absent |
| `open_file_extensions` | list of strings | Optional: up to 16 unique lowercase extensions (`^\.[a-z0-9]{1,16}$`), excluding denied launchable/bundle extensions, that `open-file` may open; `[]` when absent |

**Paths.** Each path starts with `./` and is resolved against the manifest's own folder.
What follows `./` must be a plain relative path: an absolute remainder (`.//etc/hosts`),
an empty part and a `..` part are each refused, and so is a path naming nothing. The
path's real location, every link followed, must be inside the manifest's folder, so a
link inside the folder cannot lead out of it.

**Web whitelist.** Each `web_include` entry is one plain name directly under `web_root`
(no `/` or `\`, not `.` or `..`), given once, present, and not a link. Only these
entries ship; install refuses one that is a link or holds a link (checked again, since
the tree may change after loading), and never looks at the rest of the web root. The
copy never follows a link: one made after that check is copied as a link, so the
signed bundle never holds content from outside the web root.

**Actions.** Each key is the action's name, `[a-z][a-z0-9-]{0,40}`, and may not be a
native action's: `choose-folder`, `choose-file`, `save-file`, `reveal`, `open-recent`,
`cancel`, `confirm`, `open-file`, `open-settings`, and `sync-window` are answered by the
app itself. Each value holds:

| Key | Type | Meaning |
| --- | --- | --- |
| `command` | list of strings | The argv run, with no shell; `{python}` and `{request}` each exactly once, each a whole element (`--request={request}` is refused) |
| `timeout_seconds` | number | How long one run may take before the app kills it: 1 to 3600 |
| `cancelable` | boolean | Whether the page may stop a run with `cancel` |

A `command` element starting `./` must name something inside the manifest's folder, at
any depth (a script in a subfolder, say); install bakes it as an absolute path.

**Root.** `root` names the client's project folder: a relative path, resolved against the
manifest's folder, that must name a folder containing the manifest. It may climb at most
two levels (`..` or `../..`), both as written (`../../../x` is refused even when it
descends back) and as its real location, so a link cannot lead it higher. A NUL in it is
refused before any file is looked at. Only `web_extra` sources are held to it; every `./`
path above keeps its own rule, inside the manifest's folder.

**Menu items.** `menu_items` holds at most 8 objects, each with exactly these keys; the app
adds them to the File menu after Close, in order, and each posts
`{"event": "menu", "item": "<id>"}` to the page. No id is given twice, and no key letter.
The fixed menus' own letters are refused too, whatever modifiers the fixed item adds:
`FIXED_MENU_KEYS` in `src/pak_manifest_extra.py` lists them, as `MenuItemSpec.fixedKeys`
in `app/Sources/PageAppCore/Settings.swift` does for the app.

| Key | Type | Meaning |
| --- | --- | --- |
| `item` | string | `[a-z][a-z0-9-]{0,31}`, and not a fixed menu item's: `new`, `open`, `open-recent`, `close`, or `settings` |
| `title` | string | 1 to 40 characters, none a control or format character (Unicode category `Cc` or `Cf`) |
| `key` | string | One lowercase letter no fixed menu uses, pressed with Command, or `""` for none |

**Extra web files.** `web_extra` maps at most 16 bundle paths under `web/` to source
files, for a page that loads files kept outside its web root (a script another tool owns,
say). Each bundle path is a plain relative path (no empty, `.` or `..` part, no `\` or NUL)
whose first part is not a `web_include` entry, and no bundle path lies inside another or
names the same file. These comparisons ignore case and Unicode form (NFC after case
folding), as a case-insensitive file system does, so `Index.html` collides with
`index.html`; install also never overwrites a file already in `web/`.
Each source is relative to the manifest's folder, with or without a leading `./`, and may
climb with `..`; it must hold no NUL, must not be a link, and its real location must be
a regular file inside `root`. Install copies each beside the `web_include` entries.

**Settings window, `open-settings`, `sync-window`, and `open-file`.** When `settings_menu`
is `true`, the app menu adds a separator and `Settings…` (`Cmd-,`) after `About <app>`, and
the app preloads a separate Settings window (`page-app://app/index.html#settings`, hidden
until opened). Choosing `Settings…` brings that window forward and posts
`{"event": "menu", "item": "settings"}` to it; pressing `Cmd-W` while the Settings window is
key closes it rather than posting `"close"` to the main window. The `open-settings` native
action (optional `target` string or null, at most 64 characters, no `Cc` or `Cf` scalars, no
unknown keys) brings the Settings window forward and delivers
`{"event": "menu", "item": "settings"}` (with `"target"` when non-null) to it. The
`sync-window` native action (required JSON object `state`, at most 65,536 UTF-8 bytes
serialized, no unknown keys) delivers `{"event": "window-sync", "state": <object>}` to the
peer window. Both native actions are refused with a `native` error when `settings_menu` is
`false` (the default). `open_file_extensions` refuses launchable, script, installer, bundle,
and internet-location extensions (`DENIED_OPEN_FILE_EXTENSIONS` in `src/pak_manifest_extra.py`
and `AppSettings.deniedOpenFileExtensions` in `app/Sources/PageAppCore/Settings.swift`).
The `open-file` native action opens a file in its default application only when
`open_file_extensions` is non-empty, the requested path is non-empty, absolute, has no
trailing slash, and holds no control or format characters, the `realpath`-resolved target
is pinned with `O_NOFOLLOW`, `fstat`, and `F_GETPATH`, is a regular non-alias, non-symlink
file whose ASCII lowercased extension is in `open_file_extensions`, is not a bundle or file
package, and is not executable (no execute mode bits and `access(..., X_OK)` fails with
`EACCES`). Error replies never include the `realpath`-resolved path.

## Baked settings: `page-app.json`

The file install writes into the bundle's `Contents/Resources/`, and the one the Swift app
decodes. Its keys are exactly:

| Key | Meaning |
| --- | --- |
| `name` | The manifest's `name` |
| `display_name` | The manifest's `display_name` |
| `python` | The interpreter, absolute but never resolved (a virtual environment's interpreter is a link that must stay one) |
| `actions` | Each action's name mapped to `command`, `timeout_seconds`, and `cancelable` |
| `menu_items` | The manifest's menu items, each `item`, `title`, and `key`; `[]` when it adds none |
| `settings_menu` | Whether the app menu shows `Settings…` (`Cmd-,`); `false` when absent |
| `open_file_extensions` | The allowed lowercase extensions for `open-file`; `[]` when absent |

Each `command` keeps `{python}` and `{request}` as they are: the app substitutes the baked
interpreter and the request file it writes at each run. Every `./` element is an absolute
path. The file is JSON with sorted keys, two-space indentation, and one trailing newline.

## Files

| Path | What it holds |
| --- | --- |
| `page_app_kit.py` | The CLI: `main`, `direct_main`, and the options |
| `src/pak_manifest.py` | `load_manifest`, `parse_manifest`, `baked_settings`, `describe` |
| `src/pak_manifest_extra.py` | The `root`, `menu_items`, `web_extra`, `settings_menu`, and `open_file_extensions` rules, and the shape checks both manifest modules share |
| `src/pak_install.py` | `install_app`, `uninstall_app`, and the two modes' printing |
| `src/pak_web.py` | The page's copy into the bundle, with the web-link and `web_extra` refusals, each extra source checked again just before it is copied |
| `tests/` | The suites, all on signed_app's scripted host; none builds Swift |
| `samples/client/` | A sample manifest and its `check-manifest` report, for checking by hand |
| `samples/manifests/` | A manifest using `root`, `menu_items` and `web_extra`, which the suites load |
| `samples/messages/` | Page-to-app message fixtures the Swift app's tests read |

## Prerequisites

macOS and Python 3.12 or later. `install-app` also needs `signed_app` beside the kit,
Xcode's `swift`, and a codesign identity in the signing setting (plus Inkscape only when
no prebuilt `AppIcon.icns` sits beside the icon SVG, or when regenerating it), and the real
install runs from the repository's main checkout.

## Testing

`python page_app_kit/test_page_app_kit.py`, from the repository root, runs the suites
under `tests/`, written to hold 100% branch coverage of `page_app_kit.py` and `src/`. The install suites run on
signed_app's scripted host: swift, codesign, git, lsregister, the icon tools and the
interpreter probe are fakes, and the home is temporary, so nothing is built, signed or
registered. The manifest parser carries a Hypothesis property test.
`tests/test_pak_native_drift.py` reads the Swift app's `NativeAction` enum out of
`app/Sources/PageAppCore/PageMessage.swift` and holds `NATIVE_ACTIONS` equal to its raw
values, in order, so the names a manifest may not take are exactly the ones the app answers
itself. It holds `FIXED_MENU_ITEMS` equal to `MenuItemSpec.fixedItems`,
`FIXED_MENU_KEYS` equal to `MenuItemSpec.fixedKeys`, and `DENIED_OPEN_FILE_EXTENSIONS`
equal to `AppSettings.deniedOpenFileExtensions` in `app/Sources/PageAppCore/Settings.swift`
the same way, and the Swift suite holds that key list equal to the key letters
`MenuBuilder` gives the fixed menus.
