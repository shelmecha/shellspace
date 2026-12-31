# Shellspace

Keep favorite folders on the left and sticky notes on the right. Open PowerShell in a project and return to the notes you left there.

## Start on Windows x64

Paste this line into PowerShell to install Shellspace for your account:

```powershell
irm https://github.com/shelmecha/shellspace/releases/latest/download/get.ps1 | iex
```

It downloads the newest version, checks it, adds Shellspace to the Start menu and makes `shellspace` work in new terminals. Remove it in **Settings → Apps**. Your notes stay.

To use the ZIP without installing: compare the ZIP's SHA-256 hash with the matching `.sha256` file from the release page. Run `Get-FileHash .\<downloaded-zip> -Algorithm SHA256` from PowerShell, replacing `<downloaded-zip>` with the real filename. If the hashes differ, download both files again before extracting.

Extract the ZIP. Open PowerShell in the extracted folder and run `.\Shellspace.exe` in a terminal at least 60 columns wide and 20 rows tall. The executable includes the app runtime. The app is unsigned. The browser demo stores its notes separately. Herdr and File Explorer integrations install from a source checkout.

**Updates.** When there is a new version, Shellspace asks **There's a new version. Download it?** Press **Ctrl+S** to download it, then close and reopen Shellspace. Your notes and folders stay as they are. **Esc** asks again after a day. To find out, Shellspace asks GitHub for the newest version number when it opens and once a day. It sends no notes, folder names or other data about you.

Shellspace is open source under the MIT license. See LICENSE.txt. The included libraries keep their own licenses. THIRD-PARTY-NOTICES.txt lists them and explains how to rebuild the app.

1. Press **F**. Paste a folder path or choose **Browse**. Add a label if you like. Press **Ctrl+S**.
2. Press **N** and type on the new sticky. Open **…** to pick a paper color. Press **Ctrl+S** to save.
3. Select a favorite with the arrows or a click. Press **O** to open a separate PowerShell there. Selection alone never launches a shell.

**Global board** holds notes that belong to no folder. Shellspace starts there on each launch. Select a favorite to see its notes again.

A **•** marks each favorite with saved notes. Press **J** to jump to the next one in the list. Press it again to keep going, wrapping to the first match after the last. On an empty board you can also click **Next favorite with notes**. This only changes the selection. Press **O** separately to open PowerShell.

Click a sticky to type in place. Click **X** to save and close the editor. Clicking another note, the board or **✓** also saves. **Esc** discards your changes. Use **Expand** or **Ctrl+E** for more writing space. **Shrink** or **Ctrl+E** returns the same draft to the board. Your selection and undo history follow you between views.

Select text and click **B**, **I**, **U** or **S** on the sticky to apply bold, italic, underline or strikethrough. The formatting marks stay visible so the text and cursor stay aligned. The paper color applies to the whole note.

A web address in a note shows as a short underlined name, such as `github · claude-code`. The note keeps the full address. Addresses that start with `https://`, `http://` or `www.` count as links. The name comes from the site and page. To choose it yourself, type `[name](address)`. **Ctrl+click** a link to open it in your default browser. A pasted address becomes short at once. While you type, it becomes short after the next space or line break. Copying a link copies its full address.

Press **F6** on the board for sticky note clipboard options. **Copy on highlight** copies selected text. **Paste on right-click** inserts text at the caret or replaces selected text while editing a note. Both start off. Press **Ctrl+S** to remember your choices for this profile. If the terminal intercepts right-clicks, its own mouse behavior takes precedence.

## Controls

| Action | Key or gesture |
| --- | --- |
| Switch panes, move, refresh | Tab, arrow keys, F5 |
| Launch the selected favorite | Enter in Favorites or O |
| Add, edit or remove a favorite | F, E, R |
| Color a favorite | Press E, then click a color, or Tab to **Color** and use the left and right arrow keys |
| Add a note | N |
| Edit a note | Click the sticky, press M, or press Enter in Notes |
| Pin a note to the top, or unpin it | P |
| Next favorite with notes | J |
| Reorder notes or favorites | Shift+arrow keys in either pane |
| Move a note | Drag its top row beside another note or onto a favorite |
| Enlarge or shrink the editor | Expand or Ctrl+E, then Shrink to return |
| Sticky note clipboard options | F6 on the board |
| Add or remove a bullet | Put the cursor on a line and click the list button |
| Delete a note | D |
| Resize a note | Drag its bottom-right corner. While editing, the size saves with the text. Otherwise, release to save. |
| Move between form controls | Tab or Shift+Tab |
| Open a link in a note | Ctrl+click |
| Save or confirm, cancel | Ctrl+S, Esc |
| Quit from the board | Q |

Pinned notes come first, newest pin on top, until you reorder them. A dragged note stays inside its group. Dropping a note on **Global board** removes it from its folder. To move a note past the cards on screen, use Shift+arrow keys.

Removing a favorite moves its notes to Global and leaves files on disk. Deleting a note is permanent. **Save before closing.** Esc discards edits. An interruption can lose unsaved text.

If another window changes the note or removes its folder, the editor stays open after a failed save. Press **Ctrl+G** when prompted to save your draft as a new Global note. The other window's saved version stays intact. Press Esc and then F5 only if you want to discard the draft and refresh.

If a folder moves, press **E** to update its path. If Browse is unavailable, paste the path. Shellspace uses PowerShell 7 in its standard installation location when available, then Windows PowerShell. The launched shell loads its normal profile.

## Pinned files and folders

Use these commands with `Shellspace.exe` in PowerShell. Results are JSON.

| Command | Effect |
| --- | --- |
| `--pins-list` | List all pins, including missing items |
| `--pins-add <path...>` | Pin one or more existing files or folders. Folders are also added to Favorites. |
| `--pins-remove <target>` | Unpin `folder:<id>`, `file:<id>` or a bare file ID. Notes in an unpinned folder move to Global. |
| `--pins-rename <target> <name>` | Rename a pinned folder (`folder:<id>`) |
| `--reveal <path>` | Open a folder or reveal a selected file in File Explorer |
| `--copy-path <path>` | Copy the path as text |

Pins return `key` (`folder:<id>` or `file:<id>`), `kind` and `noteCount`. Folders are one list shared by Favorites, Herdr, Explorer and the CLI. Files and folders share one saved order, so `--pins-list` can mix them. `ls` lists folders first.

`--board` prints pins and notes together. `--board <change>` runs one change, given as JSON, and prints the new board. The Herdr drawer uses it. For note text longer than a few thousand characters, save the JSON as `draft-<name>.json` beside the database and pass that file name. Shellspace deletes the file after it reads it.

Short commands print plain text:

| Command | Effect |
| --- | --- |
| `shellspace pin <path...>` | Pin folders and files |
| `shellspace ls` | List folders (with note counts) and files; missing items show `[Missing]` |
| `shellspace unpin <target>` | Unpin by `folder:<id>`, `file:<id>`, path or ID (an ID used by both a folder and a file is rejected as ambiguous) |

Quote paths that contain spaces. To use a separate profile, put `--data-root <dir>` before the command or set `SHELLSPACE_DATA_ROOT`. The executable creates its `Shellspace` data subdirectory there.

If you use Herdr Desktop, the install line asks if you want Shellspace there too. Type **1**. In Herdr, click the `+` beside **Spaces** to open a drawer on the left. If you use your own Herdr layout, first choose **main-editor** under **Settings → Look**. Click outside it or press Esc to close it. Choose **New space** to create a Herdr space without picking a pin. It starts in the current terminal's folder, or your home folder if no terminal is open. Use **+ Pin** to pin a folder or file, or choose **Type a path…** there to type or paste a full path. Click the **circled plus** beside a pinned folder to create a local Herdr space there. The row's buttons change to **Terminal**, **Claude Code** and **Codex**: click what the space should start with, or press Esc to go back. The pin icon beside them chooses which AI apps show, from the ones Herdr finds on your PC. To open a folder without pinning it, choose **+ Pin → Open folder…**. After **Type a path…**, the circled plus does the same and the check mark pins the path. Missing folders have a disabled button. Files have no space button. Drag a row to reorder the list. Click a folder's icon to choose its color, or its name to rename it. Right-click for the other actions. The Windows app shows the same order and colors.

The drawer also lists every sticky note under **Notes**, with its first line and folder. Click a row to edit the note in a card beside the drawer. Clicking away saves it and Esc discards the edit. Ctrl+click opens a link. Use **+ Note** to add one. Click the sticky-note icon to change the paper color. Pin a note to move it to the top. Drag a note to reorder it, or drop it on a folder to move it there. Drop it on **Notes** to move it to Global. Click its trash icon to delete it. The Windows app and the drawer share one board, so changes appear in both within a few seconds.

From a source checkout, run `npm run build` and `npm run build:explorer` before `./explorer/install.ps1` to add the optional Windows 11 **Save to Shellspace** context menu. Right-click a file, folder or folder background. If modern registration is unavailable, the command appears under **Show more options**. Run `./explorer/uninstall.ps1` to remove the menus. Unpinning a folder also removes it from Favorites; its notes move to Global.

## Backup and recovery

The default database is `%LOCALAPPDATA%\Shellspace\shellspace.sqlite3`. It contains folder paths and note text in plain form. Keep backups private. If you use a separate profile, use the same `--data-root` or `SHELLSPACE_DATA_ROOT` for backup and restore. The data folder is `Shellspace` inside that profile root.

From PowerShell in the extracted directory, save a snapshot to a **new** filename on a local NTFS volume.

```powershell
.\Shellspace.exe --backup "$HOME\Shellspace-backup.sqlite3"
```

To recover, close all Shellspace windows and the Herdr drawer. Wait for any pending changes to save and avoid using **Save to Shellspace** in File Explorer until you finish. In Explorer open `%LOCALAPPDATA%` (or your separate profile root) and rename the entire `Shellspace` folder to an unused name such as `Shellspace-before-restore`. Keep it until you verify the restored board. If no data folder exists, skip the rename. Restore only a trusted backup made with this command.

```powershell
.\Shellspace.exe --restore "$HOME\Shellspace-backup.sqlite3"
```

Open the app and check a favorite and note. Restore refuses to replace an existing database. To undo, close the app, move the restored folder aside, then rename the original folder back to `Shellspace`.

## Upgrade or remove Shellspace

An installed Shellspace asks when there is a new version and replaces itself. The drawer in Herdr asks too, and one press updates both. The steps below are for older versions and for the ZIP.

**Upgrading from 0.2.0-beta.1** — Keep a snapshot made with beta.1 before opening your board in a newer version. The older app rejects databases and backups containing the new drawer recovery table. Use the newer version for subsequent backups and restores. To roll back, restore your original snapshot into an empty profile with beta.1. It only contains changes up to the time of that snapshot.

Close older source builds too. If you use Herdr, finish pending saves and close the drawer. Avoid running two versions against one profile.

1. Save any open drafts, close the app with **Q** and close the Herdr drawer if you use it. Make a snapshot with `--backup` after any pending changes have saved.
2. Paste the install line again, or verify and extract the new ZIP into a fresh folder. Keep the older copy and snapshot until you check the new version.
3. Run the new executable. It opens the same profile when launched with the same data root. Select a saved favorite and verify its notes before removing the old folder.

To remove Shellspace, open **Settings → Apps**. This also takes its button and drawer out of Herdr. If you use the ZIP, close the app and delete the extracted copy. Your data folder stays in place. Use the Explorer uninstall script separately if you installed those menus. If you added the Herdr integration, restore the affected layout and mods from your pre-install backup, preserving any later edits you need. Keep a private backup before removing any profile data.

## Verify or report a problem

Compare `Get-FileHash .\Shellspace.exe -Algorithm SHA256` with `SHA256SUMS.txt` in the ZIP. For feedback, open a [GitHub issue](https://github.com/shelmecha/shellspace/issues/new/choose). Include the output of `.\Shellspace.exe --version`, Windows and terminal versions, terminal dimensions, steps, and expected and actual behavior. Describe whether you used the ZIP, a source build, the browser demo, Herdr or the Explorer menu.

Issues are public. Replace private paths and notes with sample data and review screenshots and error text before attaching them. Keep the database, backups and full board exports private.
