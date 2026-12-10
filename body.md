## Problem

The review notes of #1563 (issue 1564) list edge cases where Conduit fails safe but speech and drawing disagree, two tool-media slips and a memo nit.

**Speech vs drawing** (`state/desktopCards.ts`). `withSpokenCards` decided per line with its own regexes (`^ {4}`, `\s*\|`, only a closed fence), while the drawing parses the reply and turns directives into cards from the parsed text nodes. Verified against the real renderer (`ReactMarkdown` with `withMathMarked(withFoldsApart(...))`, `replySyntaxPlugins` and `remarkDesktopCards`), five shapes diverged:

- a continuation line with four spaces inside a list item is the item's paragraph — the drawing draws the card, speech said the line as written;
- a `|` line with no delimiter row is a paragraph, not a table row — the drawing draws the card, speech said the line as written;
- a fence left open at the reply's end is code to the end of the reply — the drawing keeps the directive as written, speech said a card;
- a line right under a quote continues the quote's paragraph — the drawing keeps it as text, speech said a card;
- a directive on its own line inside a compact `<details>` fold (no blank lines) — `withFoldsApart` sets the fold's tag lines apart and the drawing draws the card, while the as-written HTML block has no text there.

The list's fourth case, a directive whose braces span a line break, does **not** reproduce: `remark-breaks` splits the line break into a `break` node before `remarkDesktopCards` runs, so the drawing keeps it as text too. Speech now agrees with that.

**Tool media** (`components/PluginToolMedia.tsx`). A renderer that returns `0`, `[]` or an empty fragment drew them instead of keeping Conduit's card, leaving an empty plugin box. The producer search (`producingCall`) ran on every draw of the same reply — for a file card and once per picture of a run — and the media chat's memo in `components/Transcript.tsx` was keyed on the oldest row only, so it could not carry a changed session or profile to a reply that is not redrawn.

## Approach

- `state/replyMarkdown.ts`: `replyMarkdownAsWritten` parses a reply without the two rewrites `replyMarkdown` makes first (`withMathMarked`, `withFoldsApart`). Those change the string's length, so node offsets from `replyMarkdown` do not index the reply as it was written — a directive after a formula or a fold would sit two or more characters off.
- `state/desktopCards.ts`: speech reads the reply as written, with the same syntax plugins the drawing uses (GFM, math, breaks). `spokenWords` walks the tree exactly like `remarkDesktopCards` — outside `KEEPS_TEXT` (a quote, a table cell, a link's label) and never into code — and returns each text node's source range; a reply with no `::` parses nothing. An HTML block that is one closed `<details>` fold is read again from the reply's own lines at the node's range (an HTML node's `value` drops a container's prefix from its continuation lines, while its position still counts them), with its own tag lines blanked at the same length so every offset still counts; `withFoldsApart` is what makes those lines Markdown for the drawing. `withSpokenCards` splices the ranges: a directive is said only inside them, one per line (a text node's line break is what the drawing's `break` node splits at), and every other byte of the reply is left as it was.
- `components/PluginToolMedia.tsx`: `drawsNothing` reads a renderer's answer as nothing for no node, `true`, `''`, `0`, an array of nothings and a fragment of nothings; the producer search is memoized per reply and file on the claims, the chat's rows, its profile and session, the owners read so far and the path; `useToolMediaScope` carries that owners counter, since a claim turns into a renderer only when the package's owners arrive; `mediaChatParts` names the chat's parts once, so both lookups and their memo keys follow a new field together.
- `components/Transcript.tsx`: the media chat object is new when the chat's session or profile changes, as it already was when older rows are read in; `ClaimedPictures` looks each picture's claim up once per run and chat, as its file cards do. The memo keys have no failing pre-fix test: the test harness always redraws the reply row, so the stale value is not observable there — the keys are what makes a reply that memo-skips hear the new session, and `test/pluginToolMedia.test.ts` says so where it matters.

## Tests

- `test/desktopCards.test.ts`: the drawing helper runs production's rewrites and plugin list (the earlier one missed `remark-breaks` and the math/fold rewrites), and a new test pins each shape above on both sides: list continuation, `|` line without a delimiter row, a real table row, a fence still open, braces across a line break, a link's label, a card right after `$r$` math, a card inside a compact `<details>` fold, the same fold inside a list item, and a directive inside a fence within that fold (code on both sides).
- `test/pluginDirectives.test.ts`: a single `| ::clock | b |` line is now said as a card (paragraph), so the "stays as written" case uses a real table; a quote's lazy continuation line stays as written.
- `test/pluginToolMedia.test.ts`: `0`, `[]` and an empty fragment keep the file card, while a fragment with a node still stands in its place; a newer call behind the same file is read again when the reply redraws.
- `pnpm typecheck`, `pnpm build` pass. Targeted suites pass: desktopCards, pluginDirectives, pluginToolMedia, pulseAdded, voice, htmlInReplies, markdownBlocks, replyMath, transcript, transcriptTabPlace, rowWindowMarkup (178 tests). Run with Node 22 (`PATH=/usr/bin:/bin:$PATH`), as this host's Node 26 breaks the happy-dom suites; CI is the whole-suite evidence.

### Mutation probes (run, seen red)

- `say` puts the old line rules back (`^ {4}`, `\s*\|`, quote) → the list-continuation and `|`-line cases fail.
- the `KEEPS_TEXT` guard removed from the tree walk → the table row, the quote and the link's label are said as cards (both suites fail).
- the walk reads `replyMarkdown` (the rewritten text) instead of `replyMarkdownAsWritten` → the card after `$r$` is left as written, the offset drift in one case.
- the fold branch removed → the card inside the compact fold is left as written; the fold read from the node's own `value` instead of the reply's lines → the fold inside a list item is left as written.
- `drawsNothing` replaced by the old null/undefined/false/`''` check → the `0` renderer keeps an empty box and the card is gone.
- the plugin's memo without the chat's rows → the newer call's result (`seconds: 3` instead of `4`) is held.
- No probe for the media chat's session/profile keys: the harness redraws the row, so there is no observable pre-fix failure (see Approach).

## Risk / exclusions

- Speech now also leaves a quote's lazy continuation line as written. That is the drawing's behaviour and the same direction as the report; the alternative was keeping a known disagreement.
- A reply is parsed once more per reading (speak or Read Aloud) only when it holds a `::`, with the parser the transcript already runs per reply.
- Excluded: a directive inside math (`$…$`, `\(…\)`, `\[…\]`). The drawing rewrites math into `$$…$$` before parsing and reads it as a formula, never as text, so nothing there is a card on its side; speech reads the reply as written, so it would say one written as `::name{…}` inside a formula. A card *after* the formula is said correctly, which is the case the formulas above break.
- Unchanged: pushes, chat-list previews, quote chips and live models still name a directive as a Cards made for Hermes Desktop card, since those readers can't know which plugins a desktop has on.

Closes #1564

## Feature map

- **Cards made for Hermes Desktop**: fixes inside what the entry's Rulings already say — a directive in a code span, a fence, a quote or a table cell stays as written and is read as written, a card is said. Speech now takes that decision from the reply's parsed tree instead of its own line rules, reads the reply as written so a card after a formula or a fold is still said, and reads a fold's own lines as the drawing does. No Desktop app line change: the entry already records the behaviour, and the phone reads these shapes through the same grammar.
- **Hermes Desktop plugins**: fixes inside what the entry's ruling on tool media already says — a renderer that throws or draws nothing keeps Conduit's own card or picture. `0`, an empty list and an empty fragment now count as drawing nothing, and the file's producing call is read once per reply drawing (the pictures of a run too) instead of on every one. No hermes-conduit PR: the ruling is unchanged.
