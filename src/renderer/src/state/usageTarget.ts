/** An advisory comparison against the requested profile's recorded session input + output count (sessions started within the requested period).
 * No currency, provider quota or billing-account attribution. Never treat missing counts as zero. */
export function observedTokens(raw: unknown, days: number): number | null {
  if (!raw || typeof raw !== 'object' || !('period_days' in raw) || raw.period_days !== days || !('totals' in raw)) return null
  const totals = raw.totals
  if (!totals || typeof totals !== 'object') return null
  const exact = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
  const input = exact('total_input' in totals ? totals.total_input : null)
  const output = exact('total_output' in totals ? totals.total_output : null)
  return input !== null && output !== null && Number.isSafeInteger(input + output) ? input + output : null
}
export function tokenTarget(raw: string): number | null {
  if (!/^[1-9]\d{0,14}$/.test(raw)) return null
  return Number(raw)
}
