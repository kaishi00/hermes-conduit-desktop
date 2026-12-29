import { locale, t } from '@shared/i18n'
import type { StepLimit } from '../state/stepLimit'
import { spanText } from '../state/runs'
import { useElapsed } from './Elapsed'

/** Most commands end long before their limit: a bar for each would only flash by. */
const COMMAND_SHOWS_AFTER_S = 5

const shows = (elapsed: number, limit: StepLimit) => !!limit.wait || elapsed >= COMMAND_SHOWS_AFTER_S

/** "· up to 1m 30s", beside a running step's count. */
export function StepLimitText({ since, limit }: { since: number; limit: StepLimit }) {
  const elapsed = useElapsed(since)
  const time = spanText(limit.seconds, locale())
  return time && shows(elapsed, limit) ? <span className="time"> · {t('up to {time}', { time })}</span> : null
}

/**
 * How far a running step is toward the longest it can last (state/stepLimit.ts). Drawn only: the times
 * beside it say the same in words. It stays full past the limit, as the host can take a moment to answer.
 */
export function StepLimitBar({ since, limit }: { since: number; limit: StepLimit }) {
  const elapsed = useElapsed(since)
  if (!shows(elapsed, limit)) return null
  return (
    <span className={`step-limit${limit.wait ? '' : ' command'}`} aria-hidden="true">
      <span style={{ width: `${Math.min(1, elapsed / limit.seconds) * 100}%` }} />
    </span>
  )
}
