/**
 * The chat windows open at the last quit, kept in open-chat-windows.json in
 * the data folder so the next launch opens them again (issue 931). See
 * shared/reopenChatWindows.ts for what's kept.
 */
import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomicWrite'
import { readReopenEntries, type ReopenEntry } from '../shared/reopenChatWindows'

const path = () => join(app.getPath('userData'), 'open-chat-windows.json')

/** The windows to reopen; none when the file is missing or unreadable. */
export function readOpenChatWindows(): ReopenEntry[] {
  try {
    return readReopenEntries(JSON.parse(readFileSync(path(), 'utf8')))
  } catch {
    return []
  }
}

/** Keeps the list; an unwritable file only means the next launch reopens what it last held. */
export function writeOpenChatWindows(entries: readonly ReopenEntry[]): void {
  try {
    writeFileAtomic(path(), JSON.stringify(entries, null, 2))
  } catch {
    // Not saved.
  }
}
