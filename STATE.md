# Shellspace · Windows beta

**Windows download** — [0.1.0-beta.1](https://github.com/shelmecha/shellspace/releases/tag/v0.1.0-beta.1) is an unsigned Windows x64 prerelease with a portable ZIP, a SHA-256 checksum and [beta terms](BETA-TERMS.md).

**Browser preview** — Open [the demo](https://shelmecha.github.io/shellspace/) to try folders, keyboard navigation and inline or expanded editing. Notes use local browser storage. The preview has no access to the Windows database or PowerShell.

17 December 2026 · [README](README.md) is the entry point. [PLAN](PLAN.md) tracks the next checks.

**Sticky editor** — The [demo](docs/tour.gif) shows editing in place and switching between folders. The [still image](docs/board.png) is included in the offline package. Both use sample notes.

## What works

- **App** — After `npm ci`, both `npm start` and `shellspace.cmd` launch `main.ts` using Bun. The ZIP contains a standalone Windows x64 app.
- **Sticky notes** — Click a note to edit in place. New notes start on the board. The active card has a color menu and formatting controls. Inline formatting uses visible plain-text marks. Click away or choose ✓ to save, or press Esc to cancel. Ctrl+E toggles the expanded view. Both views share selection and undo history. Drag the lower-right corner to resize. While editing, the size saves with the text and Esc cancels both.
- **Storage** — `backend.ts` uses the existing SQLite tables, adds missing note sizes, and checks the original row before a write. Tests cover two windows, interrupted transactions, moving notes to Global, and restoring a snapshot without overwrite. All fixtures are disposable.
- **Windows** — A hidden PowerShell child confirmed the exact working directory. The real system picker on a separate test desktop returned both a seeded and a changed Unicode path, and canceled cleanly. The shell's visible console and user-specific profile behavior remain unverified.
- **UI** — OpenTUI renderer frames at 60×20, 80×24 and 120×35 exercise empty, populated, selected and modal states. A hidden ConPTY test saved a favorite and note, exited and verified both on restart with the development tools removed from PATH. These checks use synthetic data. The browser and Electron geometry tool has no terminal mode.
- **Package** — Run `npm run release` to rebuild, extract, check hashes and exercise backup and restore. The ZIP and its SHA-256 file are generated under `dist`. The [GitHub repository](https://github.com/shelmecha/shellspace) has Windows checks for pull requests. The manual or tag workflow builds a package artifact. Neither workflow publishes a GitHub Release.

## Windows rehearsal

The local package passed a clean dependency install and a separate build without the Python prototype. A compiled 80×24 ConPTY session resized a note to 32×8 cells. Its saved size and content survived restart. In a second fixture, the previous Python store created a global note and a favorite with a linked note. Interrupting the new editor before saving left both original records intact on restart.

For conflict recovery, a second SQLite connection changed the open note. The packaged editor stayed open on Ctrl+C after the stale save. Ctrl+G created a separate Global note with the draft and its color. A direct SQLite check confirmed the other edit was unchanged. Independent checks also covered folder removal, note deletion and concurrent resizing.

## Boundaries

The Windows beta source and GitHub Pages demo are public. See [PLAN](PLAN.md) for package checks. Keep the existing user database and working terminals untouched during testing. New fixtures must use an isolated data root. The static example uses synthetic folders and notes rendered by OpenTUI. The package includes a standalone guide and that example.

The GitHub history starts with the Windows beta. Earlier development history, prototype files and design discussions remain local. Only `main` and published release tags belong on the GitHub remote.
