<h1 align="center">Shellspace</h1>

<p align="center"><strong>Sticky notes that follow your folders.</strong><br>
Pick a project, see what you left there, and open PowerShell in the right directory.</p>

<p align="center">
  <a href="https://github.com/shelmecha/shellspace/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/shelmecha/shellspace?include_prereleases&amp;label=release"></a>
  <a href="https://github.com/shelmecha/shellspace/actions/workflows/test.yml"><img alt="Windows checks" src="https://github.com/shelmecha/shellspace/actions/workflows/test.yml/badge.svg?branch=main"></a>
  <img alt="Platform: Windows x64" src="https://img.shields.io/badge/platform-Windows%20x64-0078d4">
  <a href="BETA-TERMS.md"><img alt="Beta terms: free for personal and work use" src="https://img.shields.io/badge/beta%20terms-free%20to%20use-6f42c1"></a>
</p>

<p align="center">
  <a href="https://shelmecha.github.io/shellspace/"><strong>Try it in your browser</strong></a> &nbsp;·&nbsp;
  <a href="https://github.com/shelmecha/shellspace/releases/download/v0.2.0-beta.2/Shellspace-0.2.0-beta.2-windows-x64.zip"><strong>Download for Windows x64</strong></a> &nbsp;·&nbsp;
  <a href="#choose-how-to-use-it">Ways to use it</a> &nbsp;·&nbsp;
  <a href="#keyboard-and-mouse">Controls</a> &nbsp;·&nbsp;
  <a href="docs/guide.md">Backup &amp; recovery</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

![Click a Studio sticky, add a time, choose mint, then save with X and return to the folder.](docs/tour.gif)

[Still image](docs/board.png) · [Watch with playback controls](https://shelvialferez.com/projects/shellspace)

In the [browser demo](https://shelmecha.github.io/shellspace/), choose **+ Folder** to create a board. Use **···** beside its name to rename or remove it. Removing a folder moves its notes to Global. **Expand** and **Shrink** keep your draft in the same editor. Press **?** for shortcuts.

Browser notes stay in this browser profile. Clearing site data or resetting the demo removes them. Use the Windows app for folders on disk and PowerShell. The browser demo and Windows app keep separate boards.

## Choose how to use it

| You want to | Go to |
| --- | --- |
| Try it without installing anything | [Browser demo](https://shelmecha.github.io/shellspace/) |
| Use it in a terminal, such as Windows Terminal, PowerShell or Command Prompt | [Windows app](#quick-start) |
| Open it inside Herdr Desktop | [Herdr drawer](#herdr-desktop) |
| Let your AI agent set it up | [Copy a prompt](#ask-your-ai-agent) |

The Windows app and the Herdr drawer share one board. The browser demo keeps its own.

## Quick start

**[Download the Windows x64 ZIP](https://github.com/shelmecha/shellspace/releases/download/v0.2.0-beta.2/Shellspace-0.2.0-beta.2-windows-x64.zip)** · [SHA-256](https://github.com/shelmecha/shellspace/releases/download/v0.2.0-beta.2/Shellspace-0.2.0-beta.2-windows-x64.zip.sha256) · [Release notes](https://github.com/shelmecha/shellspace/releases/tag/v0.2.0-beta.2)

This unsigned, portable beta includes its runtime. The ZIP contains the standalone app. Herdr and File Explorer integrations are optional and install separately from a source checkout. See [beta terms](https://github.com/shelmecha/shellspace/blob/v0.2.0-beta.2/BETA-TERMS.md) for permitted use.

1. Download the ZIP and its `.sha256` file to the same folder. Open PowerShell there to check the download.

   ```powershell
   Get-FileHash .\Shellspace-0.2.0-beta.2-windows-x64.zip -Algorithm SHA256
   Get-Content .\Shellspace-0.2.0-beta.2-windows-x64.zip.sha256
   ```

2. Compare the 64-character hashes. If they differ, download both files again from the same release page and repeat the check.
3. Extract the ZIP. Open PowerShell in the extracted folder, use a terminal at least 60 columns wide and 20 rows tall, and run `.\Shellspace.exe`.

### Try it in a minute

1. **Save a folder.** Press <kbd>F</kbd>, paste its path or choose **Browse**, then press <kbd>Ctrl</kbd> + <kbd>S</kbd>.
2. **Leave yourself a note.** Press <kbd>N</kbd>, type a reminder, choose a color, and press <kbd>Ctrl</kbd> + <kbd>S</kbd>. Drag the bottom-right corner to resize it.
3. **Get back to work.** Press <kbd>O</kbd> to launch PowerShell in that folder. When you reopen Shellspace, select the same favorite to see your note again.

The **Global board** is your starting point. Use it for reminders that belong everywhere. Selecting a folder switches boards without launching anything.

Click a sticky and type right where you clicked. Format text on the bottom row or pick a paper color from **…**. Click **X** to save and close the editor. Clicking away or choosing **✓** also saves. **Esc** discards the draft. **Ctrl+E** toggles between the sticky and a larger editor. You can also click **Expand** or **Shrink**.

A web address in a note shows as a short underlined name, such as `github · claude-code`. The note keeps the full address. Hold <kbd>Ctrl</kbd> and click a link to open it in your browser. To choose the name yourself, type `[name](address)`. This works the same in the Herdr drawer.

Press **F6** on the board to configure **Copy on highlight** and **Paste on right-click**. Turn on either or both and press **Ctrl+S**. Both start off. While editing a note, right-click to insert clipboard text at the caret or replace selected text. Your terminal must pass mouse clicks to Shellspace.

## Run from source

**Before upgrading from beta.1**, close all Shellspace windows and the Herdr drawer and [back up your board](docs/guide.md#upgrade-or-remove-shellspace) using the old version. After the first open in beta.2, use beta.2 for backups and restores. Keep the original snapshot for rollback.

Use Windows x64 with Git and Node.js 26.4 or newer.

```powershell
git clone https://github.com/shelmecha/shellspace.git
cd shellspace
npm ci
npm start
```

The source may include changes that are not in the download yet. See the [changelog](CHANGELOG.md).

## Keyboard and mouse

| Action | Shortcut |
| --- | --- |
| Switch panes and move | <kbd>Tab</kbd> then arrow keys, or click |
| Open a folder in PowerShell | <kbd>Enter</kbd> in Favorites or <kbd>O</kbd> |
| Add, edit or remove a favorite | <kbd>F</kbd> · <kbd>E</kbd> · <kbd>R</kbd> |
| Add, edit or delete a note | <kbd>N</kbd> · <kbd>M</kbd> or <kbd>Enter</kbd> in Notes · <kbd>D</kbd> |
| Pin a note to the top, or unpin it | <kbd>P</kbd> |
| Reorder notes or favorites | <kbd>Shift</kbd> + arrow keys in either pane |
| Move a note | Drag its top row beside another note or onto a favorite |
| Enlarge a note while editing | Click Expand or press <kbd>Ctrl</kbd> + <kbd>E</kbd> |
| Sticky note clipboard options | <kbd>F6</kbd> on the board |
| Open a link in a note | <kbd>Ctrl</kbd> + click |
| Save or confirm · cancel | <kbd>Ctrl</kbd> + <kbd>S</kbd> · <kbd>Esc</kbd> |
| Next favorite with notes (•) | <kbd>J</kbd> skips empty folders and wraps to the first match |
| Refresh · quit the board | <kbd>F5</kbd> · <kbd>Q</kbd> |

## Herdr Desktop

Shellspace opens as a drawer from the **+** beside **Spaces**. Your pinned folders and files are at the top and your sticky notes are below.

![Click the plus beside Spaces to open the Shellspace drawer, open the Garden note, add a line, then click away to save and close.](docs/herdr.gif)

### Install the drawer

You need Windows, [Herdr Desktop](https://herdr.dev), Git and Node.js 22.5 or newer.

1. **Back up your Herdr layouts and mods.** The installer changes `layouts/main-editor.json`, `mods/shellspace` and `mods/sheet-side-editor`. It may also clean up an older version in `mods/sheet-tabs-editor`.

   ```powershell
   New-Item -ItemType Directory "$HOME\herdr-backup"
   Copy-Item "$HOME\.config\herdr-app\layouts", "$HOME\.config\herdr-app\mods" "$HOME\herdr-backup" -Recurse
   ```

   If you set `HERDR_APP_HOME` or `XDG_CONFIG_HOME`, use that folder instead.

2. **Download and install.**

   ```powershell
   git clone https://github.com/shelmecha/shellspace.git
   cd shellspace
   powershell -ExecutionPolicy Bypass -File .\herdr\install.ps1
   ```

3. **Switch the layout.** In Herdr, open **Settings → Look** and choose **main-editor**, or press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>L</kbd> until it appears. Skip this if you already use it.
4. **Open Shellspace.** Click the **+** beside **Spaces**. Click outside the drawer or press <kbd>Esc</kbd> to close it.

Already using the beta.1 Windows app? [Back up your board](docs/guide.md#upgrade-or-remove-shellspace) with it first. Beta.1 may not open the board after you use this drawer.

To remove the drawer, switch back to your earlier layout and restore the backup from step 1.

### Use the drawer

Choose **New space** at the top to create a space without picking a pin. It starts in the current terminal's folder, or your home folder if no terminal is open. The drawer then closes. `Ctrl+Shift+N` and the tab bar `+` menu also create one.

The drawer keeps one list across spaces. Use **+ Pin** to pin a folder or file. Choose **Type a path…** there to type or paste a full path instead of browsing. Click the **circled plus** on a pinned folder to create a new local Herdr space in that folder. You can also open a folder or reveal a file in File Explorer, copy its path or unpin it. Drag a row to reorder the list. Click a folder's icon to choose its color, or its name to rename it. Right-click for the other actions. The Windows app shows the same order and colors. The drawer's corners follow the corners in your Herdr layout. Missing items stay listed until you unpin them. Pinned folders and Favorites are the same list. Unpinning a folder moves its notes to Global. The CLI offers `shellspace pin`, `ls` and `unpin`.

The installer uses `dist/Shellspace.exe` when built. Otherwise the window uses Node.js 22.5+ with its built-in SQLite module. See the [offline guide](docs/guide.md#pinned-files-and-folders) for the headless commands.

### Sticky notes in the Herdr drawer

The drawer lists every sticky note under **Notes**, below the pins. Each row shows a sticky-note icon in the paper color, the note's first line and its folder. Both versions use the same board, so a change in one appears in the other within a few seconds.

- **Open a note:** click its row. It opens as a card to the right of the drawer, ready to type. Clicking away or opening another note saves it. <kbd>Esc</kbd> discards the edit.
- **Open a link in a note:** hold <kbd>Ctrl</kbd> and click its underlined name.
- **Add a note:** choose **+ Note**, or right-click a folder and choose **New note here**.
- **Change the paper color:** click the sticky-note icon.
- **Pin a note:** use the pin on its row. Pinned notes stay at the top, newest pin first.
- **Move a note:** drag it to reorder, or drop it on a folder. Drop it on **Notes** to move it to Global.
- **Delete a note:** click the trash icon, or right-click the row. Shellspace asks first.

If the same note changed in the Windows app, the card stays open and offers **Save as a copy** or **Discard mine**.

## Ask your AI agent

Paste one of these into Claude Code, Codex or another agent that can run commands on your PC. Read each command before you approve it.

**Herdr drawer**

```text
Install the Shellspace drawer in my Herdr Desktop from https://github.com/shelmecha/shellspace.
Read "Herdr Desktop" in its README first and check the requirements.
Back up my Herdr layouts and mods, and my Shellspace board if I have one.
Run herdr/install.ps1 and switch Herdr to the main-editor layout.
Check that the + beside Spaces opens Shellspace, then tell me where the backup is.
Do not change anything else.
```

**Windows app**

```text
Set up the Shellspace Windows app from https://github.com/shelmecha/shellspace/releases.
Read "Quick start" in its README first.
Download the newest Windows x64 ZIP and its .sha256 file, and stop if the checksum does not match.
Extract it to a new folder and tell me how to open it.
Do not turn off any Windows security warning for me.
```

## Save from File Explorer (build from source)

On Windows 11, build from this checkout with `npm run build` and `npm run build:explorer`, then run `./explorer/install.ps1`. Right-click a file, folder or folder background and choose **Save to Shellspace**. Use **Show more options** if Windows cannot register the modern menu, or use `-SkipAppx` to skip modern registration. Run `./explorer/uninstall.ps1` to remove the menus, or add `-Clean` to remove the installed binaries and assets. The native build uses Visual Studio C++ Build Tools and the Windows SDK. [Microsoft Explorer context menu documentation](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/integrate-packaged-app-with-file-explorer)

## Your notes stay local

Shellspace uses SQLite. Removing a favorite moves its notes to Global and leaves the folder on disk. Deleting a note is permanent.

If a second save conflicts with a change in another window, the editor keeps the draft open. Press <kbd>Ctrl</kbd> + <kbd>G</kbd> when prompted to save it as a new Global note. See [backup and recovery](docs/guide.md#backup-and-recovery) and [upgrading and removing Shellspace](docs/guide.md#upgrade-or-remove-shellspace).

## Feedback

Use [GitHub Issues](https://github.com/shelmecha/shellspace/issues/new/choose) for bugs or feature requests. Include the Shellspace version and simple steps using sample paths and notes. Issues are public. Remove personal information from text and screenshots and keep database files private. Report security problems [privately](SECURITY.md). See [reporting a problem](docs/guide.md#verify-or-report-a-problem).

<details>
<summary><strong>Build a portable ZIP or run the tests</strong></summary>

The interface uses OpenTUI. The pinned Bun runtime handles SQLite and compiles the Windows executable.

| Command | Result |
| --- | --- |
| `npm test` | Type checks and isolated tests for the board, editor, storage and Windows integration |
| `npm run build` | Standalone executable, Windows ZIP and SHA-256 checksum in `dist` |
| `npm run build:explorer` | Compile the optional Explorer DLL and helper and generate the manifest and icons |
| `npm run release` | Build the app and Explorer integration, run tests, extract the ZIP and verify checksums, backup and restore |

The beta is unsigned. The release command does not upload anything.

</details>
