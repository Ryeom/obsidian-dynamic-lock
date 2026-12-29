# Dynamic Lock for Obsidian

[한국어](docs/README_KO.md)

Open Markdown notes in Reading or Editing mode based on their properties, folder, or age. **Switch modes freely, or keep selected notes in Reading mode.**

Keep reference notes ready to read and working drafts ready to edit, without switching modes every time you open them.

## When it's useful

- Open notes in `References/` in Reading mode and notes in `Drafts/` in Editing mode.
- Open finished notes with `status: done` in Reading mode.
- Open journal entries older than 30 days in Reading mode, based on their creation date.

By default, you can switch any of these notes to Editing when you need to make a change. Enable **Read-only** on a Reading property or folder rule to block the switch to Editing and show a notice. This controls the Obsidian view; it does not make files read-only or block external tools from updating them.

## Quick start

1. Open **Settings → Dynamic Lock → My rules → Folder rules**.
2. Select **Add folder rule**, choose your reference folder, and set its mode to **Reading**.
3. Leave the global mode on **Auto**, then open a note in that folder.
4. Switch it to Editing using Obsidian's normal mode toggle whenever you need to write. Switching tabs preserves your choice.

By default, there are no rules, and **Default mode** is **Keep current**. Add a rule or choose a default mode to start changing how notes open.

## Rules and global modes

Folder and property rules can select either Reading or Editing mode. Age rules select Reading mode after the configured number of days, using the file's creation or last modified date.

Choose **Settings → Dynamic Lock → Advanced settings → Global mode**. You can also cycle through modes from the status bar or use the command palette. **Default mode** only applies in **Auto**. Switching modes preserves your choice.

| Status bar label | Behavior when opening a note |
| :--- | :--- |
| **Auto** | Apply rules. If none match, use **Default mode**. |
| **Locked** | Open in Reading mode, regardless of rules. You can still switch to Editing afterward. |
| **Editing** | Apply rules first; open in Editing mode if none match. |

When several rules apply, the first match in this order decides the mode:

1. Global **Locked** mode → Reading.
2. **Property rules** → the first matching property rule in the settings list.
3. **Folder rules** → the most specific matching folder, including its subfolders.
4. **Open older notes in Reading** → Reading if the note is older than the configured period.
5. Global **Editing** mode → Editing.
6. **Default mode** → Keep current, Reading, or Editing.

When you rename or move a folder in Obsidian, its rules and any subfolder rules follow it. If multiple rules point to the same folder (for example, `Archive` and `Archive/`), the first one in the list wins.

### Keep selected notes read-only

Reading property and folder rules have an optional **Read-only** toggle, off by default for new rules. Only the winning rule above controls whether Editing is blocked; a more specific folder or a property rule can provide an exception. Global **Locked** mode still allows manual switching unless the winning rule has **Read-only** enabled.

Turn the toggle off to edit normally. Choosing Editing for the rule hides the toggle and clears it. Age rules and the default mode do not enforce Reading. Existing **Keep Reading mode** settings are treated as **Read-only** for compatibility.

### What happens after opening a note?

Unless the winning rule has **Read-only** enabled, your manual Reading/Editing choice is preserved when switching tabs, renaming a note in the same folder, or updating note properties. If you haven't switched modes manually, a change to the matching rule can update the view mode.

Opening another file in the tab, reopening a note, or reloading the plugin applies the configured modes again. Changing a rule, changing the default mode, or selecting a global mode also reapplies the configuration to all open Markdown notes.

The status bar shows the **global mode**. A crossed-out pencil appears on the tab only when a rule blocks editing.

### See why a rule applies

All options in **Settings → Dynamic Lock → Display settings** are on by default. Changing them leaves the note’s mode and rules intact.

- **Show global mode in the status bar** controls the Dynamic Lock item. When hidden, you can still switch modes in settings or from the command palette.
  - **Show rule in the status bar** explains which property, folder, or age rule set the active note’s mode. If you switched manually or no such rule applies, only the click hint appears. Hiding the item preserves this preference.
- **Show editing status on tabs** controls the crossed-out pencil on read-only tabs.
  - **Show lock reason on tabs** shows the matching rule when you hover over the pencil. Hiding tab icons disables this tooltip and remembers your preference for when you turn the icons back on.

## Installation

Requires Obsidian **1.4.10** or later.

1. Open **Settings → Community plugins** and turn off **Restricted mode** if needed.
2. Select **Browse** and search for `Dynamic Lock`.
3. Select **Install**, then **Enable**.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/Ryeom/obsidian-dynamic-lock/releases/latest).
2. Create `<vault>/.obsidian/plugins/dynamic-lock/` and copy the three files into it.
3. Reload Obsidian and enable **Dynamic Lock** in **Settings → Community plugins**.

## Commands

You can assign hotkeys to these commands in **Settings → Hotkeys**.

| Command | Action |
| :--- | :--- |
| `Cycle global mode` | Cycle through Auto → Locked → Editing. |
| `Set global mode to auto` | Apply rules and the configured default mode. |
| `Set global lock (reading)` | Apply Reading mode to open notes and use it for newly opened notes. |
| `Set global mode to editing` | Apply rules, with Editing as the fallback. |

After using these commands, manual switching is allowed unless the winning rule has **Read-only** enabled.

## Translations

Settings, commands, status bar text, and notices follow the Obsidian app language. English and Korean are included. On older Obsidian versions without the language API (before 1.8.7), the plugin uses English.

To add a language, copy `src/i18n/locales/en.json` to `<language-code>.json` in the same folder, then translate the values without changing the keys. Use lowercase Obsidian language codes, such as `ja.json` or `pt-br.json`. Run `npm run build`: all locale JSON files are discovered automatically and included in `main.js`; no import list or separate translation files are needed for installation. After installing the rebuilt plugin, reload it.

Regional translations fall back to the base language and then English. Missing, empty, or non-string values also fall back. Translations only change display text; saved rule values, command IDs, mode values, and existing hotkeys stay the same. Reload the plugin after changing the Obsidian language to update command names.

## Release checks

Run `npm run release:check` from a clean checkout. It reads the manifest, package,
both lockfile versions and the current entry in `versions.json` without changing them.
Every release needs its own key, even if the minimum Obsidian version stays the same.

1. Run `npm ci`, `npm run lint`, `npm test` and `npm run build`. The build also checks
   that `main.js` and `styles.css` exist and are nonempty.
2. To cut a release, use `npm version patch` (or another stable `x.y.z`) on a clean
   branch. npm creates a local commit and tag. Review all four JSON files in that commit.
3. Before upload, run `npm run build` and `npm run release:check -- --assets --tag <tag>`
   from the tagged checkout. Use the exact tag without a leading `v`. The check also
   reads `RELEASE_TAG` or a GitHub tag ref when no explicit tag is supplied.
   Attach `manifest.json`, `main.js` and `styles.css` individually.

The tools are vendored from [Action Cards](https://github.com/Ryeom/obsidian-action-cards)
for offline builds. To sync from a reviewed commit, run the following in a clean
Dynamic Lock checkout, then review the diff and rerun the checks above.

```sh
git -C "$ACTION_CARDS" archive "$COMMIT" version-bump.mjs scripts/release.mjs scripts/check-release.mjs tests/release.test.mjs | tar -x
```
