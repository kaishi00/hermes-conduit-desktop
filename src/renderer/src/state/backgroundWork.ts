/**
 * The one line above the composer that says a chat is still working in the
 * background (desktop issue 779, Eric 2026-11-29): its delegate agents, the
 * commands Hermes left running for it and the cards it put on the Kanban
 * board, each counted, so a chat whose turn has ended never looks idle while
 * any of them runs. After the phone's ChatBackgroundWorkLine.
 */
import { t } from '../../../shared/i18n'
import { chatTasksLabel, isBlockedTask, isOpenTask, type ChatTask } from './chatTasks'

export interface BackgroundWork {
  /** Delegate agents queued or running. */
  agents: number
  /** The chat's own turn is still running (its agents aren't awaited yet). */
  turnRunning: boolean
  /** Background processes still running. */
  processes: number
  /** The chat's Kanban tasks the line shows, finished ones included. */
  tasks: readonly ChatTask[]
}

export interface BackgroundWorkLine {
  /** The bold words: what the chat is doing, or that its work finished. */
  headline: string
  /** Each other kind still going, counted: "Kanban · 1 of 3 running", "Processes: 1". */
  details: string[]
  /** Something still runs: the line spins and can't be hidden. */
  working: boolean
  /** A Kanban task is blocked: the line is red. */
  blocked: boolean
  /** Nothing is open any more: the × hides the line. */
  settled: boolean
}

export function backgroundWorkLine(work: BackgroundWork): BackgroundWorkLine {
  const open = work.tasks.filter(isOpenTask).length
  const blocked = work.tasks.filter(isBlockedTask).length
  const going = open - blocked
  const working = work.agents > 0 || work.processes > 0 || going > 0
  const details: string[] = []
  let headline: string
  if (work.agents && !work.turnRunning) {
    // The chat resumes by itself once its agents are done (issue 2142).
    headline = t('Waiting for {count} background agents', { count: String(work.agents) })
  } else if (working) {
    headline = t('Working in the background')
    if (work.agents) details.push(t('Agents: {count}', { count: String(work.agents) }))
  } else if (blocked) {
    headline = chatTasksLabel(work.tasks)
  } else {
    headline = t('Background work finished')
  }
  if (open && working) details.push(chatTasksLabel(work.tasks))
  if (work.processes) details.push(t('Processes: {count}', { count: String(work.processes) }))
  return { headline, details, working, blocked: blocked > 0, settled: open === 0 && !working }
}
