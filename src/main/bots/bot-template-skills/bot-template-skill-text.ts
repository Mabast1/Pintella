// Our own SKILL.md for each template skill, written into a template bot's home.
import type { BotTemplateSkill } from '../../../shared/bots/create/bot-templates'
import { SKILL as bugReproduction } from './bug-reproduction'
import { SKILL as ciFailureTriage } from './ci-failure-triage'
import { SKILL as dependencyUpgrade } from './dependency-upgrade'
import { SKILL as feedbackThemes } from './feedback-themes'
import { SKILL as incidentTimeline } from './incident-timeline'
import { SKILL as issueTriage } from './issue-triage'
import { SKILL as prReviewChecklist } from './pr-review-checklist'
import { SKILL as releaseNotesStyle } from './release-notes-style'
import { SKILL as releaseReadiness } from './release-readiness'
import { SKILL as securityChecklist } from './security-checklist'
import { SKILL as specFormat } from './spec-format'
import { SKILL as statusBrief } from './status-brief'
import { SKILL as workspaceHygiene } from './workspace-hygiene'
// Pintella role packs.
import { SKILL as submittalReview } from './submittal-review'
import { SKILL as loadCalcCheck } from './load-calc-check'
import { SKILL as equipmentSchedule } from './equipment-schedule'
import { SKILL as rfiSubmittalLog } from './rfi-submittal-log'
import { SKILL as accountBrief } from './account-brief'
import { SKILL as followUpEmail } from './follow-up-email'
import { SKILL as pipelineHygiene } from './pipeline-hygiene'
import { SKILL as proposalOutline } from './proposal-outline'
import { SKILL as designCritique } from './design-critique'
import { SKILL as researchSynthesis } from './research-synthesis'
import { SKILL as handoffSpec } from './handoff-spec'
import { SKILL as itTicketTriage } from './it-ticket-triage'
import { SKILL as runbookFormat } from './runbook-format'
import { SKILL as accessReview } from './access-review'
import { SKILL as closeChecklist } from './close-checklist'
import { SKILL as varianceAnalysis } from './variance-analysis'
import { SKILL as filingSummary } from './filing-summary'

export const BOT_TEMPLATE_SKILL_TEXT: Record<BotTemplateSkill, string> = {
  'bug-reproduction': bugReproduction,
  'ci-failure-triage': ciFailureTriage,
  'dependency-upgrade': dependencyUpgrade,
  'feedback-themes': feedbackThemes,
  'incident-timeline': incidentTimeline,
  'issue-triage': issueTriage,
  'pr-review-checklist': prReviewChecklist,
  'release-notes-style': releaseNotesStyle,
  'release-readiness': releaseReadiness,
  'security-checklist': securityChecklist,
  'spec-format': specFormat,
  'status-brief': statusBrief,
  'workspace-hygiene': workspaceHygiene,
  'submittal-review': submittalReview,
  'load-calc-check': loadCalcCheck,
  'equipment-schedule': equipmentSchedule,
  'rfi-submittal-log': rfiSubmittalLog,
  'account-brief': accountBrief,
  'follow-up-email': followUpEmail,
  'pipeline-hygiene': pipelineHygiene,
  'proposal-outline': proposalOutline,
  'design-critique': designCritique,
  'research-synthesis': researchSynthesis,
  'handoff-spec': handoffSpec,
  'it-ticket-triage': itTicketTriage,
  'runbook-format': runbookFormat,
  'access-review': accessReview,
  'close-checklist': closeChecklist,
  'variance-analysis': varianceAnalysis,
  'filing-summary': filingSummary
}
