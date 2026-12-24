// OctoTEK: `knowledge import`, `imports` and `import-status`: bring a folder or ZIP file into the knowledge base.
import {
  isKbImportJobOver,
  type KbImport,
  type KbImportGroup,
  type KbImportJob,
  type KbImportPreview,
  type KbImportReportRow
} from '../../shared/octotek/knowledge-imports'
import { getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { ask, localPath, print } from './knowledge-cli-calls'
import {
  formatImportList,
  formatImportPlan,
  formatImportProgress,
  formatImportResult,
  formatImportStatus
} from './knowledge-import-format'

const PLAN_TIMEOUT_MS = 15 * 60_000
const POLL_MS = 1000
const PROGRESS_GAP_MS = 2000

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Follows an import to its end, printing a line when the numbers move. Ctrl+C cancels it. */
async function follow(ctx: HandlerContext, started: KbImportJob): Promise<KbImportJob> {
  let job = started
  let last = ''
  let printedAt = 0
  let canceling = false
  const cancel = (): void => {
    canceling = true
  }
  process.once('SIGINT', cancel)
  try {
    while (!isKbImportJobOver(job)) {
      await sleep(POLL_MS)
      if (canceling && !job.canceling) {
        await ask<KbImportJob>(ctx, 'knowledge.importCancel', { jobId: job.jobId })
      }
      job = (await ask<KbImportJob>(ctx, 'knowledge.importJob', { jobId: job.jobId })).result
      const line = formatImportProgress(job)
      if (!ctx.json && line !== last && Date.now() - printedAt >= PROGRESS_GAP_MS) {
        // Progress goes to stderr so the final report is all that stdout holds.
        console.error(line)
        last = line
        printedAt = Date.now()
      }
    }
  } finally {
    process.removeListener('SIGINT', cancel)
  }
  return job
}

export const KNOWLEDGE_IMPORT_HANDLERS: Record<string, CommandHandler> = {
  'knowledge import': async (ctx) => {
    const planned = await ask<KbImportPreview>(
      ctx,
      'knowledge.importPlan',
      { sourcePath: localPath(ctx, 'source'), targetId: getRequiredStringFlag(ctx.flags, 'to') },
      { timeoutMs: PLAN_TIMEOUT_MS }
    )
    if (ctx.flags.get('dry-run') === true) {
      print(ctx, planned, (plan) => formatImportPlan(plan))
      return
    }
    if (!ctx.json) {
      console.error(formatImportPlan(planned.result, false))
    }
    const started = await ask<KbImportJob>(ctx, 'knowledge.importStart', {
      planId: planned.result.planId
    })
    const job = await follow(ctx, started.result)
    const report = await ask<KbImportReportRow[]>(ctx, 'knowledge.importJobReport', {
      jobId: job.jobId
    })
    print(ctx, { ...report, result: { job, report: report.result } }, formatImportResult)
    if (job.failed > 0 || job.error) {
      process.exitCode = 1
    }
  },
  'knowledge imports': async (ctx) => {
    print(ctx, await ask<KbImportGroup[]>(ctx, 'knowledge.imports'), formatImportList)
  },
  'knowledge import-status': async (ctx) => {
    const importId = getRequiredStringFlag(ctx.flags, 'import')
    print(ctx, await ask<KbImport>(ctx, 'knowledge.importStatus', { importId }), formatImportStatus)
  }
}
