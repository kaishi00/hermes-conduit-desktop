# Terminals in Code

Open a chat with a folder, then choose **Code** in the sidebar. Check the
host, profile and folder in the header. Choose **New Terminal** (+) to start
a shell on that Hermes host in the chat’s folder. If Claude Code is installed
there, type `claude` to start it.

- **Arrange shells.** Choose **Split right** or **Split below** to start
  another shell alongside the active one, up to four panes. Drag a divider
  to resize, or focus it and use the arrow keys. Double-click it to reset.
  **Zoom pane** fills the view. **Restore panes** brings the others back.
- **Organize tabs.** Each shell has a tab. Double-click a tab to rename it
  or drag it to reorder. The host shares names with other clients. **Reset
  name** restores the folder name. Tab order stays on this device for this
  dashboard, profile and folder. Split layouts last while this drawer stays
  mounted. Right-click a tab and choose **Move to its own tab**
  to take a pane out of a split without ending its shell.
- **Find output.** Choose **Search** in the active terminal. Enter moves to
  the next match and Shift+Enter to the previous one. Search ignores case
  and wraps through the text still in the terminal’s buffer. Choose **Move
  to Bottom** from the tab menu to return to live output.
- **Review a paste.** Choose **Terminal actions → Paste**, paste into the
  field, then check the text before choosing **Paste**. The field replaces
  line breaks and control characters with spaces. Pasting directly into the
  terminal skips this review.

To leave a shell running, switch away from Code. **Close Tab → End terminal**
stops the shell and its running processes on the host.

## Keyboard controls

| Action | Mac | Windows and Linux |
| --- | --- | --- |
| New terminal | ⌘T | Ctrl+Shift+T |
| Rename | ⌘I | Ctrl+Shift+I |
| Split right | ⌘D | Ctrl+Shift+D |
| Split below | ⌘Shift+D | Ctrl+Shift+Alt+D |
| Zoom or restore pane | ⌘Shift+Return | Ctrl+Shift+Enter |
| Previous or next pane | ⌘[ or ⌘] | Ctrl+Shift+[ or Ctrl+Shift+] |
| Find | ⌘F | Ctrl+Shift+F |

Ctrl+Tab and Ctrl+Shift+Tab cycle through tabs. On a focused tab, use F2
to rename, Shift+Left or Shift+Right to reorder, and Delete or Backspace
to request a close. Esc dismisses an open edit, confirmation or search.
