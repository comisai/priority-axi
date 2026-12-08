# Changelog

Changes up to 0.2.4 are described in the pull requests that made each release.

## 0.2.6 - 2026-12-08

- `update` checks a status before it sends it. When `--set` names a field whose name ends in `STATUSDES`, such as `ORDSTATUSDES`, the value must be text that a record of the same screen already holds, exactly as written. Otherwise `update` sends nothing and refuses with the new code `unknown_value`, naming up to 10 values in use and the command that lists them. When no record holds any value, it refuses with "No status values on <SCREEN>; ask for the exact text." `--allow-new-value` skips the check, for exact text the owner gave. The check also runs with `--dry-run`.
- New command `values <SCREEN> <FIELD> [--where F=V]... [--limit n]`: the distinct non-empty values of one field with their counts, most used first. It reads the latest 5,000 records by key and says `partial: true` when the screen has more.

Output changes, for anything that parses the output, such as the Comis skills:

- New error code `unknown_value`, exit 1, with the fields `screen`, `field`, `known_values` and `list`.
- `update`'s usage line and help have the new `--allow-new-value` flag.
- The command list in help and in the unknown-command error now includes `values`.

## 0.2.5 - 2026-12-04

- `get` and `show` on a screen with a lines sub-screen, such as `PORDERS` with `PORDERITEMS`, now end with the command that reads the lines, unless `--with` already named it.

Output changes, for anything that parses the output, such as the Comis skills:

- `show` now has a `help` array on such screens (`help[1]:` in TOON, a `help` key with `--json`). Before, `show` printed no hints.
- `get` with results can have one more `help` entry, after the others.
- The new entry reads ``Run `priority-axi show <SCREEN> <key> --with <SUB>` for its lines``. After `get`, the key is a placeholder such as `<ORDNAME>` (`--key F=<F>` for each part of a compound key). It keeps `--user`, `--company` and `--ini` when they were given.
- No other field, table or error changed.
