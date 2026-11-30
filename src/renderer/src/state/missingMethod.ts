/**
 * Whether the gateway has no such method: JSON-RPC `-32601`, or the words
 * Hermes and its older gateways answer it with. A slow or refused call is
 * never one, so it's never retried as a missing method.
 */
export function isMissingMethod(error: unknown): boolean {
  if ((error as { code?: unknown } | null)?.code === -32601) return true
  return /method not found|unknown method|no such method|-32601/i.test(error instanceof Error ? error.message : String(error))
}
