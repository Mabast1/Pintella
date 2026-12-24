import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closePool, makeCompany, rpc, type Person } from './helpers'
import { department, file, search } from './kb-helpers'

afterAll(closePool)

let org: string
let owner: Person
let contract: string

beforeAll(async () => {
  const organization = await makeCompany(5)
  org = organization.id
  owner = organization.owner
  const sales = await department(owner, org, 'Sales')
  const uploaded = await file(owner, org, sales.id, 'Northwind Master Agreement.docx', [
    { content: 'Invoices are payable within thirty days of receipt.', axis: 1, heading: 'Payment' },
    { content: 'Either party may end the agreement with written notice.', axis: 2 }
  ])
  contract = uploaded.item.id
  await file(owner, org, sales.id, 'Holiday calendar.md', [
    { content: 'The office is closed on the first Monday of September.', axis: 3 }
  ])
})

describe('keyword search without the meaning model', () => {
  it('answers a whole question whose words are not all in one passage', async () => {
    const hits = await search(owner, org, 'When are invoices payable under the contract?')
    expect(hits[0].content).toContain('payable within thirty days')
  })

  it('finds a file by words in its name, and follows a rename', async () => {
    expect((await search(owner, org, 'Northwind'))[0].title).toBe('Northwind Master Agreement.docx')
    await rpc(owner, 'octotek_kb_item_rename', {
      p_org: org,
      p_item: contract,
      p_name: 'Contoso Master Agreement.docx'
    })
    expect(await search(owner, org, 'Northwind')).toEqual([])
    expect((await search(owner, org, 'Contoso written notice'))[0].content).toContain(
      'written notice'
    )
  })

  it('keeps an excluded word strict', async () => {
    const hits = await search(owner, org, 'agreement -invoices')
    expect(hits.map((hit) => hit.content)).toEqual([
      'Either party may end the agreement with written notice.'
    ])
  })
})
