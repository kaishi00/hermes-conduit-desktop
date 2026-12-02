/**
 * Export Chat… (desktop issue 1069), from a chat row's menu and the open
 * chat's ⋯ menu: Hermes' own export of the chat (its row and every message,
 * as JSON), the file Hermes Desktop's Export session saves and the
 * dashboard's Import reads back, saved where the person picks. A failure is
 * told; a cancelled save says nothing.
 */
export async function exportChat(id: string, profile: string | undefined, title: string, tell: (text: string) => unknown): Promise<void> {
  let outcome: string
  try {
    outcome = await window.conduit.saveChatExport(id, profile, title)
  } catch (error) {
    outcome = error instanceof Error ? error.message : String(error)
  }
  if (outcome !== 'saved' && outcome !== 'cancelled') void tell(outcome)
}
