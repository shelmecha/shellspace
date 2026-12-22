# Changelog

## [Unreleased]

- Make the Herdr drawer lighter and more see-through, with finer grain and no shadow. Its color follows the Herdr theme.

## [0.2.0-beta.1] - 2026-12-22

- Open Shellspace from the `+` beside Spaces in Herdr Desktop. Pins slide open in a left drawer without resizing the terminal. Click outside it or press Esc to close it.
- Create a local Herdr space from a pinned folder with the circled plus beside its name.
- Choose **New space** at the top of the drawer to create a Herdr space without picking a pin.
- Drag pins to reorder them in Herdr. Click a folder's icon to choose one of seven colors, or its name to rename it.
- Pin a folder or file by typing or pasting its path from the **+ Pin** menu in Herdr.
- Round and inset the drawer to match Herdr's corners, with a slightly transparent, grainy surface.
- Add independent copy-on-highlight and right-click paste options for sticky notes under F6 in the Windows app.

## [0.1.0-beta.2] - 2026-12-18

Not published on its own. These changes ship in 0.2.0-beta.1.

- Add **Save to Shellspace** to the Windows File Explorer context menu (`./explorer/install.ps1`). Pin files and folders in the same Herdr pane. Pinned folders also appear in Shellspace Favorites.

- Add a Herdr Desktop left-sidebar sticky-note button (beside Settings) and left-docked side pane (`./herdr/install.ps1`) for a shared global list of pinned files and folders with 1-click path copy, parent-folder disambiguation, missing-file status and File Explorer item selection.
- Unify folder pins and Favorites in the `folders` table (automatic migration of legacy rows). Pins now carry `key` and `noteCount`; add `--pins-rename` and the short `pin`, `ls`, `unpin` commands. Unpinning a folder moves its notes to Global.
- Add headless pinned-file commands (`--pins-list`, `--pins-add`, `--pins-remove`, `--reveal`, `--copy-path`) backed by Win32 `SHOpenFolderAndSelectItems` and `SetClipboardData`, while keeping `--backup` and `--restore` compatible with `0.1.0-beta.1` databases.

## [0.1.0-beta.1] - 2026-12-17

- Include standalone Windows x64 binaries, usage terms, runtime notices and a SHA-256 checksum.
- Add browser folders, persistent notes, keyboard navigation, a shortcut guide and optional expanded editing. Removing a browser folder keeps its notes in Global.

- Resize browser notes by dragging the bottom-right corner. The arrow keys also work when the corner has focus. The demo loads matching scripts and styles on repeat visits.

- Add a browser preview with editable sample notes, folder switching and a reset button.

- Show the sticky workflow with short captions laid out using [Termcn](https://www.termcn.dev/docs/components) and rendered on canvas.
- Keep selection and undo history when expanding, shrinking or resizing the terminal. Ctrl+E toggles between both views.
- Save a sticky's new dimensions with its draft. Esc cancels both. A failed save restores any neighboring resize preview.
- Undo a formatting change in one step. Italic preserves underscores inside identifiers.
- Click a sticky to edit in place. Change the paper color, format text and toggle bullets on the note. Click away or choose ✓ to save. Expand and Shrink keep your draft and the note's original size.

- Run Shellspace as a single Windows x64 executable with a native folder chooser and PowerShell launcher.
- Save global and folder notes in the existing local database. Drag each note's lower-right corner to resize it.
- See which pane has focus, learn the main actions on an empty board, and refresh with F5.
- Keep both versions after a conflicting edit with Ctrl+G. Back up and restore the board from the command line without replacing existing files.
