/**
 * The Mac's window buttons (the traffic lights) as macOS draws them. macOS 27
 * draws them larger: from y 23 to 37 at the same place, where earlier ones
 * end near y 36, so the rail's first face and its badge sat under them
 * (desktop issue 1576). The rail starts lower there (app.css,
 * `data-window-buttons`).
 */
export type WindowButtons = 'large' | 'standard'

export function windowButtons(platform: string, systemVersion: string | undefined): WindowButtons | null {
  if (platform !== 'darwin') return null
  const major = Number.parseInt(systemVersion ?? '', 10)
  return Number.isFinite(major) && major >= 27 ? 'large' : 'standard'
}
