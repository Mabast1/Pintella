// What a colleague can put in a standing instruction, as text it reads before proposing one.
import type { Bot } from '../../shared/bot-types'
import {
  CONNECTOR_STANDING_READS,
  CONNECTOR_STANDING_STEPS,
  GOOGLE_STANDING_READS,
  GOOGLE_STANDING_STEPS
} from '../../shared/bots/standing-instruction'
import { CONNECTOR_SOURCES } from '../../shared/connectors/external-conversation-link'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { botGoogleRefusal } from './connectors/bot-google-access'
import { StandingTermsRefused } from './standing-instruction-terms'
import { composioTool } from './standing-targets/composio-target'
import { connectorStandingShape } from './standing-targets/connector-target'
import { googleStandingShape } from './standing-targets/google-target'
import { mcpServerNames, mcpTools } from './standing-targets/mcp-target'
import type { StandingTargetsDeps } from './standing-targets/standing-targets'
import {
  shapeOfJsonSchema,
  type StandingShape,
  type StandingToolDefinition
} from './standing-targets/standing-tool-definition'

const DESCRIPTION_CHARS = 200
const FIELDS_CHARS = 20_000

export type StandingToolQuery = {
  via?: 'google' | 'connector' | 'mcp' | 'composio'
  server?: string
  tool?: string
}

function fieldsText(name: string, shape: StandingShape | null): string {
  if (!shape) {
    throw new StandingTermsRefused(`There is no ${name}.`)
  }
  return [
    `${name} takes (* must be in "set" or "open"):`,
    ...Object.entries(shape.properties).map(
      ([field, schema]) =>
        `- ${field}${shape.required.includes(field) ? '*' : ''}: ${JSON.stringify(schema)}`
    )
  ]
    .join('\n')
    .slice(0, FIELDS_CHARS)
}

const toolText = (tool: StandingToolDefinition) =>
  `${tool.description}\n${tool.readOnly ? 'Only looks things up.' : 'May change things.'}\n${fieldsText(tool.name, shapeOfJsonSchema(tool.inputSchema))}`

export async function standingToolsText(
  deps: Pick<StandingTargetsDeps, 'mcp' | 'composio'>,
  bot: Bot,
  { via, server, tool }: StandingToolQuery
): Promise<string> {
  switch (via) {
    case 'google':
      return tool
        ? fieldsText(tool, await googleStandingShape(tool))
        : `Reads: ${GOOGLE_STANDING_READS.join(', ')}\nSteps: ${GOOGLE_STANDING_STEPS.join(', ')}`
    case 'connector':
      return tool
        ? fieldsText(tool, connectorStandingShape(tool))
        : `Sources: ${CONNECTOR_SOURCES.join(', ')}\nReads: ${CONNECTOR_STANDING_READS.join(', ')}\nSteps: ${CONNECTOR_STANDING_STEPS.join(', ')}`
    case 'composio':
      if (!tool) {
        throw new StandingTermsRefused(
          'Name the tool with --tool, such as NOTION_CREATE_PAGE; your Composio tools find it.'
        )
      }
      return toolText(await composioTool(deps.composio, tool))
    case 'mcp': {
      if (!server) {
        return `Servers: ${(await mcpServerNames(deps.mcp, bot)).join(', ') || 'none'}`
      }
      const tools = await mcpTools(deps.mcp, bot, server)
      const named = tool ? tools.find(({ name }) => name === tool) : undefined
      if (tool && !named) {
        throw new StandingTermsRefused(`${server} has no tool named ${tool}.`)
      }
      return named
        ? toolText(named)
        : tools
            .map(
              ({ name, description, readOnly }) =>
                `- ${name}${readOnly ? ' (only looks things up)' : ''}: ${sliceAtCodeUnitLimit(description.replaceAll(/\s+/g, ' '), DESCRIPTION_CHARS)}`
            )
            .join('\n')
    }
    case undefined: {
      const servers = await mcpServerNames(deps.mcp, bot).catch(() => [])
      return [
        `google (${botGoogleRefusal(bot) ? 'off for you' : 'on'}): --via google`,
        'connector (Slack, GitHub, Linear and the other chat apps you are connected to): --via connector',
        `mcp (${servers.join(', ') || 'no servers'}): --via mcp --server <name>`,
        'composio (any app connected through Composio): --via composio --tool <SLUG>',
        'http (any other API, at a fixed https address; your owner types its key on the card)'
      ].join('\n')
    }
  }
}
