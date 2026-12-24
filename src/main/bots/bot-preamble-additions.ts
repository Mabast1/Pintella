// What this app adds to a colleague's rules, kept apart so upstream's own file stays within its size.
import {
  AGENT_PRODUCT_NAME_RULE,
  brandAgentProse,
  brandAgentText
} from '../../shared/branding/product-brand'

/** For a colleague that can have standing instructions. */
export const STANDING_RULE = `- "Whenever X, do Y"/"check X hourly, tell me if odd": NOT automations: guide \`instructions\` first; only look till confirmed.`

/** Colleagues repeat this wording to people, so it names the app; the [Orca …] labels stay. */
export const brandedRules = (text: string): string => brandAgentProse(text)

type RuleSections = Record<'delegation' | 'identity' | 'rules' | 'guides', string>

export function brandedRuleSections(sections: RuleSections): RuleSections {
  return {
    delegation: brandedRules(sections.delegation),
    identity: brandedRules(sections.identity),
    rules: brandedRules(sections.rules),
    guides: brandedRules(sections.guides)
  }
}

/** The first line of a colleague's rules, with the product name rule when the name is branded. */
export const brandedIntro = (intro: string): string =>
  [brandAgentText(intro), AGENT_PRODUCT_NAME_RULE].filter(Boolean).join(' ')
