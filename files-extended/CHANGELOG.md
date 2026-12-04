# Changelog

Every change people using the mod would notice. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html), tagged `files-extended/vX.Y.Z`.

## [Unreleased]

### Added

- Block prop `"bare": true` draws the panel without its border, corners and background, as Herdr's own Files panel in its new `main` layout (Herdr 0.1.19).

### Changed

- Based on Herdr 0.1.20's Files panel: refreshes stop while Herdr's window isn't focused and catch up when you come back, and a repository with a slow `git status` is checked less often, so big repositories cost far less CPU.
- Herdr's own preview, shown when Cria file preview isn't installed, uses your terminal font size.

### Fixed

- Moving to another folder stops watching the last one. Before, each folder left a watch open, and past Herdr's limit of 64 the panel no longer refreshed on changes.
- On Windows with Herdr running your terminals in WSL, the panel lists folders and runs its menu with Linux's commands, instead of PowerShell, which failed there.

## [0.2.0] - 2026-12-02

### Security

- Git marks show in a repository once you click **Trust** in the bar at the top of the panel: `git status` runs programs the repository's own settings name, and a downloaded folder can bring its own. Finding the repository runs none of them.
- Open in editor with no `$VISUAL` or `$EDITOR` opens the file in TextEdit on macOS and Notepad on Windows, never in its default app, which could run a script. On Linux it asks you to set `$EDITOR`.
- On Windows, Open in editor refuses a path holding a double quote.
- On Windows, `git` doesn't run when the folder's git data names another computer, since Windows would offer it your credentials.
- On Windows, Delete, Move to Recycle Bin, Rename and Move refuse a name ending in a dot or a space, because Windows would act on the item without them.

## [0.1.0] - 2026-11-13

### Added

- Herdr's Files panel with an icon for each kind of file, in your theme's colors (`"icon_colors": false` makes them one color), and a right-click menu: New file and New folder, Open in editor, Open with default app, Reveal, Open in terminal, Cut, Copy, Duplicate and Paste, Copy name, path and relative path, Rename, Move to Trash, Delete (asking first), Expand all, Fold folder and Collapse all.
- A click on a file opens it in cria-file-preview when you have it, in a new tab or a split (`"open"`), and brings forward a preview already showing it; the tree stays on its folder. Without cria-file-preview, Herdr's own preview shows the file in the panel.
- Paste and Duplicate never replace an item already there, and pick Finder's "a copy.txt" name for a clash, whatever its case on macOS and Windows. A rename never replaces another item either.
- Delete removes a link alone, never what it points to, also on Windows.
- Open in editor opens vim, nano and other editors that draw in a terminal in a new Herdr tab, on macOS and Linux.
- Expand all opens up to 100 folders, and stops when you fold one or collapse all.
- Works on macOS, Linux and Windows, and on another machine through Herdr; a row your system can't do is left out (Move to Recycle Bin on a Windows network share, for one).
