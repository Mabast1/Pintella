import { describe, expect, it } from 'vitest'
import { artifactDisplayName, artifactFileName, readableFileName } from './artifact-name'

describe('artifact names', () => {
  it.each([
    ['q4-sales_report.html', 'Q4 sales report'],
    ['SOW-final.md', 'SOW final'],
    ['standup-2026-12-25.md', 'Standup 2026-12-25'],
    ['release-notes-1.4.2.md', 'Release notes 1.4.2'],
    ['reports/weekly__summary.markdown', 'Weekly summary'],
    ['Überblick.html', 'Überblick'],
    ['.html', '']
  ])('reads %s as "%s"', (fileName, name) => {
    expect(readableFileName(fileName)).toBe(name)
  })

  it('prefers a real title, then the file name, then the id', () => {
    const artifact = { title: 'Pricing for 2027', originalFileName: 'pricing-v3.html', slug: 'a1' }
    expect(artifactDisplayName(artifact)).toBe('Pricing for 2027')
    expect(artifactDisplayName({ ...artifact, title: 'Untitled' })).toBe('Pricing v3')
    expect(artifactDisplayName({ ...artifact, title: 'pricing-v3.html' })).toBe('Pricing v3')
    expect(artifactDisplayName({ ...artifact, title: '.html' })).toBe('Pricing v3')
    expect(artifactDisplayName({ title: null, originalFileName: null, slug: 'a1' })).toBe('a1')
    expect(artifactDisplayName({ title: null, originalFileName: '.md', slug: 'a1' })).toBe('a1')
  })

  it('gives the file name only when it adds something', () => {
    expect(artifactFileName({ title: null, originalFileName: 'a-b.md', slug: 's' })).toBe('a-b.md')
    expect(artifactFileName({ title: null, originalFileName: null, slug: 's' })).toBeNull()
  })
})
