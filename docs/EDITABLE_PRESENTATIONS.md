# Editable presentation drafts

Open **Presentation editor** in Live Pages. Add slides, edit their title and text,
move them up/down, undo a change, or present the draft directly. **Download
HTML** makes a self-contained, printable copy. Reopen a copy with **Open HTML**,
or use **Edit a copy** when the same exported HTML is shown as a Live Page.

Downloads are local. This editor does not publish a new Live Page or replace
a version on the host. Existing HTML decks still render and present as before.
They are not imported into the editor, so a custom layout, image, or script
cannot be silently flattened or lost. To show a downloaded copy on iPhone or
iPad, have Hermes publish that HTML as a Live Page through its existing
publishing workflow; the phone presenter already recognizes the slide format.
The native text editor is desktop-only.

The editable HTML contract is a versioned subset of the existing presentation
format. It has a second marker and a bounded inert JSON text model. The editor
only recognizes an exact canonical export and never parses incoming HTML as DOM.
The exported standalone scroll view needs no network access or script.
Conduit's existing isolated presenter adds its own navigation only while
presenting; it receives no Live Page storage bridge for this draft.
