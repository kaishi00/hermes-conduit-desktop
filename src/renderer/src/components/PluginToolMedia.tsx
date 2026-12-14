/**
 * A reply's `MEDIA:` file drawn by the plugin whose package's tool made it
 * (plugins/toolMedia.ts). Every other file, and a renderer that throws or
 * draws nothing, keeps `fallback`, Conduit's own card or picture.
 */
import { Component, createContext, Fragment, isValidElement, useContext, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { gateway } from '../gateway'
import { readDataUrlPath } from '../state/gatewayPictures'
import { mediaKind } from '../state/media'
import { baseName } from '../state/text'
import type { TranscriptItem } from '../state/transcript'
import { $toolMediaClaims, $toolOwnersRead, claimFor, claimMatches, effectiveCall, mimeOf, noteUnownedTool, packageOf, producingCall, scannedItems, toolOwners, toolOwnersKnown, type ProducingCall, type ToolMediaClaim } from '../plugins/toolMedia'

/** The chat a reply sits in, kept current on the one object so a delta doesn't draw every reply again. */
export interface MediaChat {
  items: readonly TranscriptItem[]
  profile?: string
  sessionId: string | null
}
export const MediaPlace = createContext<{ current: MediaChat } | null>(null)
/** The reply's own item, the end of the search for the call that made a file. */
export const ReplyItemKey = createContext<string | null>(null)

const claimsNow = () => $toolMediaClaims.get()
const listenClaims = (change: () => void) => $toolMediaClaims.listen(change)
const readNow = () => $toolOwnersRead.get()
const listenRead = (change: () => void) => $toolOwnersRead.listen(change)

class FallBack extends Component<{ name: string; fallback: ReactNode; resetOn: unknown; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: Error) {
    console.error(`[plugin ${this.props.name}] its media renderer threw; the built-in card stands`, error)
  }
  componentDidUpdate(before: { resetOn: unknown }) {
    if (this.state.failed && before.resetOn !== this.props.resetOn) this.setState({ failed: false })
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** A renderer that draws nothing: no node, `0`, an empty list, a lone fragment with nothing in it. */
function drawsNothing(value: ReactNode): boolean {
  if (value === null || value === undefined || value === false || value === true || value === '') return true
  if (typeof value === 'number') return value === 0
  if (Array.isArray(value)) return value.every(drawsNothing)
  if (isValidElement(value) && value.type === Fragment) return drawsNothing((value.props as { children?: ReactNode }).children)
  return false
}

function Drawn({ claim, call, path, profile, sessionId, fallback }: { claim: ToolMediaClaim; call: ProducingCall; path: string; profile?: string; sessionId: string | null; fallback: ReactNode }) {
  // One file object per path, so a renderer's effects on it don't run again on every render.
  const file = useMemo(
    () => ({
      path,
      name: baseName(path),
      kind: mediaKind(path),
      mime: mimeOf(path),
      resolveUrl: async (): Promise<string> => {
        const answer = (await gateway.http('GET', readDataUrlPath(path, profile))) as { dataUrl?: unknown } | null
        if (typeof answer?.dataUrl !== 'string' || !answer.dataUrl.startsWith('data:')) throw new Error(`Couldn't read ${baseName(path)}`)
        return answer.dataUrl
      }
    }),
    [path, profile]
  )
  const drawn = claim.render({ file, toolName: call.toolName, toolCallId: call.toolCallId, args: call.args, result: call.result, sessionId, fallback }) as ReactNode
  // Nothing drawn (no node, `0`, an empty list, an empty fragment) keeps the card.
  return <>{drawsNothing(drawn) ? fallback : drawn}</>
}

export interface ToolMediaScope {
  claims: readonly ToolMediaClaim[]
  chat: MediaChat | null
  key: string | null
  /** The tool owners read so far: a claim turns into a renderer once the package's owners arrive. */
  owned: number
}

/**
 * The parts of a chat a media lookup reads, in the order its memo keys them: one place that names them, so a new part
 * reaches every lookup and its keys together (issue 1564's review). The items are the ones the lookup scans, the same
 * list while a reply streams, so the scan runs on the first draw after a new message or a finished tool, not on every
 * frame (issue 1818).
 */
export function useMediaChatParts(chat: MediaChat | null, key: string | null): [readonly TranscriptItem[] | null, string | undefined, string | null] {
  const last = useRef<readonly TranscriptItem[] | null>(null)
  const scanned = chat && key ? scannedItems(chat.items, key, last.current) : null
  last.current = scanned
  return [scanned, chat?.profile, chat?.sessionId ?? null]
}

/** What deciding a reply's files takes: the renderers, the chat and the reply. It draws again when either changes. */
export function useToolMediaScope(): ToolMediaScope {
  const claims = useSyncExternalStore(listenClaims, claimsNow, claimsNow)
  const owned = useSyncExternalStore(listenRead, readNow, readNow)
  const place = useContext(MediaPlace)
  return { claims, chat: place?.current ?? null, key: useContext(ReplyItemKey), owned }
}

/** The claim and call that draw `path`, or null for the built-in card. */
export function toolMediaFor({ claims, chat, key }: ToolMediaScope, path: string): { claim: ToolMediaClaim; call: ProducingCall; chat: MediaChat } | null {
  if (!claims.length || !chat || !key) return null
  // `chat.items` is the scanned list (useMediaChatParts), cut at the reply.
  const found = producingCall(chat.items, null, path)
  if (!found) return null
  const call = effectiveCall(found)
  if (!claims.some(claim => claim.tools.some(pattern => claimMatches(pattern, call.toolName)))) return null
  const owners = toolOwners(chat.profile)
  const claim = claimFor(claims, call.toolName, owners, packageOf, toolOwnersKnown(chat.profile))
  // A claimed tool nobody owns yet (an MCP server still connecting): ownership is read again in a while.
  if (!claim && !owners.some(owner => owner.tools.has(call.toolName))) noteUnownedTool(chat.profile)
  return claim ? { claim, call, chat } : null
}

/** `fallback` (Conduit's card or picture), or the owning plugin's renderer in its place. */
export function PluginToolMedia({ path, fallback }: { path: string; fallback: ReactNode }) {
  const { claims, chat, key, owned } = useToolMediaScope()
  // The call behind the file is looked for once per reply and file, not on every draw of the same chat (a nit in #1564).
  const [items, profile, sessionId] = useMediaChatParts(chat, key)
  const media = useMemo(
    () => toolMediaFor({ claims, chat: chat && items && { items, profile: chat.profile, sessionId }, key, owned }, path),
    // `chat` itself is read only for what the parts name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [claims, items, profile, sessionId, key, owned, path]
  )
  // A renderer that threw tries again for another file or a new render.
  const tryKey = useMemo(() => ({}), [path, media?.claim.render])
  if (!media) return <>{fallback}</>
  return (
    <div className="hp-surface plugin-tool-media" data-plugin-tool-media={media.claim.key}>
      <FallBack name={media.claim.pluginId} fallback={fallback} resetOn={tryKey}>
        <Drawn claim={media.claim} call={media.call} path={path} profile={media.chat.profile} sessionId={media.chat.sessionId} fallback={fallback} />
      </FallBack>
    </div>
  )
}
