import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The open chat's header menu is built in App (desktop#1244), where a mounted ChatHeader test cannot reach it: it is
 * handed its items. These source pins keep the wiring honest: which lines the header skips, that Copy is offered, and
 * that a move of the open chat goes through its own setFolder while another chat's goes through moveChat.
 */
const app = () => readFileSync(join(__dirname, '../src/renderer/src/App.tsx'), 'utf8')
const squash = (text: string) => text.replace(/\s+/g, ' ')

describe('the App-side wiring of the open chat’s header menu (desktop#1244)', () => {
  it('reads App (positive control)', () => {
    expect(squash(app())).toContain('const menuItemsFor = (row: ChatRow')
  })

  it('skips Open Beside and Open in New Tab, and keeps Open in New Window', () => {
    const source = squash(app())
    expect(source).toContain("menuItemsFor(openRow, { skip: ['openBeside', 'openInTab'], folder: chat.cwd })")
    expect(source).not.toMatch(/skip: \[[^\]]*'openInWindow'/)
  })

  it('passes copy to the menu, and marks the open chat’s folder', () => {
    const source = squash(app())
    expect(source).toContain('copy: copyToClipboard,')
    expect(source).toContain('folder: more?.folder')
  })

  it('moves the open chat through its own setFolder and any other chat through moveChat', () => {
    const source = squash(app())
    expect(source).toContain('if (row.id === (chat.storedId ?? selected.id)) await setFolder(target.path) else await moveChat(gateway.rpc, gateway.http, row.id, row.profile, target.path, status.sessionAuthority === true)')
  })
})
