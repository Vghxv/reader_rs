# reader_rs: PDF notes linked to highlights

Read local PDFs in Brave (or any Chromium browser). Select text and press **N** to write a note on it,
or use the small bar that appears under the selection (Note, Highlight, Ask, and the four colours).
Each note stays tied to its highlight. Hover a note and its highlight lights up, and the other way around.
Notes are saved next to the PDF as `paper.pdf.notes.json`. Everything works offline.

There are two ways to look at the notes. Press **M** for Margin, **V** to open or close Document:

- **Margin**: each note sits beside its highlight and scrolls with the page.
- **Document**: all notes as one continuous text in reading order. You can write free-standing thoughts
  between them. Moving the cursor into a note brings its highlight into view; scrolling the PDF brings
  the matching notes into view. It's a tab like the panels below, so it can sit on the right (the
  default), the left or the bottom.

Also in the viewer:

- **Groups**: type `#tag` anywhere in a note to put it in a group (a note can have several; existing tags
  are suggested as you type). The four highlight colours are groups too, and you can name them
  (yellow = "Claims"). The **Groups** panel (`G`) lists them with counts; pick one to dim everything else,
  then `J`/`K` step through just that group. This works the same in both views. Clicking a `#tag` in
  a note picks its group too.
- **Bookmarks** (`B`): the PDF's own outline. The section you're reading is marked as you scroll.
- **Panels anywhere**: Bookmarks, Groups, Google AI and Document are tabs in docks to the left, right
  and below the PDF. Drag a tab to reorder it, onto another dock's tabs, or onto an edge of the PDF to
  move it there. Drag a dock's divider to resize it (or focus the divider and use the arrow keys). The
  layout is remembered for all PDFs.
- **Page box**: click the page number (or press `P`), type a page, press Enter. Page labels like `iv` work.
- **Dark pages** (`T`): the pages are inverted to dark grey; highlight colours are not.
- **Highlight opacity**: a slider at the top of the Groups panel (`G`) makes every highlight lighter
  or stronger. It applies to all PDFs and to both light and dark pages.
- **Hide empty note boxes**: a switch under that slider. Highlights with no note stay in the PDF, but
  get no note box in either view, and `J`/`K` skip them. Click such a highlight (or make a new one)
  and its box appears so you can write; it goes away again when you move on and it's still empty.
  The switch applies to all PDFs.
- **Ask Google AI**: select text, right-click → *Ask Google AI*, or press `A`. Google's AI Mode answer
  opens in its panel. This is the only feature that goes online.
- **Speed reading** (`R`): select a passage and press `R` (or **Read** in the selection bar). With
  nothing selected, `R` reads the page you're on. The window dims and the words flash one at a time in
  the middle, each with one letter marked where your eye should rest. It starts at 450 words a minute;
  `↑`/`↓`, the slider or the mouse wheel set anything from 360 to 900, and the speed is remembered.
  `Space` pauses and shows the sentence you're in, `←`/`→` go back or forward a sentence, `J`/`K` read
  the next or previous page, `Esc` stops.
- **On/off**: the switch in the extension's toolbar popup turns the takeover off, so PDFs open in
  Brave's own viewer again (and the current tab switches over). The popup also has a box to open a
  PDF by its path and a list of recently opened PDFs (these still open with notes when the switch is off).

## Setup (once)

1. Build and register the helper. The extension uses it to read and write notes files:

   ```sh
   cargo build --release
   ./target/release/reader_rs install            # add --desktop for "Open With → PDF Notes"
   ```

   This writes `~/.config/BraveSoftware/Brave-Browser/NativeMessagingHosts/com.reader_rs.host.json`.
   It points at the binary's current location, so run `install` again if you move the binary.
   Use `--browser chromium` or `--browser chrome` for other browsers (repeat the flag for several).
   `reader_rs uninstall` removes the registration and the desktop entry again.

2. In Brave open `brave://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick the
   `extension` folder.

3. In the extension's **Details**, turn on **Allow access to file URLs**.

4. Open any local PDF (drag it into a tab, `reader_rs open paper.pdf`, or the extension's toolbar popup).
   The popup also shows whether both setup steps worked. `reader_rs open` starts the first of
   `brave`, `brave-browser`, `chromium`, `google-chrome-stable` or `google-chrome` it finds; set
   `READER_BROWSER` to use a different command.

## Keys

| Key | What it does |
|---|---|
| `N` / `H` | Note on / highlight the selected text |
| `1`–`4` | Highlight colour (recolours the active note when nothing is selected) |
| `A` | Ask Google AI about the selected text |
| `R` | Speed-read the selected text, or the whole page when nothing is selected |
| `Esc`, `Enter` | Stop editing (again: show all groups), edit the active note |
| `J` / `K` | Next / previous note (within the picked group) |
| `D`, `Delete` or `Backspace` | Delete the active note |
| `Ctrl+Shift+Backspace` | Delete the note you're typing in |
| `U` or `Ctrl+Z`, `Ctrl+R` | Undo, redo (note changes: new, delete, colour, typing, colour names). `Ctrl+Y` and `Ctrl+Shift+Z` also redo |
| `V`, `M`, `\` | Open/close Document, Margin (again: hide it), hide notes |
| `B`, `G`, `P`, `T` | Bookmarks, Groups, go to page, dark/light pages |
| `Ctrl` `+` `−` `0`, `F` | Zoom in, out, fit width (`F` also fits; `Ctrl` + scroll wheel also zooms) |
| `?` | All shortcuts |

Document view adds: `↑`/`↓` move between notes; `Shift+Enter` starts a free-standing thought after the
note you're in (`Enter` alone is a new line; while a `#tag` group is picked, the thought starts with
that tag); `Backspace` in an empty thought removes it; `Ctrl+Home`/`End` put the cursor in the first or
last note, whether or not you're typing.

Notes support Markdown and math: `**bold**`, lists, `` `code` ``, `$e^{i\pi}$`, `$$\int x\,dx$$`.

## Files next to your PDF

- `paper.pdf.notes.json`: the notes. Plain, pretty-printed JSON in reading order. Positions are
  fractions of the page (0–1, from the top-left), so they don't depend on zoom. Tags live in the note
  text itself; colour names are stored as `"color_names": {"yellow": "Claims"}`.
- `paper.pdf.notes.json.bak`: the previous version, refreshed the first time you save in each session.
- `paper.pdf.notes.md`: written by the **Export** button (which also copies the Markdown to the
  clipboard) or `reader_rs export paper.pdf` (add `--stdout` to print it instead of writing the file).

If you rename a PDF, the viewer finds the old notes file by the PDF's fingerprint and offers to move it.
If the notes file changes while it's open (another tab, a sync tool), autosave pauses and asks before overwriting.

## Development

```sh
cargo test                    # Rust: framing, chunking, saving, conflicts, orphans, export, install, a full host session
node --test extension/test    # JS: reading order, card layout, selection rects, math parsing, tags, speed-reading timing
./scripts/vendor.sh           # re-fetch pinned PDF.js / KaTeX / marked / DOMPurify into extension/vendor
./scripts/gen_key.sh          # prints the manifest key and extension ID (key.pem stays out of git)
```

How it fits together:
- The extension (`extension/`) redirects `file://*.pdf` to `viewer.html`. The viewer is built on PDF.js.
- The viewer talks to `reader_rs` over native messaging: length-prefixed JSON on stdin/stdout.
  Replies larger than the browser's 1 MB limit are sent in chunks.
- The helper only touches `.pdf` files you open and the notes files next to them.
- Google AI: google.com refuses to be shown inside other pages. For the viewer's own tab only, a session
  rule (declarativeNetRequest) drops that refusal header from google.com frames the viewer opens. This is
  why the extension asks for access to google.com. Inside the panel you see Google signed out if Brave
  blocks its cookies there; the ↗ button opens the same question in a normal tab.

## License

Copyright (C) 2026 Vincent

This program is free software: you can redistribute it and/or modify it under the terms of the
GNU Affero General Public License as published by the Free Software Foundation, either version 3 of
the License, or (at your option) any later version. See [LICENSE](LICENSE).

The libraries in `extension/vendor/` keep their own licenses (MIT or Apache-2.0); see the license
files next to them.
