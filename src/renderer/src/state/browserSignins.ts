import { t } from '../../../shared/i18n'
import type { SigninsCopied } from '../../../shared/sharedBrowser'

/** What copying a browser's sign-ins did, in words: how many came in, or why none could (main/browserSignins.ts). */
export function signinsCopiedNote(copied: SigninsCopied, browser: string, bot: string): string {
  if (copied.ok)
    return copied.copied === 0 && copied.skipped > 0
      ? t('{browser}’s sign-ins were found, but {bot}’s browser didn’t take them. Try again in a moment.', { browser, bot })
      : copied.copied === 0
        ? t('{browser} isn’t signed in to any site on this computer.', { browser })
        : t('Copied your sign-ins from {browser}. Reload a page in {bot}’s browser to see it signed in.', { browser, bot })
  if (copied.failure === 'in-use') return t('{browser} is holding its sign-ins right now. Quit {browser}, then copy again.', { browser })
  if (copied.failure === 'locked') return t('{browser} keeps its sign-ins locked to itself on this computer, so they can’t be copied. Sign in in {bot}’s browser instead.', { browser, bot })
  if (copied.failure === 'failed') return t('{browser}’s sign-ins couldn’t be copied. Try again in a moment.', { browser })
  if (copied.failure === 'not-found') return t('{browser} isn’t on this computer anymore.', { browser })
  return t('{browser} didn’t answer. Try again in a moment.', { browser })
}
