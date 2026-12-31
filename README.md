<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-dark.png">
    <img alt="Shellspace: sticky notes that follow your folders" src="docs/banner-light.png" width="100%">
  </picture>
</p>

<p align="center">Pick a project, see what you left there, and open PowerShell in the right directory.</p>

<p align="center">
  <a href="https://github.com/shelmecha/shellspace/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/shelmecha/shellspace?include_prereleases&amp;label=release"></a>
  <a href="https://github.com/shelmecha/shellspace/actions/workflows/test.yml"><img alt="Windows checks" src="https://github.com/shelmecha/shellspace/actions/workflows/test.yml/badge.svg?branch=main"></a>
  <img alt="Platform: Windows x64" src="https://img.shields.io/badge/platform-Windows%20x64-0078d4">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-6f42c1"></a>
</p>

<p align="center">
  <a href="https://shelmecha.github.io/shellspace/"><strong>Try it in your browser</strong></a> &nbsp;·&nbsp;
  <a href="#quick-start"><strong>Install on Windows</strong></a> &nbsp;·&nbsp;
  <a href="#herdr-desktop"><strong>Use it in Herdr</strong></a>
</p>

![Click a Studio sticky, add a time, choose mint, then save with X and return to the folder.](docs/tour.gif)

- **Pin your project folders** and keep sticky notes with each one.
- **Open PowerShell in the right folder** with one key.
- **Your notes stay on your PC.** No account needed.

## Choose how to use it

| You want to | Go to |
| --- | --- |
| Try it without installing | [Browser demo](https://shelmecha.github.io/shellspace/) |
| Use it in a terminal (Command Prompt, PowerShell) | [Windows app](#quick-start) |
| Use it inside Herdr Desktop | [Herdr drawer](#herdr-desktop) |
| Let your AI agent set it up | [Copy a prompt](#ask-your-ai-agent) |

The Windows app and the Herdr drawer share the same notes. The browser demo keeps its own.

## Quick start

1. Press the <kbd>Windows</kbd> key, type **powershell** and press <kbd>Enter</kbd>. A window opens.
2. Copy this line, paste it there with <kbd>Ctrl</kbd> + <kbd>V</kbd> and press <kbd>Enter</kbd>:

   ```powershell
   irm https://github.com/shelmecha/shellspace/releases/latest/download/get.ps1 | iex
   ```

3. Shellspace opens by itself. Next time, open it from the Start menu.
4. Press <kbd>F</kbd> to add a folder, <kbd>N</kbd> to write a note and <kbd>O</kbd> to open PowerShell there.

![Press the Windows key, type powershell and press Enter. Paste one line and Shellspace installs and opens. When a new version comes out, it asks. Press Download, reopen it, and your notes are still there.](docs/install.gif)

- **You need the line only once.** When there is a new version, Shellspace asks. Press **Download**.
- **Using Herdr Desktop?** The installer asks if you want Shellspace there too. Type **1**.
- **To remove it,** open **Settings → Apps**. Your notes stay.

The line downloads the newest version, checks it and installs it for your account only.

> [!WARNING]
> **Coming from 0.2.0-beta.1?** [Back up your notes](docs/guide.md#upgrade-or-remove-shellspace) with beta.1 first. It cannot open them after a newer version has used them.

<details>
<summary><strong>Use the ZIP instead</strong></summary>

1. [Download the ZIP](https://github.com/shelmecha/shellspace/releases/download/v0.2.0/Shellspace-0.2.0-windows-x64.zip) and extract it.
2. Open a terminal in the extracted folder and run `.\Shellspace.exe`.

The app is unsigned, so Windows may warn you when you open a downloaded copy. To check the download first, compare the output of `Get-FileHash .\Shellspace-0.2.0-windows-x64.zip` with its [SHA-256 file](https://github.com/shelmecha/shellspace/releases/download/v0.2.0/Shellspace-0.2.0-windows-x64.zip.sha256).

</details>

## Keyboard and mouse

| Action | Shortcut |
| --- | --- |
| Add a folder | <kbd>F</kbd> |
| Write a note | <kbd>N</kbd> |
| Open PowerShell in the folder | <kbd>O</kbd> |
| Jump to the next folder with notes | <kbd>J</kbd> |
| Save · cancel | <kbd>Ctrl</kbd> + <kbd>S</kbd> · <kbd>Esc</kbd> |
| Quit | <kbd>Q</kbd> |

<details>
<summary><strong>All controls</strong></summary>

| Action | Shortcut |
| --- | --- |
| Switch panes and move | <kbd>Tab</kbd> then arrow keys, or click |
| Open a folder in PowerShell | <kbd>Enter</kbd> in Favorites or <kbd>O</kbd> |
| Add, edit or remove a favorite | <kbd>F</kbd> · <kbd>E</kbd> · <kbd>R</kbd> |
| Color a favorite | <kbd>E</kbd>, then pick a color |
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

</details>

<details>
<summary><strong>Write, format and resize notes</strong></summary>

- **Edit:** click a note and type where you clicked.
- **Format:** use the buttons on the bottom row. Pick a paper color from **…**.
- **Save:** click away, **✓** or **X**. <kbd>Esc</kbd> discards the change.
- **Resize:** drag the bottom-right corner, or press <kbd>Ctrl</kbd> + <kbd>E</kbd> for a larger editor.
- **Global board:** use it for notes that do not belong to one folder.
- **Terminal size:** at least 60 columns wide and 20 rows tall.

</details>

<details>
<summary><strong>Links, copy and paste</strong></summary>

- **Links:** web addresses show as short names, such as `github · claude-code`. The note keeps the full address.
- **Open a link:** hold <kbd>Ctrl</kbd> and click it.
- **Name a link yourself:** type `[name](address)`.
- **Copy on highlight and paste on right-click:** press <kbd>F6</kbd> to turn them on. Both start off. Your terminal must pass mouse clicks to Shellspace.

</details>

<details>
<summary><strong>Terminals that work</strong></summary>

| Terminal | Write and save | Mouse |
| --- | --- | --- |
| VS Code terminal | Yes | Click and resize |
| WezTerm | Yes | Click and resize |
| Alacritty | Yes | Click and resize |
| Git Bash window (mintty) | Yes | Click and resize |
| Command Prompt window | Yes | Click. Resizing was not checked. |
| Windows Terminal | Yes | Not checked by this test |

Checked on Windows 11 on 30 December 2026 with a build of the next version. Using another one? [Tell us how it went](https://github.com/shelmecha/shellspace/issues/new/choose).

</details>

## Herdr Desktop

Shellspace opens from the **+** beside **Spaces**.

![Click the plus beside Spaces to open the Shellspace drawer, open the Garden note, add a line, then click away to save and close.](docs/herdr.gif)

1. Install [Herdr Desktop](https://herdr.dev) and open it once.
2. Paste the [install line](#quick-start) and type **1** when it asks. Already have Shellspace? Paste the line again.
3. In Herdr, click the **+** beside **Spaces**. Click outside the drawer to close it.

When there is a new version, the drawer asks too. One press updates the app and the drawer.

> [!NOTE]
> Made your own Herdr layout? The installer leaves it on. To see the **+**, open **Settings → Look** and choose **main-editor**.

<details>
<summary><strong>Pin folders and files</strong></summary>

- **Pin something:** choose **+ Pin**, then browse or choose **Type a path…**.
- **Start a Herdr space in a folder:** click its **circled plus**, then **Terminal**, **Claude Code** or **Codex**.
- **Choose your AI apps:** click the **pin** icon beside them. It lists the ones installed on your PC.
- **Open a folder without pinning it:** choose **+ Pin → Open folder…**.
- **Start a blank space:** choose **New space** at the top.
- **Reorder:** drag a row.
- **Change the color or name:** click the folder's icon or its name.
- **Unpin a folder:** its notes move to Global. The folder stays on your disk.
- **More actions:** right-click a row. There are also [commands for the terminal](docs/guide.md#pinned-files-and-folders).

Pinned folders are the same list as Favorites in the Windows app.

</details>

<details>
<summary><strong>Use sticky notes in the drawer</strong></summary>

- **Open a note:** click its row. It opens as a card to the right of the drawer, ready to type. Clicking away or opening another note saves it. <kbd>Esc</kbd> discards the edit.
- **Open a link in a note:** hold <kbd>Ctrl</kbd> and click its underlined name.
- **Add a note:** choose **+ Note**, or right-click a folder and choose **New note here**.
- **Change the paper color:** click the sticky-note icon.
- **Pin a note:** use the pin on its row. Pinned notes stay at the top, newest pin first.
- **Move a note:** drag it to reorder, or drop it on a folder. Drop it on **Notes** to move it to Global.
- **Delete a note:** click the trash icon, or right-click the row. Shellspace asks first.

If the same note changed in the Windows app, the card offers **Save as a copy** or **Discard mine**.

</details>

<details>
<summary><strong>What the installer changes, and how to undo it</strong></summary>

- It changes `layouts/main-editor.json`, `mods/shellspace` and `mods/sheet-side-editor` in Herdr's folder. It may also clean up an older version in `mods/sheet-tabs-editor`.
- It switches Herdr from its own layout to **main-editor**, a copy with the **+** button.
- The first install keeps your earlier files in `shellspace-backup` in the same folder.
- **To undo it:** remove Shellspace in **Settings → Apps**. That takes the **+** and the drawer out of Herdr. You can switch back to your earlier layout in **Settings → Look**.

</details>

## Ask your AI agent

Paste a prompt into Claude Code, Codex or another agent that can run commands on your PC. Read each command before you approve it.

<details>
<summary><strong>Prompt for the Herdr drawer</strong></summary>

```text
Install Shellspace and its drawer in my Herdr Desktop from https://github.com/shelmecha/shellspace.
Read "Quick start" and "Herdr Desktop" in its README first.
Read get.ps1 from the newest release and tell me what it does.
Set $env:SHELLSPACE_HERDR = 'yes' in the same PowerShell session, then run it.
Check that the + beside Spaces opens Shellspace.
Do not change anything else.
```

</details>

<details>
<summary><strong>Prompt for the Windows app</strong></summary>

```text
Set up the Shellspace Windows app from https://github.com/shelmecha/shellspace/releases.
Read "Quick start" in its README first.
Read get.ps1 from the newest release, tell me what it does, then run it.
Tell me how to open Shellspace.
Do not turn off any Windows security warning for me.
```

</details>

## Your notes

- They are saved in a file on your PC and are not encrypted.
- Removing a folder from Shellspace moves its notes to Global. The folder stays on your disk.
- [Back up, restore or move your notes](docs/guide.md#backup-and-recovery)

> [!CAUTION]
> Deleting a note is permanent.

## More ways to install

### Save from File Explorer (build from source)

<details>
<summary><strong>Add “Save to Shellspace” to the right-click menu</strong></summary>

You need Windows 11, Visual Studio C++ Build Tools and the Windows SDK.

1. [Set up the source](#run-from-source).
2. Build and install the menu:

   ```powershell
   npm run build
   npm run build:explorer
   ./explorer/install.ps1
   ```

3. Right-click a file or folder and choose **Save to Shellspace**. It may be under **Show more options**.

To remove it, run `./explorer/uninstall.ps1`. Add `-Clean` to remove its installed files too. To skip the new Windows 11 menu, install with `-SkipAppx`.

</details>

### Run from source

<details>
<summary><strong>Run, test or build the app</strong></summary>

You need Windows x64, Git and Node.js 26.4 or newer.

```powershell
git clone https://github.com/shelmecha/shellspace.git
cd shellspace
npm ci
npm start
```

To use the drawer from this folder, run `powershell -ExecutionPolicy Bypass -File .\herdr\install.ps1`. It updates with Git and does not ask about new versions.

| Command | Result |
| --- | --- |
| `npm test` | Type checks and isolated tests for the board, editor, storage and Windows integration |
| `npm run build` | Standalone executable, Windows ZIP and SHA-256 checksum in `dist` |
| `npm run build:explorer` | Compile the optional Explorer DLL and helper and generate the manifest and icons |
| `npm run release` | Build the app and Explorer integration, run tests, extract the ZIP and verify checksums, backup and restore |

Shellspace uses OpenTUI, Bun and SQLite. `npm run release` does not upload anything.

</details>

## Want to help?

Shellspace is open source, and you do not need to write code to help.

- **Try it** and [tell us what confused you](https://github.com/shelmecha/shellspace/issues/new/choose).
- **Fix something small** and open a pull request. [Contributing](CONTRIBUTING.md) has the steps.
- **Have a bigger idea?** [Open an issue](https://github.com/shelmecha/shellspace/issues/new/choose) first so we can talk about it.

## Help

- [Report a bug or suggest an idea](https://github.com/shelmecha/shellspace/issues/new/choose). Issues are public, so leave out private paths and notes.
- [Report a security problem privately](SECURITY.md)
- [Offline guide](docs/guide.md) · [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE). Use it, change it and share it. Included libraries keep their own licenses.
