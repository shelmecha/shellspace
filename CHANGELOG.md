# Changelog

## [0.2.0] - 2026-12-31

- This is the first release without the beta label. Boards from 0.2.0-beta.2 open as they are.
- Shellspace is now open source under the [MIT license](https://github.com/shelmecha/shellspace/blob/main/LICENSE). You can use, change and share it. The ZIP includes `LICENSE.txt` in place of the beta terms.
- Install Shellspace by pasting one line into PowerShell. It adds Shellspace to the Start menu, makes the `shellspace` command work and lists the app in **Settings → Apps**. The app now has its own icon.
- The Windows app now tells you when there is a new version and asks if you want to download it. One press puts it in place, and it is there the next time you open Shellspace. **Later** asks again after a day.
- The install line can also add Shellspace to Herdr Desktop. It asks only if you have Herdr, and you no longer need Git or Node.js for it. The drawer in Herdr asks about new versions too, and one press updates both.
- Removing Shellspace in **Settings → Apps** also takes its button and drawer out of Herdr.
- Choose a folder's color in the Windows app when you add or edit a favorite. The Herdr drawer shows the same color.
- Choose what a new Herdr space starts with. Click the circled plus beside a folder in the Herdr drawer, then **Terminal**, **Claude Code** or **Codex**. The pin icon there chooses which installed AI apps show.
- Open a folder in Herdr without pinning it. Choose **+ Pin → Open folder…**, or type a path and click the circled plus.
- Highlight the keys in the Windows app's top row, like the ones in the bottom row. The reorder hint now shows from 80 columns.
- Fix the board getting stuck when a terminal does not report dragging and you let go of a note's corner outside the note.
- Fix building the Explorer menu on PCs where Windows does not run programs from the current folder by name.

## [0.2.0-beta.2] - 2026-12-29

- Find project notes after reopening Shellspace. A dot marks favorites with notes. Press **J** to skip empty folders, or click **Next favorite with notes** on an empty board.

- Before upgrading, keep a beta.1 backup for rollback. Beta.1 cannot read backups containing the new drawer recovery table.
- Track each new drawer note separately so retrying a save cannot replace a different note containing the same text.
- Keep pending changes from the Herdr drawer until the database has committed them. Reopening after an interruption can finish the save without duplicating it.
- Show web addresses in sticky notes as short underlined names, in the Windows app and the Herdr drawer. Ctrl+click opens a link in the browser. Type `[name](address)` to choose the name. The note keeps the full address.
- Edit sticky notes in the Herdr drawer. **Notes** lists each note's first line and folder below the pins. Click one to edit it in a card beside the drawer. Add, recolor, pin, drag and delete notes there too.
- Share one board between Herdr and the Windows app: notes, pins, order and folder colors. Changes in one appear in the other by themselves.
- Pin a note with **P** in the Windows app. Reorder notes and favorites with Shift+arrow keys, or drag a note by its top row. Drop it on a favorite to move it there.
- Replace the **F5 Refresh** button in the Windows app with **P Pin**. The F5 key still works, and changes from other windows now appear by themselves.
- Favorites now follow the shared order, newest first until you move one. They were listed oldest first.
- Add `--board` to read the whole board or make one change as JSON.
- Make the Herdr drawer lighter and more see-through, with finer grain and no shadow. Its color follows the Herdr theme.
- Slide the Herdr drawer out when it closes, and make its slide-in easier to see.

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
