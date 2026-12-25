import { describe, expect, it } from 'vitest'
import { getSettingsSectionId } from '../navigation/settings-navigation-foundations'
import { BOTS_GOOGLE_SECTION_ID } from './bot-settings-section-ids'

describe('links into the Bots page', () => {
  it("opens the page itself for its Google accounts, not a bot's page", () => {
    expect(getSettingsSectionId('bots', null, new Map(), BOTS_GOOGLE_SECTION_ID)).toBe('bots')
    expect(getSettingsSectionId('bots', null, new Map(), 'ava')).toBe('bot-ava')
  })
})
