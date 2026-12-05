/**
 * A chat window's gone chat, as the main window's Needs you lists key it (issue 1300): the dashboard on screen's rows
 * carry no host, a kept dashboard's rows carry its address. Kept free of Electron so the rule is tested on its own.
 */
export function chatGoneForMain(
  id: string,
  dashboard: string | null | undefined,
  shownHost: string | null | undefined
): { id: string; host?: string } {
  return dashboard && dashboard !== shownHost ? { id, host: dashboard } : { id }
}
