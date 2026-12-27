// OctoTEK: knowledge.import* for the CLI: bring a folder or ZIP file into the knowledge base.
// Under the same owner gate as knowledge.upload, so a colleague may start one only for its owner.
import type { KbResult } from '../../../../../shared/octotek/knowledge'
import { KNOWLEDGE_HOST_FILES_ONLY } from '../../../../../shared/rpc-contract/knowledge/knowledge-rpc'
import {
  KnowledgeCallerParams,
  KnowledgeImportJobParams,
  KnowledgeImportPlanParams,
  KnowledgeImportStartParams,
  KnowledgeImportStatusParams
} from '../../../../../shared/rpc-contract/knowledge/knowledge-params'
import { defineMethod } from '../../core'
import { fail, forOwner, hostPath, method } from './knowledge-method-support'

const JOB_NOT_FOUND = 'import_job_not_found'
const found = <T>(value: T | null): KbResult<T> =>
  value === null ? fail(JOB_NOT_FOUND) : { ok: true, value }

export const KNOWLEDGE_IMPORT_METHODS = [
  defineMethod({
    ...method,
    name: 'knowledge.importPlan',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeImportPlanParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge, scope) => {
        const refusal = hostPath(params.sourcePath, context)
        return refusal
          ? fail(refusal)
          : knowledge.imports.planImport(scope, params.targetId, params.sourcePath)
      })
  }),
  defineMethod({
    ...method,
    name: 'knowledge.importStart',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeImportStartParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge, scope) =>
        // A plan names files on this computer, so only a caller here may start it.
        context.pairedDeviceId !== undefined
          ? fail(KNOWLEDGE_HOST_FILES_ONLY)
          : knowledge.imports.startImport(scope, params.planId)
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.importJob',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeImportJobParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge) =>
        found(knowledge.imports.importJob(params.jobId))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.importJobReport',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeImportJobParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge) =>
        found(knowledge.imports.importJobReport(params.jobId))
      )
  }),
  defineMethod({
    ...method,
    name: 'knowledge.importCancel',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeImportJobParams,
    handler: (params, context) =>
      forOwner(params, context, async (knowledge) => {
        knowledge.imports.cancelImportJob(params.jobId)
        return found(knowledge.imports.importJob(params.jobId))
      })
  }),
  defineMethod({
    ...method,
    name: 'knowledge.imports',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeCallerParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) => knowledge.imports.listImports(scope))
  }),
  defineMethod({
    ...method,
    name: 'knowledge.importStatus',
    callers: { phone: 'refused', teammate: 'refused' },
    params: KnowledgeImportStatusParams,
    handler: (params, context) =>
      forOwner(params, context, (knowledge, scope) =>
        knowledge.imports.getImport(scope, params.importId)
      )
  })
]
