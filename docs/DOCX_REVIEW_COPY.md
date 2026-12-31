# Native DOCX review copy

In Desktop Artifacts, open a supported .docx document, select an item, review and stage edits, and choose **Save a copy**. The host original never receives a write. The local OS save dialog can intentionally overwrite an existing local file if the user chooses that destination. The result is a real .docx file, not HTML, Markdown or PDF. Unchanged package parts keep their original bytes. The changed Office XML is reserialized; pixel-identical rendering is not claimed.

Stage decisions on simple inserted or deleted body text runs in a local copy. The review displays the original reviewer, context and affected text. It can show the prose of a simple document after all revisions resolve, but not a paginated rendering. Moved content, formatting/paragraph revisions, nested changes, macros, links, fields, arbitrary custom XML/embedded files and header/footer changes are outside this slice.

Limits: 4 MiB input archive or individual inflated part, 16 MiB total expanded, 256 supported parts. The ordinary ZIP subset validates CRCs, actual inflated bytes and local/central lengths, and rejects encrypted/ZIP64/descriptor archives, duplicate/overlapping or unlisted parts. Reject unsupported packages rather than flattening them. No outside application, model, paid dependency, backend upgrade, or network lookup required to edit after reading the original. Supplied source and exported copy use synthetic data only.

Acceptance: build the desktop demo normally (pnpm build:demo). From the repository root run:
- OFFICE_OUTPUT=/tmp/new-edited.docx node scripts/check-docx-review.mjs
- python scripts/check-docx-package.py /tmp/new-edited.docx

Output path cannot already exist. The Electron command supports CI_HEADLESS=1 and ELECTRON_PATH for a local binary. It opens the real Artifacts entry in the demo, using a synthetic host and substitute save dialog, then reads actual exported bytes. Desktop Excel/Word/PowerPoint applications and iOS have not been tested. The independent verifier uses python-docx or python-pptx. Source fixture: test/fixtures/review-edits.docx.

Feature map companion: update **Artifacts**, Desktop app line only, with this bounded functionality (src/renderer/src/state/docx.office-review.ts); link the companion hermes-conduit PR and the actual Desktop PR when approved. Do not imply iOS implements these editors.

The unmodified, empty default python-docx template is tested, as is an edited example built atop that same unmodified default. The exact stock empty bibliography bundle are admitted only under known paths, relationship and content type and exact byte-digest match; opaque payloads are never executed, interpreted, displayed or transmitted. Different template variants are not covered.
