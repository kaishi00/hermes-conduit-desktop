import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const app = readFileSync(new URL('../src/renderer/src/App.tsx', import.meta.url), 'utf8')
const chatWindow = readFileSync(new URL('../src/renderer/src/components/ChatWindow.tsx', import.meta.url), 'utf8')

it('keeps the workstream open in a Bot Chat’s Work panel for that chat', () => {
  // Brought back for the chat on screen, by dashboard and chat, never dropped by a move to another bot or tab.
  expect(app).toMatch(/setWorkBeside\(besideKey \? \(besideByChat\.current\.get\(besideKey\) \?\? null\) : null\)\s*\}, \[besideKey\]\)/)
  expect(app).not.toMatch(/useEffect\(\(\) => setWorkBeside\(null\)/)
  // Every open, Back and Open Chat goes through the kept copy.
  expect(app.match(/setWorkBeside\(/g)).toHaveLength(2)
  expect(app).toContain('onBack={() => keepWorkBeside(null)}')
  expect(app).toContain('keepWorkBeside({ id: item.sessionId')
  // Clicking a workstream link or card in a Bot Chat opens it in the Work panel instead of replacing the Bot Chat.
  expect(app).toContain('opensInWorkPanel(')
  expect(app).toContain("openTabRef.current('work')")
  expect(chatWindow).toContain('opensInWorkPanel(')
  expect(chatWindow).toContain("openTab('work')")
  expect(chatWindow.match(/setWorkBeside\(/g)).toHaveLength(2)
})
