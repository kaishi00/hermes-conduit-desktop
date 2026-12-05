import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@shared/i18n'
import { gateway } from '../gateway'
import type { Bot } from '../state/bots'
import type { ChatTask } from '../state/chatTasks'
import { boardPath, parseTaskDetail } from '../state/kanban'
import { TaskPanel } from './KanbanBoard'
import { everyWhileVisible } from '../state/visibility'

import { taskGone } from '../state/taskGone'

/** The open panel reads its task again this often while the window shows. */
export const CHAT_TASK_PANEL_READ_MS = 15_000

/**
 * One of the chat's tasks, in the board's task panel over the chat: read and
 * changed on its own board through the chat's dashboard, as the line reads
 * them, so nothing on Tasks changes (its board pick included).
 */
export function ChatTaskPanel({
  task,
  bots,
  onClose,
  onChanged,
  onOpen
}: {
  task: ChatTask
  bots: Bot[] | null
  onClose: () => void
  onChanged?: () => void
  onOpen?: () => void
}) {
  const path = useCallback((rest: string) => boardPath(`/tasks/${encodeURIComponent(task.id)}${rest}`, task.board), [task.id, task.board])
  // A read still out when this panel closed (the one after a Delete, or one from a task the user moved off) acts on nothing.
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  // A primary press outside the panel closes it (desktop#1316): it lies over the chat, and the chat behind it is
  // what the user goes back to. Its own presses, its ⋯ menu and a select it opens (a portal that keeps its presses)
  // leave it open, and a dialog's backdrop stops the press before this sees it.
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (e.button !== 0) return
      if ((e.target as Element | null)?.closest?.('.task-panel')) return
      onClose()
    }
    window.addEventListener('mousedown', away)
    return () => window.removeEventListener('mousedown', away)
  }, [onClose])
  const load = useCallback(async () => {
    try {
      return parseTaskDetail(await gateway.http('GET', path('')))
    } catch (e) {
      // Deleted or gone from its board meanwhile: the panel closes and the line reads again, so it drops the task.
      if (live.current && taskGone(e)) {
        onClose()
        onChanged?.()
      }
      throw e
    }
  }, [path, onClose, onChanged])
  const botTitle = (name?: string) => (name ? (bots?.find(b => b.name === name)?.title ?? name) : t('Unassigned'))
  const assignees = useMemo(
    () => (bots ?? []).map(b => b.name).sort((a, b) => (bots?.find(x => x.name === a)?.title ?? a).localeCompare(bots?.find(x => x.name === b)?.title ?? b)),
    [bots]
  )
  // No live stream here: the panel reads its task again when the line's reads (every 15 s while one is open) see it
  // move on, and every 15 s on its own while it shows, so a worker's new summary, comment or result shows too.
  const [tick, setTick] = useState(0)
  useEffect(() => everyWhileVisible(() => setTick(n => n + 1), CHAT_TASK_PANEL_READ_MS), [])
  const revision = useRef(0)
  const seen = useRef('')
  const moved = `${task.status}\n${task.assignee ?? ''}\n${task.error ?? ''}\n${tick}`
  if (seen.current !== moved) {
    seen.current = moved
    revision.current += 1
  }
  const touched = useMemo(() => ({ revision: revision.current, ids: new Set([task.id]) as ReadonlySet<string> }), [moved, task.id]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <TaskPanel
      id={task.id}
      task={null}
      assignees={assignees}
      botTitle={botTitle}
      load={load}
      board={task.board}
      pinned
      touched={touched}
      onClose={onClose}
      onPatch={async fields => {
        await gateway.http('PATCH', path(''), fields)
        onChanged?.()
      }}
      onComment={async body => {
        await gateway.http('POST', path('/comments'), { body })
      }}
      onDelete={async () => {
        await gateway.http('DELETE', path(''))
        // A task opened while the DELETE was out owns the panel now; don't close its read with this one's end.
        if (!live.current) return
        onClose()
        onChanged?.()
      }}
      extra={
        onOpen ? (
          <button className="link" onClick={onOpen}>
            {t('Open in Tasks')}
          </button>
        ) : null
      }
    />
  )
}
