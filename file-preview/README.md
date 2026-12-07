# cria-file-preview

A [Herdr](https://herdr.dev) mod that previews a file in a tab or a split: Markdown with working links and images, PDF, images, CSV and TSV tables, JSON as a tree, and any other text as code. Read-only, follows your theme, and reloads when the file changes on disk.

![cria-file-preview: open any file right beside your agents](preview.png)

## Features

**The frame**

- Header: the file name (a click copies it), its folder (a click copies the full path) and its size.
- Live reload: a file on this computer reloads when it changes on disk, keeping Raw, zoom and the open JSON branches.
- Long files: code and tables show the first 4 MiB of a file over 1 MiB; Markdown and JSON say it's too large. A file that isn't UTF-8 says so.
- Back: after following a link to another file, ← returns to the previous one.
- The ⋯ menu: Open in editor (`$VISUAL` or `$EDITOR`, wait flags dropped; else TextEdit or Notepad, and on Linux an error, never the default app, which would run a script; vim, nano and other terminal editors open in a new Herdr tab when your login shell answers quickly), Open with default app, Reveal in Finder (Explorer on Windows, the containing folder on Linux), Copy path, Copy relative path (from the repo root, else `~/`).
- Files on another machine (a remote Herdr space) open in the text-based viewers. Images, PDFs and the open and reveal actions need the file on this computer.

**The viewers**

| Kind | Extensions | What you get |
|---|---|---|
| Markdown | `.md` `.markdown` `.mdx` | Rendered, or Raw. A table of contents (with two or more headings). Web and mail links open in the browser; links to local files open in the same preview; `#heading` links show the document from that heading. Local images (SVG included) are drawn inline, up to 50 of them, 10 MB each, and a linked image is clickable. Web images load only when you click **Load them**, which allows the images it listed: one that a later version of the file adds waits for another click. |
| PDF | `.pdf` | Every page in one scrolling column, ‹ › and **Go to** page, zoom −/Fit/+. Pages render in batches of 6 from the one you jump to, up to 500 pages. Password-protected PDFs say so. |
| Image | `.png` `.jpg` `.jpeg` `.gif` `.webp` `.svg` `.bmp` `.tiff` `.heic` | Fitted to the pane or zoomed from 25% to 400%, with its size in pixels. Cmd-scroll (ctrl elsewhere) zooms around the pointer; drag or scroll to move a zoomed picture. |
| Table | `.csv` `.tsv` | A sticky header, row numbers, sideways scrolling, up to 100,000 rows drawn only while on screen. Quoted cells per RFC 4180; a `.csv` whose first line has more `;` than `,` splits on semicolons. Table or Raw. |
| JSON | `.json` | A collapsible tree: click a row to open or close it, alt-click to do the whole branch, one button to expand or collapse everything. Invalid JSON shows the parse error and the source. Tree or Raw. |
| Code | anything else | Syntax colors and line numbers in your terminal's font and size, read-only, up to 400,000 characters. Binary files say so instead. **Wrap lines** here and in every Raw view, remembered across files and restarts. |

`samples/` holds one file per kind; its `README.md` links them all, and `samples/expected.json` says what each should show.

## Install

Ask your agent in Herdr to add `herdr.dev/mods/gsydler/herdr-cria--file-preview`, or copy `mods/cria-file-preview/` (in this folder) into `~/.config/herdr-app/mods/`. Then check it:

```sh
herdr-app check ~/.config/herdr-app/mods/cria-file-preview
```

The mod adds nothing to your layout (`"place": "none"`). The installing agent offers to make a click on a file in your Files panel open it here instead of the panel's own text preview: Herdr's panel can't be edited, so it clones the panel, and your layout if it's one of Herdr's, and switches them over. `RECIPE.md` ("Install") has the steps, and how to undo them. [cria-files-extended](../files-extended/), a Files panel with a right-click menu, opens files here by itself, installed before or after this one.

Without that, open a file with:

```sh
herdr-app do tab.new --name preview --mod cria-file-preview --props '{"file":"/absolute/path/to/file.md"}'
```

or `pane.split` with the same `mod` and `props` for a split.

## What it does on your computer

Herdr asks you to know this before adding a mod:

- **Runs programs:** on macOS and Linux, `sh` (to measure a file, read the start of a long one and stage images), `sips` or `file` (image sizes), `osascript` with PDFKit or `pdftoppm`, `pdfinfo` and `awk` (PDF pages), `curl` and `file` (web images, after your click), `mv`, `rm` and `find` (in its cache folder only), your login shell (to read `$EDITOR`), and `open` or `xdg-open` for the ⋯ menu. On Windows, PowerShell does all of that, with `curl.exe` for web images and Windows' own PDF renderer, and it loads your PowerShell profile to read `$EDITOR`, with Notepad when it's unset. When Herdr runs your terminals in WSL, the Linux programs above run inside that distribution instead, except for images and PDFs. Everywhere, `git` (for the relative path; on Windows only after checking the folder's git data names no other computer, since Windows would offer it your credentials) and your editor.
- **Reaches the network** only when you click **Load them** on a Markdown file's web images: https only, at most 5 MB and 10 seconds each, kept only if the result is an image. Fetching them on open would tell their hosts who reads the document, and when. A web link you click opens in your browser. A Markdown link or image pointing at another computer's shared folder is refused, because Windows would connect to it and offer your credentials; so is one under `/net/<host>` or `/Network/Servers/<host>`, which macOS and Linux can mount on first access.
- **Reads** the file you open, and the local images a Markdown file shows, wherever they are: picture files only, at most 50 per document and 10 MB each, so a document can't fill your disk. On Windows, it also reads the git data of the nearest repository above the file (`.git`, `commondir`, `config`), to check it names no other computer before `git` runs.
- **Writes** only to `~/.config/herdr-app/data/cria-file-preview/`: copies of the images it shows and rendered PDF pages, deleted after two weeks. It also remembers your Wrap lines choice in Herdr's own storage for the mod.

## Platforms

- **macOS:** everything.
- **Linux:** everything; the tests run the image and PDF scripts on Linux in CI. PDFs need `poppler-utils` (`pdftoppm`, `pdfinfo`); without it the PDF viewer says so. TIFF and HEIC images show an error, since `file` reports no size for them.
- **Windows:** everything, with nothing to install: PowerShell and Windows' own PDF renderer do the work, and the tests run there in CI. WebP and HEIC images depend on the Windows image extensions installed. When Herdr runs your terminals in WSL (Settings › Machines), a file there is a Linux one, so the preview uses Linux's commands, as on Linux, except that its images and PDFs don't show yet; the tests cover that choice, not a run in WSL.

## Development

This folder is one entry of the [herdr-cria](../README.md) repo, which holds the tooling shared by all its mods. Run these from the repo's top folder:

```sh
node --test 'file-preview/tests/*.test.mjs'   # the pure modules, every sample through them, the image and PDF scripts run for real
node scripts/check-herdr.mjs file-preview      # Herdr's requirements for a shared mod (CI checks every entry)
herdr-app check file-preview/mods/cria-file-preview   # loads and renders the mod; needs the app
scripts/banner.sh file-preview                 # renders preview.png from assets/banner.html; needs Brave, Chrome or Chromium, and the internet for the fonts
```

Changes are listed in [CHANGELOG.md](CHANGELOG.md); releases are tagged `file-preview/vX.Y.Z`.

## License

[Apache-2.0](../LICENSE). The banner's icons are from [Lucide](https://lucide.dev) (ISC; the notice is in `assets/banner.html`).
