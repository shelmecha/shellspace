<h1 align="center">Shellspace</h1>

<p align="center"><strong>Sticky notes that follow your folders.</strong><br>
Pick a project, see what you left there, and open PowerShell in the right directory.</p>

<p align="center">
  <a href="#quick-start">Quick start</a> &nbsp;·&nbsp;
  <a href="#keyboard-and-mouse">Controls</a> &nbsp;·&nbsp;
  <a href="docs/guide.md">Backup &amp; recovery</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

![Shellspace switches to Studio, saves a mint note, resizes it by dragging, then reopens the project with the note intact.](docs/tour.gif)

<p align="center"><sub>14-second tour with sample data &nbsp;·&nbsp; <a href="docs/board.png">Static board example</a> &nbsp;·&nbsp; Windows x64 beta</sub></p>

## Quick start

Use **Windows x64** with Git and Node.js 26.4 or newer. Open a terminal at least 60 columns wide and 20 rows tall.

```powershell
git clone https://github.com/shelmecha/shellspace.git
cd shellspace
npm ci
npm start
```

Already have a packaged build? Extract the ZIP and run **Shellspace.exe**. The standalone app includes its runtime.

### Try it in a minute

1. **Save a folder.** Press <kbd>F</kbd>, paste its path or choose **Browse**, then press <kbd>Ctrl</kbd> + <kbd>S</kbd>.
2. **Leave yourself a note.** Press <kbd>N</kbd>, type a reminder, choose a color, and press <kbd>Ctrl</kbd> + <kbd>S</kbd>. Drag the bottom-right corner to resize it.
3. **Get back to work.** Press <kbd>O</kbd> to launch PowerShell in that folder. Next time you open Shellspace, select the same favorite to see your note again.

The **Global board** is your starting point. Use it for reminders that belong everywhere. Selecting a folder switches boards without launching anything.

## Keyboard and mouse

| Action | Shortcut |
| --- | --- |
| Switch panes and move | <kbd>Tab</kbd> then arrow keys, or click |
| Open a folder in PowerShell | <kbd>Enter</kbd> in Favorites or <kbd>O</kbd> |
| Add, edit or remove a favorite | <kbd>F</kbd> · <kbd>E</kbd> · <kbd>R</kbd> |
| Add, edit or delete a note | <kbd>N</kbd> · <kbd>M</kbd> · <kbd>D</kbd> |
| Save or confirm · cancel | <kbd>Ctrl</kbd> + <kbd>S</kbd> · <kbd>Esc</kbd> |
| Refresh · quit the board | <kbd>F5</kbd> · <kbd>Q</kbd> |

## Your notes stay local

Shellspace uses SQLite. Removing a favorite moves its notes to Global and leaves the folder on disk. Deleting a note is permanent.

If two windows edit the same note, the second save keeps the draft open. Press <kbd>Ctrl</kbd> + <kbd>G</kbd> when prompted to save it as a new Global note. [See the storage and recovery guide](docs/guide.md).

<details>
<summary><strong>Build a portable ZIP or run the tests</strong></summary>

The interface uses OpenTUI. The pinned Bun runtime handles SQLite and compiles the Windows executable.

| Command | Result |
| --- | --- |
| `npm test` | Type checks and isolated tests for the board, editor, storage and Windows integration |
| `npm run build` | Standalone executable, Windows ZIP and SHA-256 checksum in `dist` |
| `npm run release` | Test, build, extract, verify checksums and exercise backup and restore locally |

The beta is unsigned. The release command does not upload anything.

</details>
