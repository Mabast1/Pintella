import { describe, expect, it } from 'vitest'
import { driveFolderIdOfLink, isDriveFileUrl } from './knowledge-drive'
import { isGoogleLinkFile, kbWatchNeedsPerson, kbWatchProvider } from './knowledge-watch'

describe('watched folders', () => {
  it.each([
    [
      '/Users/ava/Library/CloudStorage/GoogleDrive-ava@harbor.test/My Drive/Policies',
      'google-drive'
    ],
    ['G:\\My Drive\\Policies', 'google-drive'],
    ['H:\\Shared drives\\Team', 'google-drive'],
    ['C:\\Users\\ava\\OneDrive - Harbor\\Policies', 'onedrive'],
    ['/Users/ava/Library/CloudStorage/OneDrive-Harbor/Policies', 'onedrive'],
    ['C:\\Users\\ava\\Documents\\OneDrive notes', null],
    ['/Users/ava/Documents', null]
  ])('tells who looks after %s', (path, provider) => {
    expect(kbWatchProvider(path)).toBe(provider)
  })

  it('knows the link files of Google Drive', () => {
    expect(isGoogleLinkFile('Plan.gdoc')).toBe(true)
    expect(isGoogleLinkFile('Plan.docx')).toBe(false)
  })

  it('asks for the person only when waiting does not help', () => {
    expect(kbWatchNeedsPerson({ state: 'confirm_removal', error: null })).toBe(true)
    expect(kbWatchNeedsPerson({ state: 'error', error: 'drive_reconnect' })).toBe(true)
    expect(kbWatchNeedsPerson({ state: 'error', error: 'network_error' })).toBe(false)
    expect(kbWatchNeedsPerson({ state: 'current', error: null })).toBe(false)
  })
})

describe('Google Drive links', () => {
  it('takes the folder out of a pasted link', () => {
    const id = '1AbCdEfGhIjKlMnOp'
    expect(
      driveFolderIdOfLink(` https://drive.google.com/drive/u/1/folders/${id}?usp=sharing`)
    ).toBe(id)
    expect(driveFolderIdOfLink(`https://drive.google.com/file/d/${id}/view`)).toBeNull()
    expect(driveFolderIdOfLink('Policies')).toBeNull()
  })

  it('opens pages of Google Drive only', () => {
    expect(isDriveFileUrl('https://docs.google.com/document/d/a/edit')).toBe(true)
    expect(isDriveFileUrl('http://docs.google.com/document/d/a/edit')).toBe(false)
    expect(isDriveFileUrl('https://docs.google.com.evil.test/a')).toBe(false)
    expect(isDriveFileUrl('https://docs.google.com@evil.test/a')).toBe(false)
  })
})
