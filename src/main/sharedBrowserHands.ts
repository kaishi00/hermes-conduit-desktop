/**
 * The bot's hands in the shared browser: what Conduit does for Hermes'
 * `drive_preview` and `annotate_preview` tools, which arrive as `preview.act`
 * requests (src/main/sharedBrowserApp.ts).
 *
 * Two channels reach a page, as in Hermes' own desktop app, and this file is
 * that app's driver (apps/desktop/src/app/chat/right-rail/preview-act.ts and
 * preview-drive.ts, MIT: src/vendor/hermes-preview-act/LICENSE) carried over
 * to a page the main process owns:
 *
 *   - script, to find and to read: the engine (src/vendor/hermes-preview-act)
 *     turns `btn-sign-in` into an element, measures it, lists the page;
 *   - real input, to act: the pointer moves across the page, the button goes
 *     down, keys are pressed, as from a hand. A page can't tell it from the
 *     user's, hover menus open, and focus lands where a click puts it.
 *
 * What's Conduit's own: the user sees a pointer with the bot's name on it
 * and can stop it (Pause, or by using the page: their input comes first);
 * a password or card field's value is never read and never typed by the
 * bot; a press that buys, sends or deletes waits for the user's say
 * (sharedBrowserGuard.ts); and nothing here takes the keyboard from a user
 * typing in the chat.
 *
 * Kept free of Electron so the driver is tested against a page of its own.
 */
import { actInPageCore } from '../vendor/hermes-preview-act/act-in-page'
import { identityKit } from '../vendor/hermes-preview-act/identity'
import { namingKit } from '../vendor/hermes-preview-act/naming'
import type { PreviewActResult } from '../vendor/hermes-preview-act/types'
import { visibilityKit } from '../vendor/hermes-preview-act/visibility'
import { PAUSED } from './sharedBrowserBot'
import { GUARD_PAGE_CHANGED, PRESS_PROBE, pressProbe, severalWords } from './sharedBrowserGuard'
import { watchInPage } from './sharedBrowserWatch'

export type HandsResult = PreviewActResult

/** One real input event, in the page's own pixels. */
export type HandsInput =
  | { type: 'mouseMove'; x: number; y: number }
  | { type: 'mouseDown' | 'mouseUp'; x: number; y: number; button: 'left'; clickCount: number }
  | { type: 'mouseWheel'; x: number; y: number; deltaX: number; deltaY: number }
  | { type: 'keyDown' | 'keyUp' | 'char'; keyCode: string; modifiers?: string[] }

/** A page the hands can use. */
export interface HandsPage {
  /** Runs script in the page, for its value. */
  run(code: string): Promise<unknown>
  /** Sends one real input event. */
  send(event: HandsInput): void
  /** The page takes the keys, as when clicked into, unless the user is typing elsewhere in the app. */
  focus(): void
  /** How many times this tab has started for another page: a change under an action is a page that went somewhere. */
  loads(): number
  /** Whether the tab's page is still coming in. */
  loading(): boolean
  /** Where the bot's pointer was left on this page. */
  pointer: { x: number; y: number; placed: boolean }
  mac: boolean
  /** The bot's name, on its pointer. */
  who: string
}

/** Why an action in flight stops. */
export type StopReason = 'user' | 'paused' | 'cancelled' | 'gone'

export type HandsVerb = 'elements' | 'click' | 'hover' | 'type' | 'scroll' | 'press' | 'strobe' | 'pin' | 'hold' | 'unpin'
export type NavVerb = 'back' | 'forward' | 'reload'

export interface HandsAction {
  kind: HandsVerb
  ref?: string
  selector?: string
  text?: string
  key?: string
  submit?: boolean
  amount?: number
  to?: 'top' | 'bottom'
  max?: number
  full?: boolean
  allowShortcut?: boolean
}

const VERBS: readonly HandsVerb[] = ['elements', 'click', 'hover', 'type', 'scroll', 'press', 'strobe', 'pin', 'hold', 'unpin']
const NAVS: readonly NavVerb[] = ['back', 'forward', 'reload']

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)
const whole = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : undefined)

/** A request's action, as Hermes sends it (tools/drive_preview_tool.py, tools/annotate_preview_tool.py). */
export function actionFrom(params: Record<string, unknown>): { nav: NavVerb } | { action: HandsAction } | { error: string } {
  const verb = typeof params.action === 'string' ? params.action.trim().toLowerCase() : ''
  const nav = NAVS.find(candidate => candidate === verb)
  if (nav) return { nav }
  const kind = VERBS.find(candidate => candidate === verb)
  if (!kind) return { error: `Conduit’s shared browser doesn’t know the action “${verb.slice(0, 40)}”.` }
  const action: HandsAction = { kind }
  const ref = text(params.ref)?.trim()
  const selector = text(params.selector)?.trim()
  if (ref) action.ref = ref
  if (selector) action.selector = selector
  if (typeof params.text === 'string') action.text = params.text
  if (text(params.key)) action.key = text(params.key)
  if (params.submit === true) action.submit = true
  if (params.full === true) action.full = true
  if (params.allow_shortcut === true) action.allowShortcut = true
  if (whole(params.amount) !== undefined) action.amount = whole(params.amount)
  if (whole(params.max) !== undefined) action.max = whole(params.max)
  if (params.to === 'top' || params.to === 'bottom') action.to = params.to
  return { action }
}

/** Keys by the names a page knows them by, as the input channel names them. */
const KEY_NAMES: Record<string, string> = {
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  enter: 'Enter',
  return: 'Enter',
  escape: 'Escape',
  esc: 'Escape',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  space: 'Space',
  spacebar: 'Space',
  ' ': 'Space'
}

export interface PressedKey {
  keyCode: string
  modifiers?: string[]
  /** It types something (a character, Enter, a space): a `char` goes with it. */
  types: boolean
  /** One printable character, which on the page itself is a shortcut. */
  printable: boolean
}

/**
 * A key the bot asked to press: one key, or Shift with one. Other chords
 * (Control, Alt, Command) aren't pressed: those are the browser's and the
 * computer's own keys.
 */
export function pressedKey(raw: string): PressedKey | { error: string } {
  const parts = raw.length > 1 ? raw.split('+').map(part => part.trim()) : [raw]
  const key = parts.pop() ?? ''
  const held = parts.map(part => part.toLowerCase())
  if (!key || held.some(part => part !== 'shift')) return { error: `“${raw.slice(0, 30)}” isn’t a key the shared browser presses: one key, or Shift with one.` }
  const modifiers = held.length ? { modifiers: ['shift'] } : {}
  if ([...key].length === 1 && key !== ' ') return { keyCode: key, ...modifiers, types: true, printable: true }
  const named = KEY_NAMES[key.toLowerCase()] ?? (/^f([1-9]|1[0-2])$/i.test(key) ? key.toUpperCase() : null)
  if (!named) return { error: `“${raw.slice(0, 30)}” isn’t a key the shared browser knows. Use a name like Enter, Escape, Tab, ArrowDown, or one character.` }
  return { keyCode: named === 'Space' ? ' ' : named, ...modifiers, types: named === 'Enter' || named === 'Space', printable: false }
}

// --- In the page -------------------------------------------------------------

/**
 * A field whose value the bot neither reads nor types: a password, a one-time
 * code, a card's number, date or security code. Page script, by the field's
 * own markup.
 */
export const SECRET_KIND = `function (el) {
    if (!el || el.tagName !== 'INPUT') { return ''; }
    var type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password') { return 'password'; }
    var auto = ' ' + (el.getAttribute('autocomplete') || '').toLowerCase() + ' ';
    if (/ (current-password|new-password|one-time-code) /.test(auto)) { return 'password'; }
    if (/ cc-(number|csc|exp|exp-month|exp-year) /.test(auto)) { return 'card'; }
    var hint = ((el.getAttribute('name') || '') + ' ' + (el.id || '')).toLowerCase();
    if (/card.?(number|num|no)\\b|cardnumber|\\bcc.?(number|num)\\b|\\bcvc\\b|\\bcvv\\b|\\bcsc\\b|security.?code/.test(hint)) { return 'card'; }
    return '';
  }`

let engine: string | null = null

/**
 * The engine as one expression, `function (doc, holder, action)`, with two
 * things changed around it (not in it): a secret field has no value and is
 * never named after one, and what has scrolled out above the window is still
 * on the page (the engine as it comes drops every ref above the fold once
 * the page has scrolled, as if it were hidden). Needs `secretKind` in scope.
 */
export function engineSource(): string {
  engine ??= `(function (doc, holder, action) {
  var naming = (${namingKit.toString()})(doc);
  var plainValue = naming.valueOf;
  var plainLabel = naming.labelOf;
  naming.valueOf = function (el) { return secretKind(el) ? '' : plainValue(el); };
  naming.labelOf = function (el) {
    var kind = secretKind(el);
    var label = plainLabel(el);
    if (!kind) { return label; }
    var held = el.getAttribute('value');
    return !label || (held && label === naming.clamp(held, 80)) ? (kind === 'card' ? 'card field' : 'password') : label;
  };
  var visibility = (${visibilityKit.toString()})(doc, doc.defaultView);
  var plainVisible = visibility.visible;
  visibility.visible = function (el) {
    if (plainVisible(el)) { return true; }
    var view = doc.defaultView;
    if (!view) { return false; }
    var rect = el.getBoundingClientRect();
    // Scrolled out above or to the left is still on the page; placed off the page itself is hidden.
    if (!(rect.bottom <= 0 || rect.right <= 0) || rect.bottom + view.scrollY <= 0 || rect.right + view.scrollX <= 0) { return false; }
    if (rect.width < 3 || rect.height < 3) { return false; }
    return visibility.shown(el) && !el.closest('[aria-hidden="true"], [inert]');
  };
  var kit = { naming: naming, identity: (${identityKit.toString()})(naming), visibility: visibility };
  return (${actInPageCore.toString()})(doc, holder, action, kit);
})`
  return engine
}

let watch: string | null = null

/** What every script below starts with: the engine, the marks, and the helpers they share. */
function preamble(who: string): string {
  watch ??= watchInPage.toString()
  return `  var w = window;
  var holder = w.__conduitActHolder || (w.__conduitActHolder = {});
  var secretKind = ${SECRET_KIND};
  var pressProbe = ${PRESS_PROBE};
  var engine = ${engineSource()};
  var act = function (a) { return engine(document, holder, a); };
  var watchFn = (${watch});
  var watch = function (stage, text) {
    try { watchFn(document, holder, stage, text, ${JSON.stringify(who)}); } catch (err) {}
  };
  var wait = function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
  // Sits out a scroll, so the pointer is aimed at a target that has stopped moving.
  var restAfterScroll = function () {
    return new Promise(function (resolve) {
      var sc = document.scrollingElement || document.documentElement;
      var x0 = sc ? sc.scrollLeft : 0;
      var y0 = sc ? sc.scrollTop : 0;
      requestAnimationFrame(function () {
        if (!sc || (sc.scrollLeft === x0 && sc.scrollTop === y0)) { return resolve(); }
        var done = false;
        var finish = function () {
          if (done) { return; }
          done = true;
          document.removeEventListener('scrollend', finish, true);
          clearTimeout(timer);
          resolve();
        };
        var timer = setTimeout(finish, 350);
        document.addEventListener('scrollend', finish, true);
      });
    });
  };`
}

const script = (who: string, body: string): string => `(function () {\n${preamble(who)}\n${body}\n})()`

/** Brings the target on screen, puts the pointer's ring on it, and says where it came to rest. */
function locateScript(who: string, action: HandsAction, focus: boolean, press: PressKey | null = null): string {
  const locate = { focus, kind: 'locate', ref: action.ref, selector: action.selector }
  // What the guard's probe hears of the words typed first: none, one word, or several.
  const typing = action.kind === 'type' ? (severalWords(action.text ?? '') ? 2 : 1) : 0
  return script(
    who,
    `  var locate = ${JSON.stringify(locate)};
  var found = act(locate);
  if (!found.success) { return Promise.resolve(JSON.stringify(found)); }
  watch('aim');
  // A witness for the real input about to arrive: a press that never reached the page isn't told as one that did.
  w.__conduitHit = null;
  document.addEventListener('pointerdown', function (e) {
    w.__conduitHit = { tag: e.target && e.target.tagName ? e.target.tagName : '?' };
  }, { capture: true, once: true });
  return restAfterScroll().then(function () {
    var settled = act(locate);
    var best = settled.success ? settled : found;
    watch('aim');
    var at = best.point;
    if (at && (at.x < 0 || at.y < 0 || at.x > window.innerWidth || at.y > window.innerHeight)) {
      return JSON.stringify({
        error: 'That element is still off-screen after scrolling to it, so it is hidden rather than clickable. Call elements again for what is really on the page.',
        success: false
      });
    }
    best.secret = secretKind(holder.aimed);
    // What the press is about to land on, for the guard. Left out when it can't be told, which is asked about as any press.
    ${press === null ? '' : `try { best.press = pressProbe(holder.aimed, ${JSON.stringify(press)}, ${typing}); } catch (err) {}`}
    return JSON.stringify(best);
  });`
  )
}

/** After the click: the field aimed at must be the one with the keys, or what's typed goes to the page. */
function focusProbeScript(who: string): string {
  return script(
    who,
    `  var aimed = holder.aimed;
  var active = document.activeElement;
  var tag = aimed && aimed.tagName ? aimed.tagName : '';
  var editable = !!(aimed && (aimed.isContentEditable === true || tag === 'INPUT' || tag === 'TEXTAREA'));
  return Promise.resolve(JSON.stringify({
    focused: editable && active === aimed,
    secret: secretKind(active),
    success: true,
    tag: active && active.tagName ? active.tagName : ''
  }));`
  )
}

/** How long the field with the keys is, and whether it has a selection to replace. */
const FIELD_STATE_SCRIPT = `(function () {
    try {
      var el = document.activeElement;
      if (!el) { return JSON.stringify({ success: true, field: false, len: -1 }); }
      var value = '';
      var hasStart = false;
      try {
        if (el.value !== undefined) { value = String(el.value || ''); }
        else if (el.isContentEditable) { value = el.textContent || ''; }
      } catch (e) {}
      try { hasStart = typeof el.selectionStart === 'number'; } catch (e) {}
      return JSON.stringify({ success: true, field: hasStart, len: value.length });
    } catch (err) {
      return JSON.stringify({ success: false });
    }
  })()`

/** Sets the field with the keys through its own setter: for a mask that refills as it's cleared. */
function directSetScript(value: string): string {
  const literal = JSON.stringify(value)
  return `(function () {
    try {
      var el = document.activeElement;
      if (!el) { return JSON.stringify({ success: false, error: 'no focused field' }); }
      var setVal = null;
      if (el.tagName === 'TEXTAREA') { setVal = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; }
      else if (el.tagName === 'INPUT') { setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; }
      if (setVal) { setVal.call(el, ${literal}); }
      else if ('value' in el) { el.value = ${literal}; }
      else if (el.isContentEditable) { el.textContent = ${literal}; }
      else { return JSON.stringify({ success: false, error: 'not a text field' }); }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return JSON.stringify({ success: true });
    } catch (err) {
      return JSON.stringify({ success: false, error: String(err) });
    }
  })()`
}

/** Marks the press, lets the page answer it, and reads the page again. */
function finishScript(who: string, settleMs: number): string {
  return script(
    who,
    `  watch('strike');
  return wait(${settleMs}).then(function () {
    try {
      var out = act({ kind: 'elements' });
      watch('sweep');
      out.hit = w.__conduitHit || null;
      return JSON.stringify(out);
    } catch (err) {
      return JSON.stringify({ note: 'The page changed before it could be re-read: ' + err, success: true });
    }
  });`
  )
}

/** What needs no real input: a read of the page, a jump to its top or bottom, a scroll inside one part of it. */
function scriptedScript(who: string, action: HandsAction, settleMs: number): string {
  return script(
    who,
    `  var result = act(${JSON.stringify(action)});
  if (!result.success || ${settleMs} <= 0) { return Promise.resolve(JSON.stringify(result)); }
  return wait(${settleMs}).then(function () {
    try {
      var after = act({ kind: 'elements' });
      result.elements = after.elements;
      result.delta = after.delta;
      result.url = after.url;
      result.title = after.title;
    } catch (err) {
      result.note = 'The page changed before it could be re-read: ' + err;
    }
    return JSON.stringify(result);
  });`
  )
}

/** How far a screenful is, whether there's anywhere to go, and a spot to wheel over. */
function scrollAnchorScript(who: string): string {
  return script(
    who,
    `  var sc = document.scrollingElement || document.documentElement;
  var track = sc.clientHeight || window.innerHeight;
  return Promise.resolve(JSON.stringify({
    page: Math.round(window.innerHeight * 0.9),
    point: { x: Math.round(window.innerWidth / 2), y: Math.round(track / 2) },
    span: sc.scrollHeight - track,
    success: true
  }));`
  )
}

function markScript(who: string, action: HandsAction): string {
  const locate = JSON.stringify({ kind: 'locate', ref: action.ref, selector: action.selector })
  if (action.kind === 'pin') {
    return script(
      who,
      `  var found = act(${locate});
  if (!found.success) { return JSON.stringify(found); }
  watch('pin', ${JSON.stringify(action.text ?? '')});
  return JSON.stringify({ acted: 'pinned ' + String(found.acted || 'it').replace(/^looking at /, ''), success: true });`
    )
  }
  if (action.kind === 'unpin') {
    const one = !!(action.ref || action.selector)
    return script(
      who,
      `${
        one
          ? `  var found = act(${locate});
  if (!found.success) { return JSON.stringify(found); }
  var gone = 'unpinned ' + String(found.acted || 'it').replace(/^looking at /, '');`
          : `  holder.aimed = null;
  var gone = 'cleared every pin';`
      }
  watch('unpin');
  return JSON.stringify({ acted: gone, success: true });`
    )
  }
  const hold = action.kind === 'hold'
  return script(
    who,
    `  var found = act({ kind: 'elements' });
  if (!found.success) { return JSON.stringify(found); }
  watch(${JSON.stringify(hold ? 'hold' : 'strobe')});
  found.acted = ${JSON.stringify(hold ? 'held the field' : 'strobed the field')};
  return JSON.stringify(found);`
  )
}

/** The pointer and its ring fade: the bot stopped, or the user took over. */
export function restScript(who: string): string {
  return script(who, `  watch('rest');\n  return 'true';`)
}

// --- The driver --------------------------------------------------------------

/** How long a press is given to land before the page is read again. */
const SETTLE_MS = 220
/** How long a click's re-render is given before the field is selected to be typed over. */
const TYPE_RENDER_SETTLE_MS = 120
const TYPE_CLEAR_ATTEMPTS = 2
/** The longest one round trip into a page takes: a click that starts a navigation tears the page down under its script. */
const ACT_TIMEOUT_MS = 8_000
/** How long a page the action opened is given to come in, so its answer can say what's on it. */
const LOAD_WAIT_MS = 4_000
const GLIDE_STEPS = 3
const GLIDE_MS = 36
const KEY_MS = 7
const WHEEL_STEPS = 12
const WHEEL_MS = 240

export const NAVIGATED = 'The page stopped answering right after — it is probably navigating. Call elements to see where you landed.'
const UNANSWERED = 'The page did not answer in time, so no input was sent. Call elements to see whether it is still the same page.'
const TYPE_FAILED_CLEAR =
  'The field kept refilling while it was being cleared, so nothing was typed — typing would only append to its old value. Click it again and retype.'
export const SECRET_FIELD =
  'That is a password or card field. You never type into those or read them. If you have the browser_vault tool, call it with target "preview" to fill a saved sign-in or card into this page without seeing it; otherwise ask the user to fill it in themselves, here or with the key button in the browser’s bar.'
export const USER_TOOK_OVER =
  'The user started using the page themselves, so you stopped. Their input comes first: look at the page again (elements) before doing anything more, and don’t undo what they did.'

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)

/** What the bot hears when an action in flight was stopped. */
export function stopped(reason: StopReason, done = ''): HandsResult {
  if (reason === 'paused') return { success: false, error: PAUSED }
  if (reason === 'user') return { success: false, error: done ? `${done} ${USER_TOOK_OVER}` : USER_TOOK_OVER }
  return { success: false, error: reason === 'gone' ? 'The page closed while you were using it.' : 'The action was cancelled.' }
}

const reasonOf = (signal: AbortSignal): StopReason => (signal.reason === 'user' || signal.reason === 'paused' || signal.reason === 'gone' ? signal.reason : 'cancelled')

type Trip = { kind: 'failed'; error: string } | { kind: 'answered'; result: HandsResult & Record<string, unknown> } | { kind: 'silent' }

/**
 * One round trip into the page. A page that goes somewhere else under its
 * script never answers it, so the trip ends as silent the moment the tab
 * starts for another page (since `loads`, the count when the action began).
 */
async function trip(page: HandsPage, code: string, loads = page.loads()): Promise<Trip> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let poll: ReturnType<typeof setInterval> | undefined
  const late = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), ACT_TIMEOUT_MS)
    poll = setInterval(() => {
      if (page.loads() !== loads) resolve(undefined)
    }, 50)
  })
  let raw: unknown
  try {
    if (page.loads() !== loads) return { kind: 'silent' }
    // A page that replaced Promise answers with a thenable the bridge can't wait on: an async function adopts it.
    raw = await Promise.race([page.run(`(async () => (${code}))()`).catch((error: unknown) => new Error(String(error))), late])
  } finally {
    clearTimeout(timer)
    clearInterval(poll)
  }
  if (raw === undefined) return { kind: 'silent' }
  if (raw instanceof Error) return { kind: 'failed', error: `The page rejected the action: ${raw.message}` }
  if (typeof raw !== 'string' || !raw) return { kind: 'failed', error: 'The page did not answer the action.' }
  try {
    return { kind: 'answered', result: JSON.parse(raw) as HandsResult & Record<string, unknown> }
  } catch {
    return { kind: 'failed', error: 'The page did not answer the action.' }
  }
}

async function glideTo(page: HandsPage, to: { x: number; y: number }): Promise<void> {
  const from = page.pointer
  const start = { x: from.x, y: from.y }
  for (let step = 1; step <= GLIDE_STEPS; step++) {
    const progress = easeOut(step / GLIDE_STEPS)
    page.send({ type: 'mouseMove', x: Math.round(start.x + (to.x - start.x) * progress), y: Math.round(start.y + (to.y - start.y) * progress) })
    await sleep(GLIDE_MS / GLIDE_STEPS)
  }
  page.pointer = { x: to.x, y: to.y, placed: true }
}

async function clickAt(page: HandsPage): Promise<void> {
  const { x, y } = page.pointer
  page.send({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
  page.send({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
  await sleep(KEY_MS)
}

/** Wheels `down` pixels at the pointer; negative scrolls up. The channel's delta is the other way round. */
async function wheelBy(page: HandsPage, down: number): Promise<void> {
  let sent = 0
  for (let step = 1; step <= WHEEL_STEPS; step++) {
    const soFar = Math.round(down * easeOut(step / WHEEL_STEPS))
    const notch = soFar - sent
    sent = soFar
    if (notch) page.send({ type: 'mouseWheel', x: page.pointer.x, y: page.pointer.y, deltaX: 0, deltaY: -notch })
    await sleep(WHEEL_MS / WHEEL_STEPS)
  }
}

async function press(page: HandsPage, key: Pick<PressedKey, 'keyCode' | 'modifiers' | 'types'>): Promise<void> {
  const held = key.modifiers ? { modifiers: key.modifiers } : {}
  page.send({ type: 'keyDown', keyCode: key.keyCode, ...held })
  if (key.types) page.send({ type: 'char', keyCode: key.keyCode, ...held })
  page.send({ type: 'keyUp', keyCode: key.keyCode, ...held })
  await sleep(KEY_MS)
}

/** Selects all of the field with the keys: the computer's own chord, which types nothing. */
async function selectAll(page: HandsPage): Promise<void> {
  await press(page, { keyCode: 'a', modifiers: [page.mac ? 'meta' : 'control'], types: false })
}

async function typeText(page: HandsPage, value: string, signal: AbortSignal): Promise<number> {
  let typed = 0
  for (const character of value) {
    if (signal.aborted) return typed
    await press(page, character === '\n' ? { keyCode: 'Enter', types: true } : { keyCode: character, types: true })
    typed += 1
  }
  return typed
}

type FieldState = { ok: false } | { ok: true; field: false } | { ok: true; field: true; len: number }

async function readField(page: HandsPage): Promise<FieldState> {
  const read = await trip(page, FIELD_STATE_SCRIPT)
  if (read.kind !== 'answered' || !read.result.success) return { ok: false }
  const state = read.result as unknown as { field: boolean; len: number }
  return state.field ? { ok: true, field: true, len: state.len } : { ok: true, field: false }
}

/** Replaces the whole value of the field with the keys. */
async function replaceField(page: HandsPage, value: string, signal: AbortSignal): Promise<{ error?: string; typed: number }> {
  await sleep(TYPE_RENDER_SETTLE_MS)
  for (let cleared = 0; cleared <= TYPE_CLEAR_ATTEMPTS; cleared++) {
    if (signal.aborted) return { typed: 0 }
    await selectAll(page)
    const state = await readField(page)
    // Not a field with a selection to check, or already empty: what's typed replaces what's selected.
    if (!state.ok || !state.field || state.len === 0) break
    if (cleared === TYPE_CLEAR_ATTEMPTS) {
      // Keys can't empty it (a money or date mask keeps refilling): its value is set directly.
      const set = await trip(page, directSetScript(value))
      return set.kind === 'answered' && set.result.success ? { typed: [...value].length } : { error: TYPE_FAILED_CLEAR, typed: 0 }
    }
    if (cleared > 0) {
      // The selection was lost to a re-render: the caret goes to the end and each character is taken back.
      await press(page, { keyCode: 'End', types: false })
      for (let i = 0; i < state.len && !signal.aborted; i++) await press(page, { keyCode: 'Backspace', types: false })
      const after = await readField(page)
      if (after.ok && after.field && after.len === 0) break
    } else {
      // Selected: one Backspace empties it, and a field that's empty after it is one the keys reach.
      await press(page, { keyCode: 'Backspace', types: false })
      const after = await readField(page)
      if (!after.ok || !after.field || after.len === 0) break
    }
  }
  return { typed: await typeText(page, value, signal) }
}

/**
 * The action took the tab to another page: it's given a moment to come in,
 * and the answer says what's on it, so the bot needn't ask.
 */
export async function landed(page: HandsPage, acted: string): Promise<HandsResult> {
  const until = Date.now() + LOAD_WAIT_MS
  await sleep(150)
  while (page.loading() && Date.now() < until) await sleep(100)
  if (page.loading()) return { acted, note: NAVIGATED, success: true }
  await sleep(150)
  const read = await trip(page, scriptedScript(page.who, { kind: 'elements' }, 0))
  if (read.kind !== 'answered' || !read.result.success) return { acted, note: NAVIGATED, success: true }
  return { ...read.result, acted, note: 'That opened another page: this is what is on it.', success: true }
}

function describeDone(action: HandsAction, target: string): string {
  if (action.kind === 'type') return `typed into ${target}${action.submit ? ' and submitted' : ''}`
  if (action.kind === 'press') return `pressed ${action.key ?? ''} on ${target}`
  if (action.kind === 'hover') return `hovered over ${target}`
  return `clicked ${target}`
}

/** Whether the page says the same press twice: the same control's words on the same site. */
function samePress(before: unknown, after: unknown): boolean {
  const a = pressProbe(before)
  const b = pressProbe(after)
  if (!a || !b) return !a && !b && before === after
  return a.label === b.label && a.site === b.site && a.control === b.control && a.mode === b.mode
}

const isPageRoot = (tag: string | undefined): boolean => {
  const name = (tag ?? '').toUpperCase()
  return !name || name === 'BODY' || name === 'HTML'
}

/** The press an action makes, for the guard: a click, Enter, Space, or none (a hover, typing with no Enter, any other key). */
export type PressKey = '' | 'Enter' | 'Space'
export function pressOf(action: HandsAction, key: PressedKey | null): PressKey | null {
  if (action.kind === 'click') return ''
  if (action.kind === 'type') return action.submit ? 'Enter' : null
  if (action.kind !== 'press' || !key) return null
  // Shift+Enter is a new line where words are written.
  if (key.keyCode === 'Enter') return key.modifiers?.length ? null : 'Enter'
  return key.keyCode === ' ' ? 'Space' : null
}

/**
 * The guard's say on a press before it goes in (sharedBrowserGuard.ts): what
 * the page said it lands on (null when it couldn't say), the driver's name for
 * the target, and the words typed first. `refuse` is the bot's answer when the
 * press is held or denied; `waited` says the user took time, so the target is
 * looked at again.
 */
export type HandsGuard = (press: unknown, target: string, typed: string | undefined) => Promise<{ refuse?: HandsResult; waited?: boolean }>

/** Looks at the target, walks the pointer over, and acts on it for real. */
async function drive(page: HandsPage, action: HandsAction, signal: AbortSignal, guard?: HandsGuard): Promise<HandsResult> {
  const key = action.kind === 'press' ? pressedKey(action.key ?? 'Enter') : null
  if (key && 'error' in key) return { success: false, error: key.error }
  const loads = page.loads()
  const pressing = pressOf(action, key)
  // A key must not come after a click, which would use the control: the page gives it the keys instead.
  const locate = locateScript(page.who, action, action.kind === 'press', pressing)
  const located = await trip(page, locate)
  if (located.kind === 'failed') return { success: false, error: located.error }
  if (located.kind === 'silent') return { success: false, error: UNANSWERED }
  let found = located.result
  if (!found.success) return found
  if (!found.point) return { success: false, error: 'Could not work out where that element is on screen.' }
  if (signal.aborted) return stopped(reasonOf(signal))
  const target = String(found.acted ?? '').replace(/^looking at /, '')
  const secret = typeof found.secret === 'string' && found.secret !== ''

  if (action.kind === 'type' && secret) return { success: false, error: SECRET_FIELD }
  if (key && secret && key.types) return { success: false, error: SECRET_FIELD }
  if (action.kind === 'type' && found.typable === false) {
    return { success: false, error: `${target || 'That'} is not a text field, so typing into it would only select the text under the pointer. Click it if it opens one, then type into that.` }
  }
  if (key && key.printable && action.allowShortcut !== true && isPageRoot(found.tag)) {
    return { success: false, error: `Refused to press a printable key on ${found.tag || 'body'}. That would be a page shortcut; pass allow_shortcut to opt in.` }
  }

  // A press that buys, sends or deletes waits here for the user's say, before any input goes in. `null` from the page is a press that presses nothing.
  const landing = (found as { press?: unknown }).press
  if (guard && pressing !== null && landing !== null) {
    const ruling = await guard(landing, target, action.kind === 'type' ? action.text : undefined)
    if (ruling.refuse) return ruling.refuse
    if (signal.aborted) return stopped(reasonOf(signal))
    if (ruling.waited) {
      // The page had time to change under the question: what's pressed is what was asked about, or nothing.
      const again = await trip(page, locate)
      const now = again.kind === 'answered' && again.result.success ? again.result : null
      if (!now?.point || !samePress(landing, (now as { press?: unknown }).press)) return { success: false, error: GUARD_PAGE_CHANGED }
      found = now
    }
  }
  if (!found.point) return { success: false, error: 'Could not work out where that element is on screen.' }

  await glideTo(page, found.point)
  if (signal.aborted) return stopped(reasonOf(signal))

  if (action.kind === 'click') {
    await clickAt(page)
  } else if (action.kind === 'type') {
    const value = action.text ?? ''
    page.focus()
    await clickAt(page)
    if (signal.aborted) return stopped(reasonOf(signal))
    const probe = await trip(page, focusProbeScript(page.who))
    const state = probe.kind === 'answered' ? (probe.result as { focused?: boolean; secret?: string; tag?: string }) : null
    if (state?.secret) return { success: false, error: SECRET_FIELD }
    if (!state?.focused) return { success: false, error: `target is not focused (${state?.tag || 'the page'}); nothing typed` }
    if (signal.aborted) return stopped(reasonOf(signal))
    const outcome = await replaceField(page, value, signal)
    if (outcome.error) return { success: false, error: outcome.error }
    if (signal.aborted) {
      return stopped(reasonOf(signal), `Typing stopped after ${outcome.typed} of ${[...value].length} characters.`)
    }
    if (action.submit) await press(page, { keyCode: 'Enter', types: true })
  } else if (key) {
    page.focus()
    await press(page, key)
  }
  // A hover is the walk and nothing else: the pointer is on the target.

  const after = await trip(page, finishScript(page.who, SETTLE_MS), loads)
  const acted = describeDone(action, target)
  // The input went in as real input, so a page that won't answer the read is one that went somewhere.
  if (after.kind !== 'answered') return landed(page, acted)
  const { hit, ...result } = after.result as HandsResult & { hit?: { tag: string } | null }
  if (!hit && (action.kind === 'click' || action.kind === 'type')) {
    return { ...result, success: false, error: `The pointer input never reached the page, so nothing was ${acted.split(' ')[0]}.` }
  }
  return { ...result, acted, success: true }
}

/** Scrolls the page as a hand does, by its wheel, so what a page does as it scrolls happens. */
async function driveScroll(page: HandsPage, action: HandsAction, signal: AbortSignal): Promise<HandsResult> {
  const anchored = await trip(page, scrollAnchorScript(page.who))
  if (anchored.kind === 'failed') return { success: false, error: anchored.error }
  if (anchored.kind === 'silent') return { acted: 'scrolled', note: NAVIGATED, success: true }
  const anchor = anchored.result as HandsResult & { page?: number; span?: number }
  if (!anchor.span) return { success: true, acted: 'scrolled the page', note: 'The page has nothing to scroll — it all fits already.' }
  // The wheel turns where the pointer already is; it goes to the middle only if it has been nowhere.
  if (!page.pointer.placed && anchor.point) await glideTo(page, anchor.point)
  if (signal.aborted) return stopped(reasonOf(signal))
  await wheelBy(page, action.amount ?? anchor.page ?? 600)
  const after = await trip(page, finishScript(page.who, SETTLE_MS))
  if (after.kind !== 'answered') return { acted: 'scrolled the page', note: NAVIGATED, success: true }
  const { hit: _hit, ...result } = after.result as HandsResult & { hit?: unknown }
  return { ...result, acted: 'scrolled the page', success: true }
}

/** One of the bot's actions on a page, start to finish. */
export async function actOnPage(page: HandsPage, action: HandsAction, signal: AbortSignal, guard?: HandsGuard): Promise<HandsResult> {
  if (signal.aborted) return stopped(reasonOf(signal))
  if (action.kind === 'pin' || action.kind === 'unpin' || action.kind === 'hold' || action.kind === 'strobe') {
    const marked = await trip(page, markScript(page.who, action))
    if (marked.kind === 'failed') return { success: false, error: marked.error }
    return marked.kind === 'answered' ? marked.result : { acted: action.kind, note: NAVIGATED, success: true }
  }
  if (action.kind === 'click' || action.kind === 'hover' || action.kind === 'press' || action.kind === 'type') return drive(page, action, signal, guard)
  // A plain scroll is a wheel. A jump to an end isn't (no hand wheels to the bottom of a long page), nor a scroll inside one part.
  if (action.kind === 'scroll' && !action.to && !action.ref && !action.selector) return driveScroll(page, action, signal)
  const scripted = await trip(page, scriptedScript(page.who, action, action.kind === 'elements' ? 0 : SETTLE_MS))
  if (scripted.kind === 'failed') return { success: false, error: scripted.error }
  return scripted.kind === 'silent' ? { acted: action.kind, note: NAVIGATED, success: true } : scripted.result
}
