# Vendored from Hermes Agent

These files are copied unchanged from
[NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)
`apps/desktop/src/lib/preview-act`, under its MIT license (`LICENSE` here).

- Commit: `4b8866474cc77db7ae114af514ef0f7bf4fac236` (2026-11-29)
- Files: `act-in-page.ts`, `identity.ts`, `naming.ts`, `types.ts`,
  `visibility.ts`

They are the engine Hermes' own desktop app runs inside a page for its
`drive_preview` and `annotate_preview` tools: it lists what can be clicked or
typed into under durable refs (`btn-sign-in`), tells what changed since the
last look, and finds a ref's element again. Conduit's shared browser answers
the same tools, so it runs the same engine and the bot sees the same refs and
the same shapes in either app (`src/main/sharedBrowserHands.ts`).

The engine is put into the page as source (`Function.prototype.toString`), so
each of these functions names nothing it isn't handed. Don't edit them here:
run `scripts/sync-hermes-preview-act.sh <commit>` to take a newer copy, then
fix whatever stops compiling in our code.

What drives the engine is ours, not a copy: `src/main/sharedBrowserHands.ts`
does the work of Hermes Desktop's `preview-act.ts` and `preview-drive.ts`
(the tool's actions, their results and notes, real input sent to the page)
for a page the main process owns, and adds what Conduit's browser needs: the
user's input stops the bot, password and card fields are never read or typed
into, and a press is checked by the guard before it goes in
(`src/main/sharedBrowserGuard.ts`). When a newer engine changes a result's
shape or a note, bring that file in line with those two.
