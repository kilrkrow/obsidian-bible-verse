# Changelog

All notable changes to Bible Verse are documented here.

## [Unreleased]

### Added

- **The saved-verse folder now trims itself** — Bible Verse keeps a copy of every verse you look up so it loads without the internet, and that folder used to grow forever and sync to every device. Now a saved verse is removed once it is more than 90 days old, and when more than 2000 are saved the oldest go first. A verse shown during the current session is never removed, and a removed verse is simply fetched again the next time it is shown. The trim runs by itself about once a day, a little after a new verse is saved, and never while Obsidian is starting; each automatic trim removes at most 500 verses, and the rest wait for the next day. To do it right away, use the **Prune verse cache now** command or the button in settings; it tells you how many saved verses it removed.

## [1.13.0] — 2026-11-17

### Added

- **Bake one passage from its mouse controls** — hover a live verse in Live Preview and click the new lock button beside the other verse controls. The passage becomes the usual baked Bible block, with its current formatting and Strong's choices preserved. It works even when automatic inline baking is off. Comparison passages can't be baked this way; if a fetch fails, the live verse stays unchanged so you can try again.

### Fixed

- **Obsidian starts faster** — Bible Verse used to read every verse it had saved, one file at a time, before Obsidian could finish starting, so startup got slower the more verses you had looked up. Now nothing is read at startup, and opening a note reads only the saved verses in that note. Verses come from your saved copy as before, not the internet.
- **Baking a verse that sits in a sentence keeps the note intact** — when a reference had other text on the same line, such as `See {John 3:16} today`, baking put the Bible block in the middle of that line, which broke how the rest of the note displayed. The block now goes on its own lines: the text before it stays where it was and the text after it moves to the line below. Inside a quote, callout or list, the block stays inside it, including nested ones and lines that continue a quote or list item without repeating its `>` or indent. Notes with Windows line endings keep them. This applies to the Bake button, to automatic inline baking and to baking the whole vault.
- **Verses in spots that can't hold a Bible block are left alone** — a verse isn't baked when it sits inside code, a heading, a table, a link, a wikilink or embed, other formatting such as a highlight or inline math, front matter, a `$$` math block, a `%%` comment, a footnote, or a paragraph that has a block ID. The note stays unchanged and a notice says so. Baking a whole note or the vault skips those verses before fetching them, bakes the rest, and reports how many were skipped.

## [1.12.4] — 2026-11-05

### Added

- **See every verse that uses a Strong's word** — in the Strong's pop-up, the number at the top (such as **G4678** for *sophia*, "wisdom", or **H0430** for *elohim*, "God") is now a link. Click it to open a concordance in your browser listing every verse with that word. Hover it for "See all uses of G4678". The pop-up stays open, and picking a meaning, **Show "…"** and **Insert below** work as before.
- **Choose where the Strong's number links** — **Strong's number link** in settings picks the site: **Bible Hub** (the default), **STEPBible** or **Blue Letter Bible**. Bible Hub's page for the number has its Englishman's Concordance, every verse with that word, and covers every sense of it (H0430, not just H0430G "God"). A few numbers Bible Hub has no page for, beyond G5624 and H8674, open on STEPBible instead. STEPBible searches the sense the pop-up shows, such as H0430G "God"; if that sense couldn't be loaded, the link goes to Blue Letter Bible. Blue Letter Bible opens its lexicon page and KJV concordance. If you'd already changed other settings, they're kept as they were.

### Fixed

- **Comparisons can include a link-only translation** — `{Romans 8:28, KJV, NIV}` used to drop the NIV column in Reading view, or show "Could not load Romans 8:28" in Live Preview. NIV, NKJV, NLT, AMP, CSB, NASB, and ESV without an API key now appear as a labeled column that opens the passage on your Bible website, beside the full text of the other translations. Separate them with commas, as in `{Romans 8:28, KJV, NIV}`.

## [1.12.3] — 2026-11-03

### Added

- **Pick the bold gloss in any Strong's entry** — the bold word at the top of a lexicon entry, such as *greediness* for "covetousness" in Ephesians 5:3 (G4124), could only be read, even when none of the numbered meanings below it used that word. It's now the first row of the list, without a number: pick it to show "greediness" in the verse, pick it again to bring back the King James word, and **Insert below** bolds it in the inserted line. With **Pick single words from lexicon meanings** on, a gloss of several words can be picked one word at a time. When a numbered meaning already says exactly the same thing, such as "to trust", the gloss stays a plain heading.

### Changed

- Cleaned up the styles and settings code that Obsidian's plugin review flagged: link and Strong's underlines, the version line at the bottom of settings, and how Strong's words are built. Nothing looks or works differently.
- **Contributing guide:** the README now links a short CONTRIBUTING.md on building, testing and opening a pull request.

## [1.12.2] — 2026-10-27

### Fixed

- **Strong's words with a single meaning can be picked too** — when a lexicon entry has no numbered meanings, such as *trying* in James 1:3 (G1383, "testing"), its gloss was a plain bold label you couldn't choose. It's now a meaning row like 1, 1a or 2 in any other entry: pick it to show "testing" in the verse, pick it again to bring back the King James word, and **Insert below** bolds it in the inserted line. A gloss of several words, such as "Greek, Gentile", can be picked one word at a time with **Pick single words from lexicon meanings** on. Entries that already have numbered meanings are unchanged.

### Changed

- **Version in settings** — the bottom of the Bible Verse settings tab now shows which version you're running, such as "Bible Verse 1.12.2".

## [1.12.1] — 2026-10-23

### Fixed

- **Baking a Strong's verse keeps what's on screen** — adding `bake` to a verse with transliterations or lexicon meanings, baking it as a native callout, or using the bake commands used to write the plain King James text and lose every choice you'd made. The baked text now reads the way the screen does: transliterations in italics, meanings in ⌜ ⌝, labelled KJV-Strong's and credited to the STEPBible lexicon. Your choices are recorded in the baked block too, so **Refresh baked verses** keeps them.
- **"KJV-Strong's" instead of a separate label** — a verse with transliterations or meanings carried a "with transliteration and lexicon meanings" label that sat away from the reference and read like a stray tooltip. Now the reference itself names the translation: "Proverbs 3:5 (KJV-Strong's)". Hover it for the STEPBible credit.
- **Release notes for 1.12.0** — they didn't appear after updating to 1.12.0. In short: 1.12.0 added Strong's numbers and the STEPBible lexicon on King James verses. Put the cursor in a verse, run **Toggle Strong's on this verse**, and hover a word for its entry; click it, or pick one of its meanings, to show that in the verse instead. The README has the full guide.

### Coming soon

- **A video on using Strong's** — a short walkthrough of the Strong's feature is in the works. It'll be linked from the README, and from these notes, when it's ready.

## [1.12.0] — 2026-10-23

### Added

**Strong's numbers and the STEPBible lexicon, on King James verses.** Look into the Hebrew and Greek behind a verse without leaving your note.

- **Turn it on** — put the cursor in a verse such as `{Proverbs 3:5}` and run **Toggle Strong's on this verse** from the command palette, or hover the reference and click the new Strong's button (the languages icon) next to the verse controls. Words that have a Strong's number get a dotted underline.
- **Hover a word** to see its Strong's number, transliteration, Hebrew or Greek lemma, gloss and definition. *LORD* in Proverbs 3:5 shows H3068, *ye.ho.vah*, "LORD".
- **Click a word** to show it in the verse as its transliteration. Click it again to bring back the King James word.
- **Pick a meaning** — the definition's numbered meanings (1, 1a, 1b…) are clickable. Pick one and the verse shows it in place of the word: "In all thy ⌜journey⌝ acknowledge him" for *ways* (H1870, 1b). Verb meanings drop their leading "to" so they read in the sentence.
- **Pick a single word from a meaning**, such as *ignore* from "to forget, ignore, wither", by turning on **Pick single words from lexicon meanings** in settings. It's off by default.
- **Insert below** adds the word's full lexicon entry as a line under the verse, ready for study notes, with any meaning you picked in bold.

Your choices are saved in the note and survive a reload. Whenever a verse shows anything other than the King James words, it's labelled "with transliteration" or "with lexicon meanings", and hovering a changed word shows what it replaced. Lexicon text is credited to the STEPBible lexicon (CC BY 4.0, STEPBible.org / Tyndale House) in the popover, on every inserted line, and in settings.

Works in Live Preview and Reading view. ESV, the link-only translations and side-by-side comparisons don't have Strong's data, so you'll get a short notice and nothing changes.

## [1.11.0] — 2026-10-22

### Added

- **What's new after an update** — the first time Obsidian starts after Bible Verse updates, a short pop-up shows what changed in the new version, with a link to ask questions or share ideas in Discussions. It appears once per update, never on a fresh install, and can be turned off with "Show what's new after updates" in settings. The "Show what's new" command opens it any time.
- **A map of supported translations** — the README now has a chart of which translations Bible Verse can show, and a Request a translation button that opens a GitHub issue form.

### Fixed

- **Verse controls in pop-out windows** — hovering a verse in a note opened in a separate Obsidian window now reliably reveals the verse controls, including right after you edit the reference. Previously the reveal check ran on the main window and could miss.
- Removed leftover support for multi-chapter spans (such as `John 3:16-4:20`), which Bible Verse already refuses, so a reference the plugin writes out can always be read back in. No change in behavior is expected.

## [1.10.0] — 2026-10-08

### Changed

- **A lone verse hides its verse number by default** — a reference that resolves to exactly one verse (`{John 3:16}`) no longer shows `16.`. Asking explicitly still wins: inline `v` / `no-v`, or `numbers: true` / `numbers: false` in a `bible` code block. Ranges, comma lists and whole chapters still follow the "Show verse numbers" setting. This applies everywhere a verse renders: Live Preview, Reading view, `bible` code blocks, comparison views, ESV, and baked text.
- **Reading-view comparisons obey `v` / `no-v`** — inline comparisons such as `{John 3:16, KJV, WEB, v}` now honor the token in Reading view, matching Live Preview.

## [1.8.1] — 2026-08-12

### Added

- **Settings are searchable** — on Obsidian 1.13 and later the settings tab is built with the declarative settings API, so every option now turns up in Obsidian's settings search. The token forms are indexed as well: searching `para`, `eoc` or `KJV` finds the syntax reference. Older Obsidian versions are unaffected and keep the existing settings tab.

### Changed

- Setting labels, dropdown options, and the token-syntax table now live in one place shared by both settings paths, so the two can't drift apart.
- Declared the JavaScript library level the code actually uses (ES2020) and moved DOM construction to Obsidian's `createEl` / `createSpan` helpers. This clears 32 warnings from Obsidian's plugin review scan; there is no change in behavior.

### Known issues

- On Obsidian 1.13+, turning off "show verse numbers" no longer greys out "new line per verse" immediately — the row updates the next time the settings tab is drawn. Obsidian's API for the instant update requires a `minAppVersion` of 1.13.0, which would drop support for older versions.

## [1.8.0] — 2026-08-05

### Added

- **Doubled braces are accepted** — `{{John 3:16}}` now renders as a single token in Live Preview, Reading view, and the baker. Previously only the inner `{…}` matched, leaving a stray `{` and `}` bracketing the rendered verse. Unbalanced braces (`{{ref}` / `{ref}}`) are unchanged: the inner pair matches and the odd brace stays as text.

### Changed

- The `{ref}` token pattern lives in one place (`INLINE_TOKEN_SOURCE` in `parser.ts`) instead of being hand-copied into the Live Preview plugin, the Reading-view postprocessor, and the baker, so the three can no longer drift apart.
- Autocomplete tracks the opening brace depth: accepting a suggestion inside `{{…` closes with `}}` and moves the cursor past both, never past more closing braces than are actually present.

## [1.6.5] — 2026-07-04

### Added

- **Bake to a native, collapsible callout** — the new `native-callout` display style (token `native-callout` / `nco`) writes a verse permanently into your note as a real Obsidian callout (`> [!quote]+ [John 3:16 (KJV)](…)`), so it inherits your theme, icon packs, and native fold behavior. Use `nco-` to start it collapsed, `nco+` to force expanded. The callout type (default `quote`) is configurable in settings.
- **`bake` token** — `{ref, bake}` bakes a reference into a ` ```bible ` code block on render.

Baking is one-way: once written, the text is ordinary Markdown and the plugin no longer tracks it. In the editor a "will bake" pill is shown; the bake happens when the note renders in Reading view.

## [1.6.4] — 2026-07-03

### Added

- **ESV (English Standard Version) inline text** — display ESV as text using your own free API key from [api.esv.org](https://api.esv.org). The required Crossway attribution is shown automatically; without a key, ESV falls back to a link.
- **In-plugin feedback** — a "Send feedback" button in settings and a "Report a bug on GitHub" command.
- **GitHub issue templates** — structured bug-report and feature-request forms.

### Fixed

- **`nl` now takes effect in the inline display style** — "new line per verse" was silently ignored for `inline`; each verse now breaks correctly (without reintroducing the Live Preview blank-line issue).
- **ESV honors `nl` / `no-nl`** consistently with the HelloAO translations, and its poetry/paragraph breaks are normalized to match.
- Removed a redundant inline `(ESV)` marker now that attribution is handled explicitly.

## [1.6.3] — 2026-06-08

### Fixed

- **Verse double-spacing in Live Preview** — Verses in `nl` mode were rendering with a blank line between each verse in Live Preview (edit mode) while appearing correctly in reading mode. Root cause: CodeMirror 6's editor inherits `white-space: pre-wrap` into rendered content, causing the whitespace text nodes that Obsidian's markdown renderer emits after each `<br>` to render as real line breaks. Fixed by explicitly setting `white-space: normal` on the verse body container.
- **Inline style line breaks** — `{ref, inline}` displayed verses on separate lines instead of as continuous quoted text, in both reading mode and Live Preview. Root cause: `<br>` elements from the markdown renderer were left in place after paragraph unwrapping. Fixed by replacing `<br>` with a space in the inline rendering path.

## [1.6.2] — 2026-05-20

### Added

- Reading sections (`para` mode) — display a full chapter with paragraph groupings preserved, matching the structure of the original text
- IntelliSense helper mode — after accepting a verse suggestion, a follow-up menu offers common modifiers (callout, sidebar, verse numbers, etc.)
- Inline syntax examples and collapsible quick-reference in the settings tab

### Fixed

- KJV pilcrow (`¶`) character stripped before verse-number prepend to prevent broken line breaks
- Paragraph spacing normalised across inline and block display styles
- Verse number list markers escaped so `1.` is not misread as a markdown ordered list

## [1.6.0] — 2026-04-25

### Added

- Initial public release prepared for Obsidian community plugin submission
- Inline `{ref}` syntax with support for translation override, style override, verse numbers, and new-line-per-verse flags
- Display styles: callout, sidebar, blockquote, inline
- Side-by-side translation comparison (`{ref, KJV, NIV}`)
- Baked verse text via `Bake` and `Refresh` commands
- Verse cache with optional persistence
- Quick Insert command palette modal
- Settings tab with per-option syntax examples
