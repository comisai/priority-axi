# Changelog

Changes up to 0.2.4 are described in the pull requests that made each release.

## 0.2.5 - 2026-12-04

- `get` and `show` on a screen with a lines sub-screen, such as `PORDERS` with `PORDERITEMS`, now end with the command that reads the lines, unless `--with` already named it.

Output changes, for anything that parses the output, such as the Comis skills:

- `show` now has a `help` array on such screens (`help[1]:` in TOON, a `help` key with `--json`). Before, `show` printed no hints.
- `get` with results can have one more `help` entry, after the others.
- The new entry reads ``Run `priority-axi show <SCREEN> <key> --with <SUB>` for its lines``. After `get`, the key is a placeholder such as `<ORDNAME>` (`--key F=<F>` for each part of a compound key). It keeps `--user`, `--company` and `--ini` when they were given.
- No other field, table or error changed.
