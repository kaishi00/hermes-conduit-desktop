/**
 * Quick Ask's window heights (main/quickAsk.ts), shared with the renderer: the picker's menu is
 * measured once the window can show it at the reply's height (issue 1099).
 */
/** Just the field, so nothing invisible sits over other apps; a reply grows the window. */
export const QUICK_ASK_FIELD_HEIGHT = 128
/** The reply's height, and the full height the picker's menu opens in. */
export const QUICK_ASK_HEIGHT = 460
