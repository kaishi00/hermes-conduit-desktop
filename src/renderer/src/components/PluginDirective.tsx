/**
 * A transcript directive a Hermes Desktop plugin claims, drawn by the plugin
 * inline in the reply (plugins/directives.ts). Where no plugin that is on
 * claims the name, `fallback` stands: the text as written, or Conduit's card
 * for Hermes Desktop. A throw shows as a small mark with the error, never a
 * dead reply, and the next render gets a fresh try.
 */
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { $directiveClaims, directiveAttributes, type DirectiveClaim } from '../plugins/directives'
import { PluginBoundary } from './PluginPiece'

/** The reply a directive sits in: its chat's session, and whether it is still streaming. */
export const DirectivePlace = createContext<{ sessionId: string | null; streaming: boolean }>({ sessionId: null, streaming: false })

const subscribe = (change: () => void) => $directiveClaims.listen(change)
const claims = () => $directiveClaims.get()

function Drawn({ claim, attrs, source }: { claim: DirectiveClaim; attrs: Record<string, string>; source: string }) {
  const place = useContext(DirectivePlace)
  return <>{(claim.render({ attrs, source, streaming: place.streaming, sessionId: place.sessionId }) as ReactNode) ?? null}</>
}

/** `source` is the directive as the agent wrote it; its attributes are read from it Hermes' way. */
export function PluginDirective({ name, source, fallback }: { name: string; source: string; fallback: ReactNode }) {
  const claim = useSyncExternalStore(subscribe, claims, claims).get(name.toLowerCase())
  // The same object while the words stay the same, so a card's effects don't run again on every render. The body is
  // everything between the first brace and the last, so a quoted value holding a brace reads as written.
  const attrs = useMemo(() => directiveAttributes(source.includes('{') && source.endsWith('}') ? source.slice(source.indexOf('{') + 1, -1) : undefined), [source])
  // Another text in this place, or a new render from the plugin, gets a fresh try after a throw.
  const tryKey = useMemo(() => ({}), [source, claim?.render])
  if (!claim) return <>{fallback}</>
  return (
    <span className="hp-surface plugin-directive" data-plugin-directive={claim.key}>
      <PluginBoundary name={claim.pluginId} what={`its ::${name.toLowerCase()} card`} inline resetOn={tryKey}>
        <Drawn claim={claim} attrs={attrs} source={source} />
      </PluginBoundary>
    </span>
  )
}
