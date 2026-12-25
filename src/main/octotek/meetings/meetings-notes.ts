// Each finished meeting's notes and transcript, filed into its colleagues' memory folders once.
import { join } from 'node:path'
import { app } from 'electron'
import type { Bot } from '../../../shared/bot-types'
import {
  meetingFileStem,
  meetingNotesMarkdown,
  meetingTranscriptMarkdown,
  type MeetingDetail,
  type MeetingSummary
} from '../../../shared/octotek/meetings'
import {
  botHomeFolder,
  botsRootFolder,
  localBotHomeFilesystem
} from '../../bots/workspaces/bot-home'
import {
  listMeetings,
  localBot,
  MAX_FILED,
  meetings,
  saveState,
  signedInAccount,
  stateFor
} from './meetings-session'

const FILE_SWEEP_GAP_MS = 5 * 60_000
let lastSweep = 0
let sweeping: Promise<void> | null = null

// ---- notes into memory -------------------------------------------------------------------------

/** Files each finished meeting's notes and transcript into its colleagues' memory, once. */
async function fileNotes(list: MeetingSummary[]): Promise<void> {
  const account = await signedInAccount()
  if (!account) {
    return
  }
  const record = await stateFor(account)
  for (const meeting of list) {
    if (!meeting.hasNotes || meeting.state !== 'ready') {
      continue
    }
    const pending = meeting.colleagues.filter(
      (entry) => localBot(entry.botId) && !record.filed.includes(`${meeting.id}:${entry.botId}`)
    )
    if (pending.length === 0) {
      continue
    }
    const detail = await meetings().call<MeetingDetail>('GET', `/v1/meetings/${meeting.id}`)
    for (const entry of pending) {
      const bot = localBot(entry.botId)
      if (bot) {
        await fileNotesFor(bot, detail)
      }
      record.filed.push(`${meeting.id}:${entry.botId}`)
    }
    record.filed = record.filed.slice(-MAX_FILED)
    await saveState()
  }
}

async function fileNotesFor(bot: Bot, meeting: MeetingDetail): Promise<void> {
  const fs = localBotHomeFilesystem
  const home = botHomeFolder(bot, botsRootFolder())
  const folder = join(home, 'memory', 'meetings')
  await fs.makeDirectory(folder)
  const stem = meetingFileStem(meeting)
  const when = new Intl.DateTimeFormat(app.getLocale() || 'en-US', {
    dateStyle: 'full',
    timeStyle: 'short'
  }).format(meeting.start)
  await fs.writeText(join(folder, `${stem}.md`), meetingNotesMarkdown(meeting, when))
  if (meeting.transcript.length > 0) {
    await fs.writeText(join(folder, `${stem}-transcript.md`), meetingTranscriptMarkdown(meeting))
  }
  const memoryPath = join(home, 'MEMORY.md')
  const memory = (await fs.readText(memoryPath)) ?? ''
  const pointer = `memory/meetings/${stem}.md`
  if (!memory.includes(pointer)) {
    const day = stem.slice(0, 10)
    const line = `- ${day} Was in the meeting "${meeting.title.replace(/\s+/g, ' ')}": notes in ${pointer}`
    await fs.writeText(memoryPath, `${memory.replace(/\s*$/, '')}\n${line}\n`)
  }
}

export function sweepNotesSoon(list?: MeetingSummary[]): void {
  if (sweeping || (!list && Date.now() - lastSweep < FILE_SWEEP_GAP_MS)) {
    return
  }
  lastSweep = Date.now()
  sweeping = (async () => fileNotes(list ?? (await listMeetings())))()
    .catch((error: unknown) => console.warn('[pintella-meetings] filing notes failed', error))
    .finally(() => {
      sweeping = null
    })
}
