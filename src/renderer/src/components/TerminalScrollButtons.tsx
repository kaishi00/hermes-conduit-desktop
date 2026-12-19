import type { MouseEvent } from 'react'
import type { Terminal } from '@xterm/xterm'
import { t } from '@shared/i18n'
import { Icon } from './icons'
import '../styles/terminalTabs.css'

/**
 * Page the active terminal up or down (desktop#2147): local scrollback when the
 * terminal is in its normal buffer, or Page Up/Down to a fullscreen program that
 * owns its viewport. Shared by the folder Code tab bar and the resume screen,
 * which draws no tab bar of its own.
 */
export function TerminalScrollButtons({ clients, active, exited }: {
  clients: Map<string, Terminal>
  active: string
  /** The shell has ended: a fullscreen program no longer takes paging keys. */
  exited: boolean
}) {
  // A primary press should not blur the terminal the user is reading.
  // Keep the normal focus behavior for keyboard and toolbar navigation.
  function preserveTerminalMouseFocus(event: MouseEvent<HTMLButtonElement>) {
    if (event.button === 0 && clients.get(active)?.element?.contains(document.activeElement)) event.preventDefault()
  }
  function scroll(by: -1 | 1) {
    const terminal = clients.get(active)
    if (!terminal) return
    if (terminal.buffer.active.type === 'normal') {
      // Read local scrollback without sending keys to the shell.
      terminal.scrollPages(by)
    } else if (!exited) {
      // A fullscreen program owns its viewport. An explicit click is
      // equivalent to pressing Page Up/Down in this pane, not a shell command.
      terminal.input(by === -1 ? '\x1b[5~' : '\x1b[6~', true)
    }
  }
  return (
    <>
      <button className="terminal-action" aria-label={t('Scroll up')} title={t('Scroll up')} onMouseDown={preserveTerminalMouseFocus} onClick={() => scroll(-1)}><Icon name="chevronUp" /></button>
      <button className="terminal-action" aria-label={t('Scroll down')} title={t('Scroll down')} onMouseDown={preserveTerminalMouseFocus} onClick={() => scroll(1)}><Icon name="chevronDown" /></button>
    </>
  )
}
