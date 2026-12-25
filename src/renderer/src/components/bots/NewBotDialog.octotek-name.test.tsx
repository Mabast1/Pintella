// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { OCTOTEK_MASCOT_NAMES } from '../../../../shared/branding/octotek-mascots'
import { NewBotDialog } from './create/NewBotDialog'

vi.mock('@/lib/bot-catalog', () => ({
  createBot: async () => ({ id: 'bot-1', name: 'Pip', hostId: 'local' }),
  openBotHomeTab: async () => true,
  useHostBots: () => [{ name: 'Byte' }]
}))
vi.mock('./settings-view/use-bot-agent-choices', () => ({
  useNewBotAgentMenu: () => ({ model: { state: 'loading' }, choices: ['codex'] })
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const CHARACTERS = new Set(Object.values(OCTOTEK_MASCOT_NAMES))

it("fills the name with the picked octopus's name until the owner types one", async () => {
  vi.stubGlobal('api', {})
  render(
    <TooltipProvider>
      <NewBotDialog open onOpenChange={() => {}} />
    </TooltipProvider>
  )
  const field = await screen.findByLabelText<HTMLInputElement>('Name')
  // A name already taken on this computer is suggested with a number, as a link's name is.
  const suggested = field.value.replace(/ \d+$/, '')
  expect(CHARACTERS.has(suggested)).toBe(true)
  expect(field.value === 'Byte').toBe(false)

  fireEvent.change(field, { target: { value: 'Scout' } })
  expect(field.value).toBe('Scout')
  fireEvent.change(field, { target: { value: '' } })
  expect(field.value).toBe('')
})

it('keeps a proposal name over the octopus name', async () => {
  vi.stubGlobal('api', {})
  render(
    <TooltipProvider>
      <NewBotDialog
        open
        onOpenChange={() => {}}
        proposal={{ name: 'Release helper', purpose: '' }}
      />
    </TooltipProvider>
  )
  expect(await screen.findByLabelText<HTMLInputElement>('Name')).toHaveProperty(
    'value',
    'Release helper'
  )
})
